-- ============================================================================
-- v2_41_lead_handover.sql(中心の支え手の引き継ぎ、2026-12-28)
-- 目的: 中心の支え手が抜けた相談を、中心のいないまま残さない。中心がいないと、解決の報告も、ほかの支え手を招くこともできない。
--   決まり: 中心は accepted_order = 1 の支え手。選ばれた支え手がいる支援中の相談には、いつも 1 者だけいる。
--   中心が抜けたら、残った支え手のうち、いちばん早く選ばれた人が中心になる。だれも残っていなければ、次に選ばれた人がなる
--   - settle_case_leads: 中心を決め直すのは、この 1 か所。settle_unsupported_cases(取り下げ・退会・団体を閉じる)と accept_sos_offer(選ぶ)が、相談の行に鍵をかけてから呼ぶ
--   - person_may_support・offer_is_active: 選ばれている支え手が、いまその相談を開けるか。画面と API の決まり(src/lib/faces.ts・src/lib/domain/visibility.ts)と同じ
--   - settle_leads_on_change: 選ばれたまま動けなくなる変更(団体や利用の停止・18歳未満への変更など)を、変えた文と同じトランザクションで拾う trigger の関数。
--     このとき申し出は ACCEPTED のままで(支援中の申し出には触らない決まり)、中心だけが移る。停止を解いても、中心は戻らない
-- 実行場所と順番: v2_40 のあと。アプリとの前後は決まっていない(前の版のアプリもそのまま動く)。何度流しても同じ結果
-- 影響: 関数を 4 つ足し、2 つ(v2_36 の settle_unsupported_cases・accept_sos_offer)を作り直し、6 つの表に trigger を付ける。
--   最後に、中心のいない相談と、中心が動けない相談(どちらも支援中だけ)を直す。5 秒で鍵を取れなければ、何も変えずに止まるので、流し直す。
--   直した数は、流したあとに見る: SELECT count(*) FROM audit_logs WHERE action = 'case.lead_handover';
--   中心のいない相談の数は、流す前にも見られる(v1 の形の DB では列がないので、v2_40 まで流したところで):
--   SELECT count(*) FROM cases c WHERE c.status = 'MATCHED' AND c.consultee_withdrawn_at IS NULL
--     AND EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status = 'ACCEPTED')
--     AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status = 'ACCEPTED' AND o.accepted_order = 1);
-- 戻し方: v2_36 の settle_unsupported_cases と accept_sos_offer を流し直してから、
--   DROP FUNCTION settle_leads_on_change() CASCADE; DROP FUNCTION settle_case_leads(uuid[]), offer_is_active(offers), person_may_support(users);
--   移した中心は audit_logs の case.lead_handover に、前の申し出・次の申し出の番号が残る(戻すときはここから手で戻す)
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 支える側として動ける人か: 運営でなく、退会も停止もしておらず、18歳以上。
-- 今の年齢は、聞いた日の年齢に、日本時間の今日までの年数を足す(src/lib/domain/age.ts の currentAge・canSupportAtAge と同じ。分からない人は止めない)
CREATE OR REPLACE FUNCTION person_may_support(person users)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT person.role = 'PERSON'
    AND person.withdrawn_at IS NULL
    AND person.is_suspended IS NOT TRUE
    AND coalesce(person.age_years + extract(year FROM age((now() AT TIME ZONE 'Asia/Tokyo')::date, person.age_base_date)), 18) >= 18
$$;

-- ---------------------------------------------------------------------------
-- 選ばれている支え手が、いまその相談を開けるか。
--   個人: 支える側として動ける人で、登録が止まっておらず、会社・地域の、機微でも18歳未満でもない相談
--   団体: 閉じても止めてもおらず、承認済みか、始まったことのあるコーディネーターの契約があり、動けるメンバーが 1 人以上いる
-- 2段階認証や規約への同意がまだの人は、済ませれば開けるので、動ける側に数える
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION offer_is_active(o offers)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN o.supporter_kind = 'INDIVIDUAL' THEN
    EXISTS (SELECT 1 FROM supporter_profiles p JOIN users u ON u.id = p.user_id
      WHERE p.user_id = o.supporter_user_id AND p.status = 'ACTIVE' AND person_may_support(u))
    AND EXISTS (SELECT 1 FROM cases c WHERE c.id = o.case_id AND c.subject_type NOT IN ('PERSON', 'NATION') AND c.is_sensitive IS NOT TRUE AND c.is_minor IS NOT TRUE)
  ELSE
    EXISTS (SELECT 1 FROM organizations g WHERE g.id = o.supporter_organization_id AND g.status <> 'ARCHIVED' AND g.vetting_status <> 'SUSPENDED'
      AND (g.vetting_status = 'APPROVED' OR EXISTS (SELECT 1 FROM coordinator_contracts k
        WHERE k.organization_id = g.id AND k.status IN ('ACTIVE', 'ENDED') AND k.ends_on IS NOT NULL AND k.starts_on <= (now() AT TIME ZONE 'Asia/Tokyo')::date)))
    AND EXISTS (SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = o.supporter_organization_id AND m.status = 'ACTIVE' AND person_may_support(u))
  END
