-- ============================================================================
-- v2_36_offer_withdrawal.sql(公開前の点検、2026-12-28)
-- 目的: 支え手が抜けたあとの相談を、宙に浮かせない。
--   - withdraw_offer: 申し出の取り下げと「支援をやめる」を、相談の行に鍵をかけて 1 回で行う。相談者が選ぶのと重なっても、支え手のいない「支援中」にならない
--   - decline_offer: 相談者が見送る。最後の申し出を見送ったときも、同じ後始末をする
--   - accept_sos_offer: 鍵を取ったあとに申し出を読み直す(番号の決め方は v2_02 のまま)
--   - settle_unsupported_cases: 支え手がいなくなった相談の後始末は、この 1 か所で行う。受付中に戻し、返事のない共同支援の招待を取り下げ、「24 時間申し出がない」の印(escalated_at)を外す。
--     印を外すと、アプリ(src/lib/server/unmatchedCases.ts。直後と毎日の処理)が新しく申し出がない相談として拾い直し、運営への知らせ・コーディネーターの一覧・朝のメールにもう一度出る
--   - withdraw_waiting_offers: いま支えられない団体(止めた・閉じた・契約が終わった)の、まだ選ばれていない申し出を取り下げる
--   - stop_supporting(退会): 上の後始末を使う。ほかは v2_28 と同じ
-- 実行場所と順番: v2_35 のあと。**アプリより先に流す**(先にアプリを出すと、申し出の取り下げも見送りもできず、支えられない団体の申し出も取り下げられない)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 関数を 4 つ足し、2 つを作り直す。最後に、すでにずれている行を直す。流す前に件数を見る:
--   支え手のいない支援中: SELECT count(*) FROM cases c WHERE status = 'MATCHED' AND consultee_withdrawn_at IS NULL AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status = 'ACCEPTED');
--   受付中に戻ったのに残っている招待: SELECT count(*) FROM offers o JOIN cases c ON c.id = o.case_id WHERE o.status = 'INVITED' AND c.status = 'OPEN';
--   支えられない団体の申し出: SELECT count(*) FROM offers o JOIN organizations g ON g.id = o.supporter_organization_id WHERE o.status IN ('PENDING', 'INVITED') AND (g.status <> 'ACTIVE' OR g.vetting_status = 'SUSPENDED');
-- 戻し方: アプリを前の版に戻してから、v2_02 の accept_sos_offer と v2_28 の stop_supporting を流し直し、
--   DROP FUNCTION withdraw_offer(uuid, uuid, text), decline_offer(uuid, uuid), withdraw_waiting_offers(uuid[]), settle_unsupported_cases(uuid[]);
--   (直した行は戻さない。前の状態が誤りのため)
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 申し出が抜けたあとの相談の後始末。呼ぶ側が、相談の行に鍵をかけてから呼ぶ。
-- 中心の支え手が抜けたあとの引き継ぎは、まだ決まっていない。決まったら、この関数に足す
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settle_unsupported_cases(p_case_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- 共同支援の招待は、中心の支え手が一緒に支える団体を招くもの。支え手が誰もいなければ、返事のない招待は意味がなくなる
  -- (残すと「申し出あり」と数えられ、申し出がないことを知らせられない)。団体が受けたあとの招待(PENDING)は、相談者が選べる申し出なので残す
  UPDATE offers i SET status = 'WITHDRAWN', withdrawn_at = now(), updated_at = now()
  FROM cases c
  WHERE i.case_id = ANY (p_case_ids) AND i.status = 'INVITED' AND c.id = i.case_id AND c.status IN ('OPEN', 'MATCHED') AND c.consultee_withdrawn_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = i.case_id AND o.status = 'ACCEPTED');
  -- 選ばれた支え手が誰もいなくなったら受付中に戻す。いなくなった人の解決の報告が残ると、選び直した支え手の相談が 14 日で自動で解決になるので消す
  UPDATE cases c SET status = 'OPEN', supporter_resolved_at = NULL, escalated_at = NULL, updated_at = now()
  WHERE c.id = ANY (p_case_ids) AND c.status = 'MATCHED' AND c.consultee_withdrawn_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status = 'ACCEPTED');
  -- 受付中の相談に、待っている申し出もなくなったら、申し出がないことを知らせ直す
  UPDATE cases c SET escalated_at = NULL
  WHERE c.id = ANY (p_case_ids) AND c.status = 'OPEN' AND c.escalated_at IS NOT NULL AND c.consultee_withdrawn_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status IN ('PENDING', 'INVITED', 'ACCEPTED'));
