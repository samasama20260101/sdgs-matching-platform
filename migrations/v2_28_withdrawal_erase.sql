-- ============================================================================
-- v2_28_withdrawal_erase.sql(#224、2026-12-23)
-- 目的: 退会を、規約の改定案(利用規約 第7条3項・4項、プライバシーポリシー 第12条2項・3項、支え手向け利用規約 第1条13項・14項)の
--   約束どおりにする。withdraw_person を作り直し、1 つのトランザクションで次を行う。
--   1. 団体: ただ 1 人の管理の人なら次の管理の人に引き継ぐ(p_successors)。ほかにメンバーがいなければ登録を閉じる
--   2. 個人として出した相談(と、閉じた会社・地域の相談)の題・本文・やりとり・地域を、状態にかかわらず消す。番号・状態・指標・要約は残す
--   3. ほかにメンバーがいる会社・地域の相談は残し、担当者を替え、書いた文の名前を会社・地域の名前にする
--   4. 支え手として、ほかの人の相談に書いた文と申し出の言葉は残し、名前を消す(画面は「退会した人」と出す)
--   5. 本人の記録・登録・連絡先を消す
--   あわせて、消したあとに、走っていた処理(AI の分類・提案・やりとりの送信)が中身を書き戻さないように、DB で止める。
-- 足すもの: cases.consultee_withdrawn_at / users.auth_deleted_at / 表 pending_file_deletions(Storage から消すファイルの控え)
-- 実行場所と順番: v2_27 のあと。Staging で確かめてから本番。新しい版のアプリは新しい列を読むので、アプリより先に流す。
-- 前の版のアプリ: p_user_id だけを渡す今の呼び方のまま動き、消す範囲は新しい決まりになる。
--   ほかにメンバーのいない団体は、前の版では退会を断っていたが、これを流すと登録を閉じて退会できる。
-- 影響: 今ある相談と利用者の行は書き換えない(列は NULL で足す)。すでに退会した人の相談も、この移行では消さない。
-- 戻し方: v2_20 の withdraw_person(uuid)と、000_baseline の prevent_last_active_organization_owner_removal を流し直し、
--   DROP FUNCTION withdraw_person(uuid, jsonb), erase_consultations(uuid[], uuid), stop_supporting(uuid, uuid);
--   DROP FUNCTION keep_erased_case_empty() CASCADE; DROP FUNCTION refuse_writes_to_erased_case() CASCADE;
--   DROP FUNCTION refuse_rows_of_withdrawn_person() CASCADE; DROP FUNCTION keep_withdrawn_person_empty() CASCADE;
--   (列と pending_file_deletions は残してよい)。退会で消した中身は戻らない。
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 列と表
-- ---------------------------------------------------------------------------
ALTER TABLE cases ADD COLUMN IF NOT EXISTS consultee_withdrawn_at timestamptz;
COMMENT ON COLUMN cases.consultee_withdrawn_at IS '相談者が退会して、題・本文・やりとり・地域を消した日時。支え手には「相談者が退会しました」とだけ見せる(#224)';

ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_deleted_at timestamptz;
COMMENT ON COLUMN users.auth_deleted_at IS '退会した人の Auth のアカウント(メールアドレスなど)を消し終えた日時。withdrawn_at があってこれが NULL の人は、毎日の処理が消し直す(#224)';

COMMENT ON COLUMN messages.sender_display_name_snapshot IS '送ったときの名前。退会した人の文は NULL にし、画面では「退会した人」と出す(会社・地域の相談の側の文は、その会社・地域の名前。#224)';

-- Storage のファイルは SQL では消せないので、置き場所を控え、アプリが消してから行を消す
CREATE TABLE IF NOT EXISTS pending_file_deletions (
    bucket     text NOT NULL,
    path       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (bucket, path)
);
COMMENT ON TABLE pending_file_deletions IS '退会で消すと決まったが、まだ Storage に残っているファイル。アプリ(退会の API と毎日の処理)が消したら行を消す(#224)';
ALTER TABLE pending_file_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE pending_file_deletions FROM anon, authenticated;
GRANT ALL ON TABLE pending_file_deletions TO service_role;

-- ---------------------------------------------------------------------------
-- 消したあとに書き戻させない。相談の行の鍵を待ってから見るので、退会と同時に走っていた書き込みも止まる
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION keep_erased_case_empty()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.consultee_withdrawn_at := OLD.consultee_withdrawn_at;
  NEW.title := OLD.title;
  NEW.description_free := OLD.description_free;
  NEW.intake_qna := OLD.intake_qna;
  NEW.ai_sdg_suggestion := OLD.ai_sdg_suggestion;
  NEW.sensitive_reasons := OLD.sensitive_reasons;
  NEW.region_country := OLD.region_country;
  NEW.region_area := OLD.region_area;
  NEW.region_code := OLD.region_code;
  NEW.municipality_code := OLD.municipality_code;
  NEW.entry_code := OLD.entry_code;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS keep_erased_case_empty ON cases;
CREATE TRIGGER keep_erased_case_empty BEFORE UPDATE ON cases
  FOR EACH ROW WHEN (OLD.consultee_withdrawn_at IS NOT NULL)
  EXECUTE FUNCTION keep_erased_case_empty();

CREATE OR REPLACE FUNCTION refuse_writes_to_erased_case()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  erased_at timestamptz;
BEGIN
  SELECT consultee_withdrawn_at INTO erased_at FROM cases WHERE id = NEW.case_id FOR KEY SHARE;
  IF erased_at IS NULL THEN
    RETURN NEW;
  END IF;
  -- 指標の番号は集計のために残すので、理由の文だけを落とす。ほかは行ごと書かない
  IF TG_TABLE_NAME = 'case_indicators' THEN
    NEW.reason := NULL;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['messages', 'case_addenda', 'case_translations', 'case_suggestions', 'case_internal_notes', 'case_handover_codes', 'coordinator_nudges', 'offers', 'case_indicators'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS refuse_writes_to_erased_case ON %I', t);
    EXECUTE format('CREATE TRIGGER refuse_writes_to_erased_case BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION refuse_writes_to_erased_case()', t);
  END LOOP;
END;
$$;

-- 退会した人に、社会貢献の記録とありがとうを付けない(団体の一員として受け持ったままの相談が、あとで解決したとき)。
-- 相談を届ける途中(AI の分類を待つあいだ)に退会した人の相談と、退会と同時に走っていた送信・登録(名前・本名・端末が入る)も、残さない
CREATE OR REPLACE FUNCTION refuse_rows_of_withdrawn_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  person uuid := (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'cases' THEN 'owner_user_id' WHEN 'supporter_badges' THEN 'supporter_user_id' WHEN 'messages' THEN 'sender_user_id' ELSE 'user_id' END)::uuid;
  left_at timestamptz;
BEGIN
  -- 知らせの文(SYSTEM)は名前を持たず、毎日の処理が、退会した人の受け持っていた相談にも入れる
  IF TG_TABLE_NAME = 'messages' AND to_jsonb(NEW) ->> 'message_type' = 'SYSTEM' THEN
    RETURN NEW;
  END IF;
  SELECT withdrawn_at INTO left_at FROM users WHERE id = person FOR KEY SHARE;
  RETURN CASE WHEN left_at IS NULL THEN NEW END;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contributions', 'supporter_badges', 'cases', 'messages', 'supporter_profiles', 'notification_prefs', 'push_subscriptions', 'organization_memberships'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS refuse_rows_of_withdrawn_person ON %I', t);
    EXECUTE format('CREATE TRIGGER refuse_rows_of_withdrawn_person BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION refuse_rows_of_withdrawn_person()', t);
  END LOOP;
END;
$$;

-- 退会した人の行に、呼び名・年齢・地域などを書き戻させない(ログインの情報を消し終えるまでの間に届いた「わたし」の更新など)
CREATE OR REPLACE FUNCTION keep_withdrawn_person_empty()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.display_name := OLD.display_name;
  NEW.real_name := OLD.real_name;
  NEW.email := OLD.email;
  NEW.phone := OLD.phone;
  NEW.organization_name := OLD.organization_name;
  NEW.supporter_type := OLD.supporter_type;
  NEW.region_country := OLD.region_country;
  NEW.region_code := OLD.region_code;
  NEW.municipality_code := OLD.municipality_code;
  NEW.postal_code := OLD.postal_code;
  NEW.prefecture := OLD.prefecture;
  NEW.address_structured := OLD.address_structured;
  NEW.sos_region_code := OLD.sos_region_code;
  NEW.gender := OLD.gender;
  NEW.birth_date := OLD.birth_date;
  NEW.age_years := OLD.age_years;
  NEW.age_base_date := OLD.age_base_date;
  NEW.bio := OLD.bio;
  NEW.social_links := OLD.social_links;
  NEW.translate_consent_at := OLD.translate_consent_at;
  NEW.is_suspended := OLD.is_suspended;
  NEW.withdrawn_at := OLD.withdrawn_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS keep_withdrawn_person_empty ON users;
CREATE TRIGGER keep_withdrawn_person_empty BEFORE UPDATE ON users
  FOR EACH ROW WHEN (OLD.withdrawn_at IS NOT NULL)
  EXECUTE FUNCTION keep_withdrawn_person_empty();

-- ---------------------------------------------------------------------------
-- 最後の管理の人を外せない決まり(000_baseline)に、閉じた団体(ARCHIVED)の例外を足す。ほかは同じ
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_last_active_organization_owner_removal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF OLD.role = 'OWNER'
       AND OLD.status = 'ACTIVE'
       AND (
           TG_OP = 'DELETE'
           OR (
               TG_OP = 'UPDATE'
               AND (NEW.role <> 'OWNER' OR NEW.status <> 'ACTIVE')
           )
       )
    THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(OLD.organization_id::text, 0));

        IF NOT EXISTS (
            SELECT 1
            FROM organization_memberships om
            WHERE om.organization_id = OLD.organization_id
              AND om.id <> OLD.id
              AND om.role = 'OWNER'
              AND om.status = 'ACTIVE'
        ) AND NOT EXISTS (
            SELECT 1 FROM organizations o WHERE o.id = OLD.organization_id AND o.status = 'ARCHIVED'
        ) THEN
            RAISE EXCEPTION 'organization must retain at least one active OWNER';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 相談の中身を消す。相談の行(種類・状態・日時・機微と 18 歳未満の印・指標の番号)と要約(case_summaries)は残す。
