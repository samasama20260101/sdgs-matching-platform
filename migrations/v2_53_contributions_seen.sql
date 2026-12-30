-- ============================================================================
-- v2_53_contributions_seen.sql(社会貢献の記録で、届いたことをもう見せたかの印、2026-12-29)
-- 目的: users.contributions_seen_at = 本人の画面で「解決しました」「ありがとう」を最後に見せた記録(contributions)の created_at。
--   これより後の RESOLVED・THANKS の行が「まだ見せていない」になり、記録の画面を開いたときに 1 回だけ見せる。端末でなくサーバーに持つので、機種を替えてもまた流れない
--   - 今いる人の値は、この移行を流した時刻になる(過去の「ありがとう」が一度に流れない)。あとから登録した人は、登録した時刻
--   - 退会すると、trigger が空にし、空のままにする(通知の設定などと同じく、退会で消す)。withdraw_person は作り直さない
-- record_case_resolution = 解決したとき、団体の「いま受け持っている人」にも記録を付ける。申し出た人と受け持つ人が違うと、
--   「ありがとう」は受け持つ人に届くのに、解決の記録が付いていなかった。v2_39 の定義から変えたのは、人を集める所に足した 1 つの SELECT だけ(権限と search_path は同じ)
-- 前からある物で変えるのは、users に足す列 1 つと trigger 1 つ、record_case_resolution の中身だけ。社会貢献の記録の行は書き換えず、足しもしない。
--   users は、退会している人の、足した列だけを空にする
-- 実行場所と順番: v2_52 のあと。**アプリより先に流す**。前の版のアプリはそのまま動く。先にアプリを出しても画面は動き、流すまで「届いたとき」の動きが出ないだけ。
--   何度流しても同じ結果(2 回目からは、今の値を変えない)。**v2_39 を流し直したら、続けてこれも流す**(流さないと、record_case_resolution が前の形に戻る)。users に短く強い鍵を取る。5 秒で取れなければ、何も変えずに止まるので、流し直す
-- 戻し方(アプリは、前の版でも今の版でも動く。流し直すと、流した時刻からやり直しになる):
--   戻す SQL はここから
--     DROP TRIGGER forget_contributions_seen ON users;
--     DROP FUNCTION forget_contributions_seen();
--     ALTER TABLE users DROP COLUMN contributions_seen_at;
--     CREATE OR REPLACE FUNCTION record_case_resolution(p_case_id uuid)
--     RETURNS jsonb
--     LANGUAGE plpgsql
--     SET search_path = public
--     AS $$
--     DECLARE
--       target_case cases%ROWTYPE;
--       codes text[];
--       target_points bigint;
--       participant record;
--       existing_points bigint;
--       latest_codes text[];
--       has_resolved boolean;
--       inserted integer := 0;
--       stamp timestamptz;
--     BEGIN
--       SELECT * INTO target_case FROM cases WHERE id = p_case_id FOR UPDATE;
--       IF NOT FOUND THEN
--         RETURN jsonb_build_object('error', 'NOT_FOUND');
--       END IF;
--       IF target_case.status <> 'RESOLVED' THEN
--         RETURN jsonb_build_object('error', 'NOT_RESOLVED');
--       END IF;
--
--       SELECT COALESCE(array_agg(DISTINCT indicator_code ORDER BY indicator_code), '{}')
--       INTO codes
--       FROM case_indicators
--       WHERE case_id = p_case_id AND status = 'CONFIRMED';
--
--       -- 最新の行は created_at で決まる。列の既定の now() は処理を始めた時刻で、鍵を待った処理では、先に書かれた行より前になる。
--       -- 鍵を取ったあとの時刻を使い、サーバーの時計が戻っても、この相談の前の行より必ず後にする
--       SELECT GREATEST(clock_timestamp(), max(c.created_at) + interval '1 microsecond') INTO stamp
--       FROM contributions c WHERE c.case_id = p_case_id;
--
--       target_points := COALESCE(cardinality(codes), 0) * GREATEST(target_case.affected_population, 1);
--
--       FOR participant IN
--         -- 同じ人が2つの立場で関わっていても1人として数える(団体の立場を優先)
--         SELECT DISTINCT ON (p.user_id) p.user_id, p.organization_id
--         FROM (
--           -- 個人の支え手
--           SELECT o.supporter_user_id AS user_id, NULL::uuid AS organization_id
--           FROM offers o
--           WHERE o.case_id = p_case_id AND o.status = 'ACCEPTED' AND o.supporter_kind = 'INDIVIDUAL'
--           UNION
--           -- 団体: 申し出を出した人
--           SELECT COALESCE(o.created_by_user_id, o.supporter_user_id), o.supporter_organization_id
--           FROM offers o
--           WHERE o.case_id = p_case_id AND o.status = 'ACCEPTED' AND o.supporter_kind = 'ORGANIZATION'
--           UNION
--           -- 団体: その団体としてやりとりに書いた人
--           SELECT m.sender_user_id, m.sender_organization_id
--           FROM messages m
--           JOIN offers o ON o.case_id = m.case_id AND o.supporter_organization_id = m.sender_organization_id AND o.status = 'ACCEPTED'
--           WHERE m.case_id = p_case_id AND m.message_type = 'USER' AND m.sender_organization_id IS NOT NULL
--           UNION
--           -- 解決したときに記録が付いた人。相談者が退会するとやりとりが消えるので、やりとりに書いただけの人はここからしか分からない
--           SELECT c.user_id, c.organization_id
--           FROM contributions c
--           WHERE c.case_id = p_case_id AND c.kind = 'RESOLVED'
--         ) p
--         WHERE p.user_id IS NOT NULL
--         ORDER BY p.user_id, p.organization_id NULLS LAST
--       LOOP
--         -- 退会した人の記録は、名前と切り離したときのままにする(足しも直しもしない)
--         CONTINUE WHEN EXISTS (SELECT 1 FROM users u WHERE u.id = participant.user_id AND u.withdrawn_at IS NOT NULL);
--
--         SELECT EXISTS (
--           SELECT 1 FROM contributions c WHERE c.user_id = participant.user_id AND c.case_id = p_case_id AND c.kind = 'RESOLVED'
--         ), COALESCE((
--           SELECT sum(c.points) FROM contributions c
--           WHERE c.user_id = participant.user_id AND c.case_id = p_case_id AND c.kind IN ('RESOLVED', 'CORRECTION')
--         ), 0)
--         INTO has_resolved, existing_points;
--
--         -- その人のこの相談の最新の指標(解決・訂正の行のうち、いちばん新しいもの)
--         SELECT c.indicator_codes INTO latest_codes
--         FROM contributions c
--         WHERE c.user_id = participant.user_id AND c.case_id = p_case_id AND c.kind IN ('RESOLVED', 'CORRECTION')
--         ORDER BY c.created_at DESC
--         LIMIT 1;
--
--         IF NOT has_resolved THEN
--           INSERT INTO contributions (user_id, organization_id, case_id, kind, indicator_codes, population, points, created_at)
--           VALUES (participant.user_id, participant.organization_id, p_case_id, 'RESOLVED', codes, GREATEST(target_case.affected_population, 1), target_points, stamp);
--           inserted := inserted + 1;
--         -- 点が同じでも、指標が入れ替わったら訂正の行を足す(画面は指標ごとの数を最新の行で数える。11/12)
--         ELSIF existing_points <> target_points OR latest_codes IS DISTINCT FROM codes THEN
--           INSERT INTO contributions (user_id, organization_id, case_id, kind, indicator_codes, population, points, note, created_at)
--           VALUES (participant.user_id, participant.organization_id, p_case_id, 'CORRECTION', codes, GREATEST(target_case.affected_population, 1),
--                   target_points - existing_points, '運営が指標を確かめ直した', stamp);
--           inserted := inserted + 1;
--         END IF;
--       END LOOP;
--
--       RETURN jsonb_build_object('ok', true, 'rows', inserted, 'points', target_points, 'indicators', codes);
--     END;
--     $$;
--   戻す SQL はここまで
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS contributions_seen_at timestamptz DEFAULT now();
COMMENT ON COLUMN users.contributions_seen_at IS '社会貢献の記録の画面で、届いたことを最後に見せた記録の created_at。これより後の解決と「ありがとう」を、次に開いたとき 1 回だけ見せる。退会した人は NULL';

-- 列の既定の値は、退会している人にも入る
UPDATE users SET contributions_seen_at = NULL WHERE withdrawn_at IS NOT NULL AND contributions_seen_at IS NOT NULL;

CREATE OR REPLACE FUNCTION forget_contributions_seen()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.contributions_seen_at := NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION forget_contributions_seen() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS forget_contributions_seen ON users;
CREATE TRIGGER forget_contributions_seen BEFORE UPDATE ON users
  FOR EACH ROW WHEN (NEW.withdrawn_at IS NOT NULL)
  EXECUTE FUNCTION forget_contributions_seen();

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
      -- 団体: いま受け持っている人(「ありがとう」を受け取る人)。初めて記録を付けるときだけ見る。解決のあとに受け持ちが替わった人には付けず、前からの記録にも足さない
      SELECT o.supporter_user_id, o.supporter_organization_id
      FROM offers o
      WHERE o.case_id = p_case_id AND o.status = 'ACCEPTED' AND o.supporter_kind = 'ORGANIZATION'
        AND NOT EXISTS (SELECT 1 FROM contributions c WHERE c.case_id = p_case_id AND c.kind = 'RESOLVED')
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

COMMIT;