END;
$$;

-- ---------------------------------------------------------------------------
-- 申し出を取り下げる(PENDING)・支援をやめる(ACCEPTED)。だれがどの申し出を動かせるかは API が確かめてから呼ぶ。
-- 返すもの: { ok } / { error: NOT_FOUND | REASON_REQUIRED | REPORT_PENDING | CASE_NOT_ACTIVE }(error のときは何も変えない)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION withdraw_offer(p_offer_id uuid, p_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  target_case cases%ROWTYPE;
  target_offer offers%ROWTYPE;
  given_reason text := nullif(btrim(p_reason), '');
BEGIN
  -- 相談 → 申し出の順に鍵を取り、鍵を取ったあとの状態で決める(accept_sos_offer と同じ順)
  SELECT * INTO target_case FROM cases WHERE id = (SELECT case_id FROM offers WHERE id = p_offer_id) FOR UPDATE;
  SELECT * INTO target_offer FROM offers WHERE id = p_offer_id FOR UPDATE;
  IF target_offer.id IS NULL OR target_case.consultee_withdrawn_at IS NOT NULL OR target_offer.status NOT IN ('PENDING', 'ACCEPTED') THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  -- 支援をやめられるのは支援中の相談だけ。理由が必須で、解決の報告が相談者の返事待ちのあいだは取り下げられない
  IF target_offer.status = 'ACCEPTED' THEN
    IF target_case.status <> 'MATCHED' THEN
      RETURN jsonb_build_object('error', 'CASE_NOT_ACTIVE');
    END IF;
    IF given_reason IS NULL THEN
      RETURN jsonb_build_object('error', 'REASON_REQUIRED');
    END IF;
    IF target_case.supporter_resolved_at IS NOT NULL THEN
      RETURN jsonb_build_object('error', 'REPORT_PENDING');
    END IF;
  END IF;

  UPDATE offers SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by_user_id = p_user_id, withdrawal_reason = given_reason, updated_at = now()
  WHERE id = p_offer_id;
  IF target_offer.status = 'ACCEPTED' THEN
    INSERT INTO messages (case_id, sender_user_id, message_type, content)
    VALUES (target_case.id, p_user_id, 'SYSTEM', '{"key":"offerWithdrawn","params":{}}');
  END IF;
  PERFORM settle_unsupported_cases(ARRAY[target_case.id]);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 相談者が申し出を見送る。だれが見送れるかは API が確かめてから呼ぶ。待っている申し出でなければ、何も変えない
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION decline_offer(p_offer_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  target_case_id uuid;
BEGIN
  SELECT id INTO target_case_id FROM cases WHERE id = (SELECT case_id FROM offers WHERE id = p_offer_id) FOR UPDATE;
  UPDATE offers SET status = 'DECLINED', declined_at = now(), declined_by_user_id = p_user_id, updated_at = now()
  WHERE id = p_offer_id AND status IN ('PENDING', 'INVITED');
  IF FOUND THEN
    PERFORM settle_unsupported_cases(ARRAY[target_case_id]);
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 渡した団体の、まだ選ばれていない申し出を取り下げる。支援中の申し出(ACCEPTED)には触らない。
-- 返すもの: { withdrawn: 取り下げた数, case_ids: 申し出のあった相談 }。
-- どの団体が支えられないかは、アプリ(src/lib/server/offerStanding.ts)が決めて渡す
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION withdraw_waiting_offers(p_organization_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  waiting_cases uuid[];
  withdrawn_count integer;
BEGIN
  SELECT coalesce(array_agg(DISTINCT case_id), '{}') INTO waiting_cases FROM offers
  WHERE supporter_kind = 'ORGANIZATION' AND supporter_organization_id = ANY (p_organization_ids) AND status IN ('PENDING', 'INVITED');
  PERFORM 1 FROM cases WHERE id = ANY (waiting_cases) ORDER BY id FOR UPDATE;
  UPDATE offers SET status = 'WITHDRAWN', withdrawn_at = now(), updated_at = now()
  WHERE case_id = ANY (waiting_cases) AND supporter_kind = 'ORGANIZATION' AND supporter_organization_id = ANY (p_organization_ids) AND status IN ('PENDING', 'INVITED');
  GET DIAGNOSTICS withdrawn_count = ROW_COUNT;
  PERFORM settle_unsupported_cases(waiting_cases);
  RETURN jsonb_build_object('withdrawn', withdrawn_count, 'case_ids', to_jsonb(waiting_cases));
END;
$$;

-- ---------------------------------------------------------------------------
-- 退会・団体を閉じるときに、支えるのをやめる(v2_28 と同じ。後始末だけを settle_unsupported_cases に替える)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION stop_supporting(p_user_id uuid, p_organization_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  own_offers uuid[];
  left_cases uuid[];
BEGIN
  SELECT coalesce(array_agg(id), '{}') INTO own_offers FROM offers
  WHERE CASE WHEN p_organization_id IS NULL
          THEN supporter_kind = 'INDIVIDUAL' AND supporter_user_id = p_user_id
          ELSE supporter_organization_id = p_organization_id END;
  PERFORM 1 FROM cases WHERE id IN (SELECT case_id FROM offers WHERE id = ANY (own_offers)) AND status IN ('OPEN', 'MATCHED') ORDER BY id FOR UPDATE;

  WITH waiting AS (
    UPDATE offers SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by_user_id = p_user_id, updated_at = now()
    WHERE id = ANY (own_offers) AND status IN ('PENDING', 'INVITED')
    RETURNING case_id
  )
  SELECT coalesce(array_agg(DISTINCT case_id), '{}') INTO left_cases FROM waiting;
  PERFORM settle_unsupported_cases(left_cases);

  WITH stopped AS (
    UPDATE offers o SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by_user_id = p_user_id, updated_at = now()
    FROM cases c
    WHERE o.id = ANY (own_offers) AND o.status = 'ACCEPTED' AND c.id = o.case_id AND c.status = 'MATCHED'
    RETURNING o.case_id
  )
  SELECT coalesce(array_agg(DISTINCT case_id), '{}') INTO left_cases FROM stopped;

  INSERT INTO messages (case_id, sender_user_id, message_type, content)
  SELECT id, p_user_id, 'SYSTEM', '{"key":"offerWithdrawn","params":{}}' FROM unnest(left_cases) AS id;
  PERFORM settle_unsupported_cases(left_cases);
END;
$$;

-- ---------------------------------------------------------------------------
-- 相談者が申し出を選ぶ(v2_02 と同じ。申し出は、相談の鍵を取ったあとに読む)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION accept_sos_offer(p_offer_id uuid, p_sos_user_id uuid, p_max_accepted integer)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  target_offer offers%ROWTYPE;
  target_case cases%ROWTYPE;
  accepted_count integer;
  next_order integer;
BEGIN
  SELECT * INTO target_case FROM cases WHERE id = (SELECT case_id FROM offers WHERE id = p_offer_id) FOR UPDATE;
  -- 鍵を待つあいだに取り下げ・見送りになっていることがある
  SELECT * INTO target_offer FROM offers WHERE id = p_offer_id FOR UPDATE;
  IF target_offer.id IS NULL THEN
    RETURN jsonb_build_object('error', 'OFFER_NOT_FOUND');
  END IF;
  -- 選べるのは相談の持ち主(本人の相談)か担当者(会社・地域の相談)。代理の相談は代理の団体の API 側で確かめてから呼ぶ
  IF p_sos_user_id IS DISTINCT FROM target_case.owner_user_id
     AND p_sos_user_id IS DISTINCT FROM target_case.assignee_user_id THEN
    RETURN jsonb_build_object('error', 'FORBIDDEN');
  END IF;
  IF target_case.status NOT IN ('OPEN', 'MATCHED') THEN
    RETURN jsonb_build_object('error', 'CASE_NOT_ACTIVE');
  END IF;
  IF target_offer.status NOT IN ('PENDING', 'INVITED') THEN
    RETURN jsonb_build_object('error', 'OFFER_NOT_PENDING');
  END IF;

  SELECT count(*) INTO accepted_count FROM offers
  WHERE case_id = target_offer.case_id AND status = 'ACCEPTED';
  IF accepted_count >= p_max_accepted THEN
    RETURN jsonb_build_object('error', 'MAX_REACHED');
  END IF;

  SELECT COALESCE(max(accepted_order), 0) + 1 INTO next_order FROM offers
  WHERE case_id = target_offer.case_id;

  UPDATE offers
  SET status = 'ACCEPTED', accepted_order = next_order, accepted_at = now(),
      accepted_by_user_id = p_sos_user_id, updated_at = now()
  WHERE id = p_offer_id;

  UPDATE cases SET status = 'MATCHED', started_at = COALESCE(started_at, now()), updated_at = now()
  WHERE id = target_offer.case_id AND status = 'OPEN';

  IF accepted_count + 1 >= p_max_accepted THEN
    UPDATE offers
    SET status = 'DECLINED', declined_at = now(), declined_by_user_id = p_sos_user_id, updated_at = now()
    WHERE case_id = target_offer.case_id AND id <> p_offer_id AND status IN ('PENDING', 'INVITED');
  END IF;

  RETURN jsonb_build_object('ok', true, 'accepted_order', next_order,
    'auto_declined', accepted_count + 1 >= p_max_accepted);
END;
$$;

-- 後始末は、この移行の関数の中からも、アプリ(service_role)が呼ぶ関数の中からも呼ばれる
REVOKE ALL ON FUNCTION settle_unsupported_cases(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION settle_unsupported_cases(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION withdraw_offer(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION withdraw_offer(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION decline_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION decline_offer(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION withdraw_waiting_offers(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION withdraw_waiting_offers(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION stop_supporting(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION accept_sos_offer(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION accept_sos_offer(uuid, uuid, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- すでにずれている行を直す
-- ---------------------------------------------------------------------------
-- 止めた・閉じた団体の、まだ選ばれていない申し出(契約が終わった団体の分は、毎日の処理が取り下げる)
SELECT withdraw_waiting_offers(ARRAY(SELECT id FROM organizations WHERE status <> 'ACTIVE' OR vetting_status = 'SUSPENDED'));
-- 支え手のいない「支援中」
SELECT settle_unsupported_cases(ARRAY(
  SELECT c.id FROM cases c WHERE c.status = 'MATCHED' AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status = 'ACCEPTED')
));
-- 受付中の相談のうち、返事のない招待が残っているものと、申し出がないと知らせたあとに申し出が取り下げ・見送りになったもの。
-- 知らせ直したあとは印のほうが新しくなるので、もう一度流しても外れない
SELECT settle_unsupported_cases(ARRAY(
  SELECT c.id FROM cases c WHERE c.status = 'OPEN' AND EXISTS (
    SELECT 1 FROM offers o WHERE o.case_id = c.id AND (o.status = 'INVITED'
      OR (o.status = 'WITHDRAWN' AND o.withdrawn_at > c.escalated_at) OR (o.status = 'DECLINED' AND o.declined_at > c.escalated_at)))
));

COMMIT;