-- 取り下げた(受付中・支援中だった)相談の数を返す。withdraw_person の中からだけ呼ぶ
-- 相談に付く列や表を足したら、ここで消すか残すかを決める(scripts/tests/withdrawalErase.test.ts が、決めていない列と表を知らせる)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION erase_consultations(p_case_ids uuid[], p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  cancelled_count integer;
BEGIN
  -- 書き込みの途中のものが終わるのを待ってから消す
  PERFORM 1 FROM cases WHERE id = ANY (p_case_ids) ORDER BY id FOR UPDATE;
  SELECT count(*) INTO cancelled_count FROM cases WHERE id = ANY (p_case_ids) AND status IN ('OPEN', 'MATCHED');

  -- v1 の災害の相談の写真(intake_qna.photos)。置き場所を控えてから消す
  INSERT INTO pending_file_deletions (bucket, path)
  SELECT 'case-photos', photo ->> 'path'
  FROM cases c
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.intake_qna -> 'photos') = 'array' THEN c.intake_qna -> 'photos' ELSE '[]'::jsonb END) AS photo
  WHERE c.id = ANY (p_case_ids) AND photo ->> 'path' IS NOT NULL
  ON CONFLICT DO NOTHING;

  -- 文そのものの行は消す(message_translations は messages と一緒に消える)
  DELETE FROM messages WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_addenda WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_translations WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_suggestions WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_handover_codes WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_internal_notes WHERE case_id = ANY (p_case_ids);

  -- 行を残すものは、文だけを消す
  UPDATE offers SET message = '', withdrawal_reason = NULL WHERE case_id = ANY (p_case_ids);
  UPDATE offers SET status = 'DECLINED', declined_at = now(), declined_by_user_id = p_user_id, updated_at = now()
  WHERE case_id = ANY (p_case_ids) AND status IN ('PENDING', 'INVITED');
  UPDATE coordinator_nudges SET message = NULL WHERE case_id = ANY (p_case_ids) AND message IS NOT NULL;
  UPDATE case_referrals SET note = NULL WHERE case_id = ANY (p_case_ids) AND note IS NOT NULL;
  -- 運営がまだ伝えていないつなぎ先には、もう伝えない
  UPDATE case_referrals SET status = 'WITHDRAWN' WHERE case_id = ANY (p_case_ids) AND status = 'CONSENTED';
  UPDATE case_indicators SET reason = NULL WHERE case_id = ANY (p_case_ids) AND reason IS NOT NULL;
  UPDATE ratings SET comment = NULL WHERE case_id = ANY (p_case_ids) AND comment IS NOT NULL;

  UPDATE cases
  SET title = '',
      description_free = '',
      -- 残すものだけを選ぶ(いつから・望むこと・呼び名・指標の文・v1 の災害の情報と写真は残らない)
      intake_qna = (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(intake_qna) = 'object' THEN intake_qna ELSE '{}'::jsonb END) WHERE key IN ('version', 'indicators', 'indicator_source')),
      ai_sdg_suggestion = NULL,
      sensitive_reasons = '{}',
      region_country = NULL, region_area = NULL, region_code = NULL, municipality_code = NULL,
      -- 相談所のコードは、どの場所から相談したかが分かる
      entry_code = NULL,
      status = CASE WHEN status IN ('OPEN', 'MATCHED') THEN 'CANCELLED' ELSE status END,
      consultee_withdrawn_at = now(),
      updated_at = now()
  WHERE id = ANY (p_case_ids) AND consultee_withdrawn_at IS NULL;

  RETURN cancelled_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 支えるのをやめる。待っている申し出を取り下げ、支援中のものは「支援をやめる」(/api/support/cases/[id]/offer の DELETE)と同じ形で外す。
