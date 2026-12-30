-- ============================================================================
-- v2_39_indicator_decision.sql(公開前の点検、2026-12-28)
-- 目的: 運営の指標の仕分けを、decide_case_indicator の 1 か所で行う。
--   - 確定の取り消し(UNDO)を足す。確定した指標を、だれが挙げたものでも「確かめ待ち」に戻す。戻したあとは、もう一度確定するか、外せる
--   - 指標を決めるのと、解決済みの相談の社会貢献の記録の付け直し(record_case_resolution)を、1 つのトランザクションで行う。
--     付け直しに失敗したら、指標も元のまま。相談の行に鍵をかけるので、続けて押しても訂正の行が二重に入らない
--   - 記録を付ける record_case_resolution も、相談の行に鍵をかけ、鍵を取ったあとの時刻を created_at に入れる。
--     別々の指標を同時に決めても、手で確定と自動の確定が重なっても、最新の行の指標が、確定した指標と食い違わない
--   contributions は追記だけのまま。取り消した分は、CORRECTION の行(点は差し引き、指標は残ったもの)で表す
-- 実行場所と順番: v2_38 のあと。**アプリより先に流す**(先にアプリを出すと、運営の指標の仕分けで、確定も外すこともできない)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 関数を 1 つ足し、record_case_resolution を作り直す(だれに・何点の記録を付けるかは v2_29 と同じ)。表も行も変えない
-- 戻し方: アプリを前の版に戻してから、DROP FUNCTION decide_case_indicator(uuid, text, text, uuid); を流し、v2_29 の record_case_resolution を流し直す
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 解決の記録(v2_29 と同じ。相談の行の鍵と、created_at の時刻だけ足す)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION record_case_resolution(p_case_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  target_case cases%ROWTYPE;
  codes text[];
  target_points bigint;
  participant record;
  existing_points bigint;
  latest_codes text[];
  has_resolved boolean;
  inserted integer := 0;
  stamp timestamptz;
BEGIN
  SELECT * INTO target_case FROM cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF target_case.status <> 'RESOLVED' THEN
    RETURN jsonb_build_object('error', 'NOT_RESOLVED');
  END IF;

  SELECT COALESCE(array_agg(DISTINCT indicator_code ORDER BY indicator_code), '{}')
  INTO codes
  FROM case_indicators
  WHERE case_id = p_case_id AND status = 'CONFIRMED';

  -- 最新の行は created_at で決まる。列の既定の now() は処理を始めた時刻で、鍵を待った処理では、先に書かれた行より前になる。
  -- 鍵を取ったあとの時刻を使い、サーバーの時計が戻っても、この相談の前の行より必ず後にする
  SELECT GREATEST(clock_timestamp(), max(c.created_at) + interval '1 microsecond') INTO stamp
  FROM contributions c WHERE c.case_id = p_case_id;

  target_points := COALESCE(cardinality(codes), 0) * GREATEST(target_case.affected_population, 1);

  FOR participant IN
    -- 同じ人が2つの立場で関わっていても1人として数える(団体の立場を優先)
    SELECT DISTINCT ON (p.user_id) p.user_id, p.organization_id
    FROM (
      -- 個人の支え手
      SELECT o.supporter_user_id AS user_id, NULL::uuid AS organization_id
      FROM offers o
      WHERE o.case_id = p_case_id AND o.status = 'ACCEPTED' AND o.supporter_kind = 'INDIVIDUAL'
      UNION
      -- 団体: 申し出を出した人
      SELECT COALESCE(o.created_by_user_id, o.supporter_user_id), o.supporter_organization_id
      FROM offers o
      WHERE o.case_id = p_case_id AND o.status = 'ACCEPTED' AND o.supporter_kind = 'ORGANIZATION'
      UNION
      -- 団体: その団体としてやりとりに書いた人
      SELECT m.sender_user_id, m.sender_organization_id
      FROM messages m
      JOIN offers o ON o.case_id = m.case_id AND o.supporter_organization_id = m.sender_organization_id AND o.status = 'ACCEPTED'
      WHERE m.case_id = p_case_id AND m.message_type = 'USER' AND m.sender_organization_id IS NOT NULL
      UNION
      -- 解決したときに記録が付いた人。相談者が退会するとやりとりが消えるので、やりとりに書いただけの人はここからしか分からない
      SELECT c.user_id, c.organization_id
      FROM contributions c
      WHERE c.case_id = p_case_id AND c.kind = 'RESOLVED'
    ) p
    WHERE p.user_id IS NOT NULL
    ORDER BY p.user_id, p.organization_id NULLS LAST
  LOOP
    -- 退会した人の記録は、名前と切り離したときのままにする(足しも直しもしない)
    CONTINUE WHEN EXISTS (SELECT 1 FROM users u WHERE u.id = participant.user_id AND u.withdrawn_at IS NOT NULL);

    SELECT EXISTS (
      SELECT 1 FROM contributions c WHERE c.user_id = participant.user_id AND c.case_id = p_case_id AND c.kind = 'RESOLVED'
    ), COALESCE((
      SELECT sum(c.points) FROM contributions c
      WHERE c.user_id = participant.user_id AND c.case_id = p_case_id AND c.kind IN ('RESOLVED', 'CORRECTION')
    ), 0)
    INTO has_resolved, existing_points;

    -- その人のこの相談の最新の指標(解決・訂正の行のうち、いちばん新しいもの)
    SELECT c.indicator_codes INTO latest_codes
    FROM contributions c
    WHERE c.user_id = participant.user_id AND c.case_id = p_case_id AND c.kind IN ('RESOLVED', 'CORRECTION')
    ORDER BY c.created_at DESC
    LIMIT 1;

    IF NOT has_resolved THEN
      INSERT INTO contributions (user_id, organization_id, case_id, kind, indicator_codes, population, points, created_at)
      VALUES (participant.user_id, participant.organization_id, p_case_id, 'RESOLVED', codes, GREATEST(target_case.affected_population, 1), target_points, stamp);
      inserted := inserted + 1;
    -- 点が同じでも、指標が入れ替わったら訂正の行を足す(画面は指標ごとの数を最新の行で数える。11/12)
    ELSIF existing_points <> target_points OR latest_codes IS DISTINCT FROM codes THEN
      INSERT INTO contributions (user_id, organization_id, case_id, kind, indicator_codes, population, points, note, created_at)
      VALUES (participant.user_id, participant.organization_id, p_case_id, 'CORRECTION', codes, GREATEST(target_case.affected_population, 1),
              target_points - existing_points, '運営が指標を確かめ直した', stamp);
      inserted := inserted + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'rows', inserted, 'points', target_points, 'indicators', codes);