$$;

-- ---------------------------------------------------------------------------
-- 支援中の相談の中心を決め直す。呼ぶ側が、相談の行に鍵をかけてから呼ぶ。
-- 動ける中心がいれば変えない。いなければ、動ける支え手のうち、いちばん早く選ばれた人に移す。
-- 動ける支え手がだれもいないときは、いまの中心のままにする(中心が抜けていれば、残った人のうち、いちばん早く選ばれた人を中心にしておく)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settle_case_leads(p_case_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target uuid;
  lead offers%ROWTYPE;
  heir offers%ROWTYPE;
BEGIN
  FOR target IN SELECT id FROM cases WHERE id = ANY (p_case_ids) AND status = 'MATCHED' AND consultee_withdrawn_at IS NULL LOOP
    SELECT * INTO lead FROM offers WHERE case_id = target AND status = 'ACCEPTED' AND accepted_order = 1;
    CONTINUE WHEN lead.id IS NOT NULL AND offer_is_active(lead);
    SELECT o.* INTO heir FROM offers o
    WHERE o.case_id = target AND o.status = 'ACCEPTED' AND o.id IS DISTINCT FROM lead.id AND (lead.id IS NULL OR offer_is_active(o))
    ORDER BY offer_is_active(o) DESC, coalesce(o.accepted_at, o.created_at), o.accepted_order, o.id LIMIT 1;
    CONTINUE WHEN heir.id IS NULL;
    -- 同じ相談の中で番号は重ならない(一意の索引)ので、前の中心を先に動かす
    UPDATE offers SET accepted_order = (SELECT max(accepted_order) + 1 FROM offers WHERE case_id = target), updated_at = now() WHERE id = lead.id;
    UPDATE offers SET accepted_order = 1, updated_at = now() WHERE id = heir.id;
    INSERT INTO audit_logs (action, target_table, target_id, metadata)
    VALUES ('case.lead_handover', 'cases', target, jsonb_build_object('from_offer_id', lead.id, 'to_offer_id', heir.id));
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 申し出が抜けたあとの相談の後始末(v2_36 と同じ。最後に中心を決め直す)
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
  -- 残った支え手がいれば、中心を決め直す
  PERFORM settle_case_leads(p_case_ids);
END;
$$;

-- ---------------------------------------------------------------------------
-- 相談者が申し出を選ぶ(v2_36 と同じ。中心がいなければ、選ばれた人が中心になる)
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

  -- 中心がいない・いまの中心が動けない相談では、選ばれた人が中心になる
  PERFORM settle_case_leads(ARRAY[target_case.id]);
  SELECT accepted_order INTO next_order FROM offers WHERE id = p_offer_id;

  IF accepted_count + 1 >= p_max_accepted THEN
    UPDATE offers
    SET status = 'DECLINED', declined_at = now(), declined_by_user_id = p_sos_user_id, updated_at = now()
    WHERE case_id = target_offer.case_id AND id <> p_offer_id AND status IN ('PENDING', 'INVITED');
  END IF;

  RETURN jsonb_build_object('ok', true, 'accepted_order', next_order,
    'auto_declined', accepted_count + 1 >= p_max_accepted);
END;
$$;

-- ---------------------------------------------------------------------------
-- 選ばれたまま動けなくなった・また動けるようになった支え手の相談で、中心を決め直す。
-- 相談者が選ぶのと重なっても、どちらかが相談の行の鍵を待ち、あとから進むほうが、先に済んだほうを見て決める。
-- だれが表を変えても動くように、SECURITY DEFINER にする
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settle_leads_on_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person uuid;
  orgs uuid[] := '{}';
  target_cases uuid[];
BEGIN
  IF TG_TABLE_NAME = 'cases' THEN
    PERFORM settle_case_leads(ARRAY[NEW.id]);
    RETURN NULL;
  ELSIF TG_TABLE_NAME = 'organizations' THEN
    orgs := ARRAY[NEW.id];
  ELSIF TG_TABLE_NAME = 'coordinator_contracts' THEN
    orgs := ARRAY[NEW.organization_id];
  ELSIF TG_TABLE_NAME = 'organization_memberships' THEN
    -- 団体の鍵は、メンバーを外す処理(v2_37)・退会と同じもの。同じ団体の 2 人が同時に動けなくなっても、あとのほうが、先のほうを見て決める
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.organization_id::text, 0));
    -- 動ける人が残っていれば、団体はこれまでどおり動ける(相談に鍵をかけずに済ませる)
    IF NEW.status <> 'ACTIVE' AND EXISTS (SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = NEW.organization_id AND m.status = 'ACTIVE' AND person_may_support(u)) THEN
      RETURN NULL;
    END IF;
    orgs := ARRAY[NEW.organization_id];
  ELSIF TG_TABLE_NAME = 'users' THEN
    IF person_may_support(NEW) = person_may_support(OLD) THEN
      RETURN NULL;
    END IF;
    person := NEW.id;
    SELECT coalesce(array_agg(organization_id ORDER BY organization_id), '{}') INTO orgs FROM organization_memberships WHERE user_id = NEW.id AND status = 'ACTIVE';
    PERFORM pg_advisory_xact_lock(hashtextextended(id::text, 0)) FROM unnest(orgs) AS id;
  ELSE
    person := OLD.user_id;
  END IF;
  SELECT coalesce(array_agg(o.case_id), '{}') INTO target_cases FROM offers o JOIN cases c ON c.id = o.case_id
  WHERE o.status = 'ACCEPTED' AND c.status = 'MATCHED'
    AND ((o.supporter_kind = 'INDIVIDUAL' AND o.supporter_user_id = person) OR (o.supporter_kind = 'ORGANIZATION' AND o.supporter_organization_id = ANY (orgs)));
  PERFORM 1 FROM cases WHERE id = ANY (target_cases) ORDER BY id FOR UPDATE;
  PERFORM settle_case_leads(target_cases);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS settle_leads_on_change ON organizations;