-- p_organization_id があればその団体の申し出、なければ p_user_id の個人の支え手としての申し出。withdraw_person の中からだけ呼ぶ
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

  UPDATE offers SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by_user_id = p_user_id, updated_at = now()
  WHERE id = ANY (own_offers) AND status IN ('PENDING', 'INVITED');

  WITH stopped AS (
    UPDATE offers o SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by_user_id = p_user_id, updated_at = now()
    FROM cases c
    WHERE o.id = ANY (own_offers) AND o.status = 'ACCEPTED' AND c.id = o.case_id AND c.status = 'MATCHED'
    RETURNING o.case_id
  )
  SELECT coalesce(array_agg(DISTINCT case_id), '{}') INTO left_cases FROM stopped;

  INSERT INTO messages (case_id, sender_user_id, message_type, content)
  SELECT id, p_user_id, 'SYSTEM', '{"key":"offerWithdrawn","params":{}}' FROM unnest(left_cases) AS id;

  -- 選ばれた支え手が誰もいなくなったら受付中に戻す。いなくなった人の解決の報告が残ると、選び直した支え手の相談が 14 日で自動で解決になるので消す
  UPDATE cases c SET status = 'OPEN', supporter_resolved_at = NULL, updated_at = now()
  WHERE c.id = ANY (left_cases) AND c.status = 'MATCHED'
    AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.case_id = c.id AND o.status = 'ACCEPTED');