END;
$$;
REVOKE ALL ON FUNCTION record_case_resolution(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_case_resolution(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 指標の仕分け
-- ---------------------------------------------------------------------------
-- 番号が相談の種類の選択肢にあるかは、呼ぶ側(src/app/api/admin/indicators/route.ts)が先に確かめる。
-- 返すもの: {"changed": 変えた行の数} か {"error": "NOT_FOUND"}
CREATE OR REPLACE FUNCTION decide_case_indicator(p_case_id uuid, p_code text, p_decision text, p_admin_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  case_status text;
  changed integer;
BEGIN
  SELECT status INTO case_status FROM cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;

  IF p_decision = 'ADD' THEN
    INSERT INTO case_indicators (case_id, indicator_code, source, status, decided_by_user_id, decided_at)
    VALUES (p_case_id, p_code, 'ADMIN', 'CONFIRMED', p_admin_id, now())
    ON CONFLICT (case_id, indicator_code, source)
    DO UPDATE SET status = 'CONFIRMED', decided_by_user_id = p_admin_id, decided_at = now()
    -- もう足してあれば変えない(changed が 0 になり、操作の記録も残らない)
    WHERE case_indicators.status <> 'CONFIRMED';
  ELSIF p_decision IN ('CONFIRM', 'REJECT') THEN
    -- 同じ番号の候補(AI・v2 の初めの本人・取り消して戻したもの)をまとめて決める
    UPDATE case_indicators
    SET status = CASE p_decision WHEN 'CONFIRM' THEN 'CONFIRMED' ELSE 'REJECTED' END, decided_by_user_id = p_admin_id, decided_at = now()
    WHERE case_id = p_case_id AND indicator_code = p_code AND status = 'PROPOSED';
  ELSIF p_decision = 'UNDO' THEN
    UPDATE case_indicators
    SET status = 'PROPOSED', decided_by_user_id = NULL, decided_at = NULL
    WHERE case_id = p_case_id AND indicator_code = p_code AND status = 'CONFIRMED';
  ELSE
    RAISE EXCEPTION 'decide_case_indicator: 知らない操作 %', p_decision;
  END IF;
  GET DIAGNOSTICS changed = ROW_COUNT;

  IF case_status = 'RESOLVED' THEN
    PERFORM record_case_resolution(p_case_id);
  END IF;
  RETURN jsonb_build_object('changed', changed);
END;
$$;
COMMENT ON FUNCTION decide_case_indicator(uuid, text, text, uuid) IS '運営が指標を確定する・外す・足す・確定を取り消す。解決済みの相談は、社会貢献の記録も同時に付け直す';
REVOKE ALL ON FUNCTION decide_case_indicator(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION decide_case_indicator(uuid, text, text, uuid) TO service_role;

COMMIT;