CREATE TRIGGER settle_leads_on_change AFTER UPDATE OF status, vetting_status ON organizations
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status OR NEW.vetting_status IS DISTINCT FROM OLD.vetting_status) EXECUTE FUNCTION settle_leads_on_change();
DROP TRIGGER IF EXISTS settle_leads_on_change ON organization_memberships;
CREATE TRIGGER settle_leads_on_change AFTER UPDATE OF status ON organization_memberships
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status AND 'ACTIVE' IN (NEW.status, OLD.status)) EXECUTE FUNCTION settle_leads_on_change();
-- 動ける人のいなかった団体に、招待を受けた人が入る
DROP TRIGGER IF EXISTS settle_leads_on_join ON organization_memberships;
CREATE TRIGGER settle_leads_on_join AFTER INSERT ON organization_memberships
  FOR EACH ROW WHEN (NEW.status = 'ACTIVE') EXECUTE FUNCTION settle_leads_on_change();
-- コーディネーターの契約が、団体が相談を開ける理由になっていることがある
DROP TRIGGER IF EXISTS settle_leads_on_change ON coordinator_contracts;
CREATE TRIGGER settle_leads_on_change AFTER INSERT OR UPDATE OF status, starts_on, ends_on ON coordinator_contracts
  FOR EACH ROW EXECUTE FUNCTION settle_leads_on_change();
DROP TRIGGER IF EXISTS settle_leads_on_change ON users;
CREATE TRIGGER settle_leads_on_change AFTER UPDATE OF role, withdrawn_at, is_suspended, age_years, age_base_date ON users
  FOR EACH ROW EXECUTE FUNCTION settle_leads_on_change();
DROP TRIGGER IF EXISTS settle_leads_on_change ON supporter_profiles;
CREATE TRIGGER settle_leads_on_change AFTER UPDATE OF status OR DELETE ON supporter_profiles
  FOR EACH ROW EXECUTE FUNCTION settle_leads_on_change();
-- 運営が機微にすると、個人の支え手はその相談を開けなくなる
DROP TRIGGER IF EXISTS settle_leads_on_change ON cases;
CREATE TRIGGER settle_leads_on_change AFTER UPDATE OF is_sensitive, is_minor ON cases
  FOR EACH ROW WHEN (NEW.is_sensitive IS DISTINCT FROM OLD.is_sensitive OR NEW.is_minor IS DISTINCT FROM OLD.is_minor) EXECUTE FUNCTION settle_leads_on_change();

REVOKE ALL ON FUNCTION person_may_support(users) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION person_may_support(users) TO service_role;
REVOKE ALL ON FUNCTION offer_is_active(offers) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION offer_is_active(offers) TO service_role;
REVOKE ALL ON FUNCTION settle_case_leads(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION settle_case_leads(uuid[]) TO service_role;
REVOKE ALL ON FUNCTION settle_leads_on_change() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 中心のいない・中心が動けない、支援中の相談を直す
-- ---------------------------------------------------------------------------
SELECT settle_case_leads(ARRAY(SELECT id FROM cases WHERE status = 'MATCHED' AND consultee_withdrawn_at IS NULL ORDER BY id FOR UPDATE));

COMMIT;