END;
$$;

-- ---------------------------------------------------------------------------
-- 退会。p_successors は、ただ 1 人の管理の人になっている団体の id → 次の管理の人の organization_memberships.id
-- 返すもの: { ok, cancelled_cases, new_owner_user_ids, orphaned_cases: [{ caseId, displayId }] }
--   / { ok, already } / { error: NOT_FOUND | NOT_PERSON | LAST_OWNER, organization_ids }(error のときは何も変えない)
-- 届いた招待を探すのに auth.users のメールアドレスを読むので、SECURITY DEFINER にする(呼べるのは service_role だけ)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS withdraw_person(uuid);

CREATE OR REPLACE FUNCTION withdraw_person(p_user_id uuid, p_successors jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target users%ROWTYPE;
  person_emails text[];
  org record;
  next_membership organization_memberships%ROWTYPE;
  unsettled uuid[] := '{}';
  closing uuid[] := '{}';
  heirs jsonb := '{}';
  new_owners uuid[] := '{}';
  orphaned jsonb;
  cancelled_count integer;
BEGIN
  SELECT * INTO target FROM users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF target.role <> 'PERSON' THEN
    RETURN jsonb_build_object('error', 'NOT_PERSON');
  END IF;
  IF target.withdrawn_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already', true);
  END IF;
  SELECT coalesce(array_agg(DISTINCT lower(e)), '{}') INTO person_emails
  FROM (SELECT email AS e FROM auth.users WHERE id = target.auth_user_id UNION ALL SELECT target.email) AS known
  WHERE e <> '';

  -- 1. 団体。何かを変える前に、すべての団体で引き継ぐ人が決まっているかを見る。
  --    引き継げる・残っていると数えるのは、アカウントが止まっていないメンバーだけ(止められた人は団体を動かせない)
  FOR org IN
    SELECT o.id, o.status, m.role FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id
    WHERE m.user_id = p_user_id AND m.status = 'ACTIVE' ORDER BY o.id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(org.id::text, 0));
    IF NOT EXISTS (
      SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = org.id AND m.user_id <> p_user_id AND m.status = 'ACTIVE' AND u.withdrawn_at IS NULL AND u.is_suspended IS NOT TRUE
    ) THEN
      closing := closing || org.id;
    ELSIF org.role = 'OWNER' AND org.status <> 'ARCHIVED' AND NOT EXISTS (
      SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = org.id AND m.user_id <> p_user_id AND m.role = 'OWNER' AND m.status = 'ACTIVE' AND u.withdrawn_at IS NULL AND u.is_suspended IS NOT TRUE
    ) THEN
      SELECT m.* INTO next_membership FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = org.id AND m.id::text = p_successors ->> org.id::text
        AND m.user_id <> p_user_id AND m.status = 'ACTIVE' AND u.withdrawn_at IS NULL AND u.is_suspended IS NOT TRUE;
      IF FOUND THEN
        heirs := heirs || jsonb_build_object(org.id::text, jsonb_build_object('membership_id', next_membership.id, 'user_id', next_membership.user_id));
      ELSE
        unsettled := unsettled || org.id;
      END IF;
    END IF;
  END LOOP;
  IF cardinality(unsettled) > 0 THEN
    RETURN jsonb_build_object('error', 'LAST_OWNER', 'organization_ids', to_jsonb(unsettled));
  END IF;

  FOR org IN SELECT key::uuid AS id, (value ->> 'membership_id')::uuid AS membership_id, (value ->> 'user_id')::uuid AS user_id FROM jsonb_each(heirs) LOOP
    UPDATE organization_memberships SET role = 'OWNER' WHERE id = org.membership_id;
    INSERT INTO audit_logs (actor_user_id, organization_id, action, target_table, target_id, metadata)
    VALUES (p_user_id, org.id, 'organization.owner_handover', 'organization_memberships', org.membership_id, '{"role":"OWNER"}');
    new_owners := new_owners || org.user_id;
  END LOOP;

  -- 登録を閉じる。ARCHIVED の団体は、公開のページ・提案・声かけ・審査の対象から外れる
  INSERT INTO pending_file_deletions (bucket, path)
  SELECT 'supporter-photos', photo_path FROM organizations WHERE id = ANY (closing) AND photo_path IS NOT NULL
  ON CONFLICT DO NOTHING;
  UPDATE organizations SET status = 'ARCHIVED', contact_email = NULL, public_email = NULL, phone = NULL, photo_path = NULL WHERE id = ANY (closing);
  UPDATE organization_invitations SET status = CASE WHEN status = 'PENDING' THEN 'CANCELLED' ELSE status END, email = '', token_hash = NULL
  WHERE organization_id = ANY (closing);
  UPDATE coordinator_invites SET expires_at = now() WHERE organization_id = ANY (closing) AND expires_at > now();
  -- 契約は、運営が「終える」・「見送る」を押したときと同じ形にする。窓口の担当者の名前とメールは空にできないので、伏せた字を入れる
  UPDATE coordinator_contracts
  SET ends_on = CASE WHEN status = 'ACTIVE' THEN greatest(starts_on, least(ends_on, (now() AT TIME ZONE 'Asia/Tokyo')::date)) ELSE ends_on END,
      closed_at = CASE WHEN status IN ('ACTIVE', 'REQUESTED') THEN now() ELSE closed_at END,
      status = CASE status WHEN 'ACTIVE' THEN 'ENDED' WHEN 'REQUESTED' THEN 'DECLINED' ELSE status END,
      contact_department = '---', contact_name = '---', contact_email = '---'
  WHERE organization_id = ANY (closing);
  INSERT INTO audit_logs (actor_user_id, organization_id, action, target_table, target_id, metadata)
  SELECT p_user_id, id, 'organization.close', 'organizations', id, '{"reason":"last_member_withdrew"}' FROM unnest(closing) AS id;

  -- 2. 個人として出した相談と、閉じた会社・地域の相談の中身を消す
  cancelled_count := erase_consultations(ARRAY(
    SELECT id FROM cases WHERE (subject_type = 'PERSON' AND owner_user_id = p_user_id) OR subject_organization_id = ANY (closing)
  ), p_user_id);

  -- 閉じた団体が代理で登録し、まだ本人に引き継いでいない相談は、本人の相談なので消さない。
  -- 申し出を選べる人がいなくなるので、運営に回す(コーディネーターの一覧に出る印を付け、アプリが運営に知らせる)
  WITH moved AS (
    UPDATE cases SET assignee_user_id = NULL, escalated_at = coalesce(escalated_at, now()), updated_at = now()
    WHERE proxy_organization_id = ANY (closing) AND owner_user_id IS NULL AND status IN ('OPEN', 'MATCHED') AND consultee_withdrawn_at IS NULL
    RETURNING id, display_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('caseId', id, 'displayId', display_id) ORDER BY display_id), '[]') INTO orphaned FROM moved;

  -- 3. 残る会社・地域の相談と、残る団体の代理の相談: 担当者を、次の管理の人(いなければ、いちばん前からいる管理の人)に替える。
  --    出した人の欄も替える(退会した人のままだと、規約に同意していない人の相談として、分類し直しと要約から外れ続ける)
  UPDATE cases c
  SET assignee_user_id = CASE WHEN c.assignee_user_id = p_user_id THEN heir.user_id ELSE c.assignee_user_id END,
      owner_user_id = CASE WHEN c.owner_user_id = p_user_id THEN coalesce(nullif(c.assignee_user_id, p_user_id), heir.user_id) ELSE c.owner_user_id END
  FROM (
    SELECT o.id AS organization_id, coalesce((heirs -> o.id::text ->> 'user_id')::uuid, (
      SELECT m.user_id FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = o.id AND m.user_id <> p_user_id AND m.role = 'OWNER' AND m.status = 'ACTIVE' AND u.withdrawn_at IS NULL AND u.is_suspended IS NOT TRUE
      ORDER BY coalesce(m.joined_at, m.created_at), m.id LIMIT 1
    )) AS user_id
    FROM organizations o
  ) AS heir
  WHERE (c.assignee_user_id = p_user_id OR c.owner_user_id = p_user_id)
    AND c.consultee_withdrawn_at IS NULL
    AND heir.user_id IS NOT NULL
    AND heir.organization_id = coalesce(c.subject_organization_id, CASE WHEN c.owner_user_id IS NULL THEN c.proxy_organization_id END);
  -- 引き継ぐ人がいない相談(前に抜けた団体が、もう閉じているとき)に、担当者として残さない
  UPDATE cases SET assignee_user_id = NULL WHERE assignee_user_id = p_user_id AND consultee_withdrawn_at IS NULL;

  -- 4. 支えるのをやめる。待っている申し出と支援中の相談を、宙に浮かせない
  PERFORM stop_supporting(p_user_id, id) FROM unnest(closing) AS id;
  PERFORM stop_supporting(p_user_id, NULL);

  --    残る文から名前を消す。会社・地域の相談の側で書いた文は、その会社・地域の名前にする
  UPDATE messages m
  SET sender_display_name_snapshot = CASE WHEN m.sender_role_snapshot = 'SUPPORTER' OR m.message_type = 'SYSTEM' THEN NULL
        ELSE (SELECT o.name FROM cases c JOIN organizations o ON o.id = c.subject_organization_id WHERE c.id = m.case_id) END
  WHERE m.sender_user_id = p_user_id;

  -- 5. 本人の記録・登録・設定・連絡先
  DELETE FROM contributions WHERE user_id = p_user_id;
  DELETE FROM supporter_badges WHERE supporter_user_id = p_user_id;
  DELETE FROM supporter_profiles WHERE user_id = p_user_id;
  DELETE FROM notification_prefs WHERE user_id = p_user_id;
  DELETE FROM push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM coordinator_team_members WHERE user_id = p_user_id;
  DELETE FROM identity_relink_requests WHERE user_id = p_user_id;
  UPDATE ratings SET comment = NULL WHERE rater_user_id = p_user_id AND comment IS NOT NULL;
  UPDATE directory_claim_requests SET requester_email = '', token_hash = NULL, evidence = NULL WHERE requester_user_id = p_user_id;
  -- お問い合わせは、保管期間がポリシーに書かれていないので、だれのものかの結び付きだけを外す
  UPDATE inquiries SET user_id = NULL WHERE user_id = p_user_id;
  -- 届いた招待に残るメールアドレス
  UPDATE organization_invitations SET status = CASE WHEN status = 'PENDING' THEN 'CANCELLED' ELSE status END, email = '', token_hash = NULL
  WHERE accepted_by_user_id = p_user_id OR lower(email) = ANY (person_emails);
  -- 残る団体の連絡先に、この人のログインのアドレスをそのまま使っていたもの
  UPDATE organizations SET contact_email = CASE WHEN lower(contact_email) = ANY (person_emails) THEN NULL ELSE contact_email END,
                           public_email = CASE WHEN lower(public_email) = ANY (person_emails) THEN NULL ELSE public_email END
  WHERE lower(contact_email) = ANY (person_emails) OR lower(public_email) = ANY (person_emails);
  UPDATE coordinator_contracts SET contact_name = '---', contact_email = '---' WHERE lower(contact_email) = ANY (person_emails);

  UPDATE organization_memberships
  SET status = 'LEFT', left_at = now()
  WHERE user_id = p_user_id AND status IN ('INVITED', 'ACTIVE', 'SUSPENDED');
  UPDATE organization_memberships
  SET department = NULL, external_phone = NULL, phone_extension = NULL, admin_note = NULL
  WHERE user_id = p_user_id;

  UPDATE users
  SET display_name = '退会した人',
      age_years = NULL, age_base_date = NULL,
      region_country = NULL, region_code = NULL, municipality_code = NULL,
      real_name = NULL, email = NULL, phone = NULL,
      postal_code = NULL, prefecture = NULL, address_structured = NULL,
      gender = NULL, birth_date = NULL, bio = NULL, social_links = NULL,
      sos_region_code = NULL, supporter_type = NULL, organization_name = NULL,
      -- 残すと、この人の文が、ほかの人の「訳を見る」で AI に送られ続ける
      translate_consent_at = NULL,
      is_suspended = true,
      withdrawn_at = now()
  WHERE id = p_user_id;

  RETURN jsonb_build_object('ok', true, 'cancelled_cases', cancelled_count, 'new_owner_user_ids', to_jsonb(new_owners), 'orphaned_cases', orphaned);
END;
$$;

-- 中で使う関数は、だれからも直接は呼べない(withdraw_person は持ち主の権限で動くので呼べる)
REVOKE ALL ON FUNCTION keep_erased_case_empty() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION refuse_writes_to_erased_case() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION refuse_rows_of_withdrawn_person() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION keep_withdrawn_person_empty() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION erase_consultations(uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION stop_supporting(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION withdraw_person(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION withdraw_person(uuid, jsonb) TO service_role;

-- 流した人が auth.users のメールアドレスを読めないと、退会がすべて失敗する。気づけるように、ここで止める
DO $$
BEGIN
  PERFORM email FROM auth.users LIMIT 1;
END;
$$;

COMMIT;
