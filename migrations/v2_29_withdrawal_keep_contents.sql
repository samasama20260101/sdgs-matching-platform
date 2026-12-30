-- ============================================================================
-- v2_29_withdrawal_keep_contents.sql(#224、2026-12-25)
-- 目的: 退会しても、相談の題・本文と社会貢献の記録を残す(2026-12-25 の会議で、v2_28 の「消す」を変えた。
--   退会の多い地域や、解決できなかった相談の傾向を、あとで運営が見られるようにするため)。withdraw_person を作り直す。
--   対象の相談: 個人として出した相談と、ほかにメンバーがいなくなって閉じた会社・地域の相談。
--   残す: 題・本文・書き足し・題と本文の訳・地域・分類・提案・評価の言葉。退会した人の contributions と supporter_badges
--   消す(v2_28 と同じ): やりとり(messages と訳)、支え手が書いた文(申し出の言葉とやめた理由・声かけの言葉・つなぎ先への連絡のメモ)。
--         やりとりは通信の秘密にあたり、本人の個別の同意がなければ残せない
--   消す(v2_28 と同じ): 本人の登録情報(users の呼び名・年齢・地域など、支え手の登録、知らせの設定、招待のアドレス)、
--         相談の行に入っている登録情報(下の withdraw_consultations)、引き継ぎコード
--   行う(v2_28 と同じ): 受付中・支援中の取り下げ、待っている申し出を断る、まだ伝えていないつなぎ先への連絡の取りやめ、
--         consultee_withdrawn_at の印。団体の引き継ぎと閉じ方
--   残すはずのものも消すとき(どちらも、指定しないときは消す。残すのは false を渡したときだけ。消さずに残る誤りを起こさない):
--         p_erase_contents = 相談の題・本文など。本人が退会の画面で「相談の内容も消す」を選んだとき
--         p_erase_records = 社会貢献の記録とありがとう
--         今の規約に同意していない人の退会では、両方を消す(v2_28 と同じ範囲。前の規約で「退会したら個人情報を消す」と約束した)
--   残した中身を読めるのは運営だけ。支え手に返さないのはアプリが守る(src/lib/domain/visibility.ts の WITHDRAWN)。
-- 実行場所と順番: v2_28 のあと。Staging も本番も、**ほかの移行と同じく、アプリより先に流す**。
--   前の版のアプリは、この 2 つを渡さないので、v2_28 と同じくすべて消え、何も漏れない。
--   アプリを先に出すと、流すまで退会だけができない(エラーになり、何も変わらない)。何度流しても同じ結果。
-- 影響: 今ある行は書き換えない。v2_28 の退会で消した中身と記録は戻らない。
--   これからは、退会した人の求めで、残した相談の中身を erase_withdrawn_case(相談の id) で消せる(手順は docs/operations.md §5.7)。
-- 戻し方: **先に、残した題・本文を片付ける。** 前の版のアプリは、退会した相談の中身が DB にないことに頼っていて、
--   残したまま戻すと、閉じた会社・地域に名前の残っているメンバーの「わたしの相談」と、声をかけたうえで選ばれた支援団体への
--   コーディネーターの画面などで、題や本文が見えてしまう。
--   1. あとで使うなら、API から読めない別の schema に写す(使わないなら、ここは飛ばす):
--        CREATE SCHEMA withdrawn_backup;
--        CREATE TABLE withdrawn_backup.cases AS SELECT * FROM cases WHERE consultee_withdrawn_at IS NOT NULL;
--        同じように case_addenda・case_translations・case_suggestions・case_indicators・ratings も、case_id がこの相談のものを写す
--   2. 消す: SELECT erase_withdrawn_case(id) FROM cases WHERE consultee_withdrawn_at IS NOT NULL;
--   3. 前の版のアプリに戻す。戻すまでの間に退会した人の分があるので、2 をもう 1 回流す
--   4. DROP FUNCTION freeze_withdrawn_case() CASCADE; DROP FUNCTION refuse_writes_to_withdrawn_case() CASCADE;
--      DROP FUNCTION keep_withdrawn_offer_closed() CASCADE; DROP TRIGGER refuse_withdrawn_owner ON cases;
--      DROP FUNCTION withdraw_person(uuid, jsonb, boolean, boolean); DROP FUNCTION withdraw_consultations(uuid[], uuid, boolean);
--      DROP FUNCTION erase_withdrawn_case(uuid); DROP FUNCTION erase_case_contents(uuid[]); のあと、v2_28 を流し直す
--      (record_case_resolution は、このままで困らない。元に戻すなら v2_14 を流し直す)
-- ============================================================================

BEGIN;

COMMENT ON COLUMN cases.consultee_withdrawn_at IS '相談者が退会した日時。やりとりは消し、題・本文・地域などは残す(本人が消すと選んだ相談と、今の規約に同意していなかった人の相談は、どれも消す)。残ったものを読めるのは運営だけ。支え手には「相談者が退会しました」とだけ見せる(#224)';
COMMENT ON TABLE pending_file_deletions IS '退会で消すと決まったが、まだ Storage に残っているファイル(閉じた団体の写真・v1 の災害の相談の写真)。アプリ(退会の API と毎日の処理)が消したら行を消す(#224)';

-- ---------------------------------------------------------------------------
-- 退会したあとの相談を凍らせる。残した中身を、走っていた処理(AI の分類・提案・やりとりの送信)が書き換えたり足したりしない。
-- v2_28 の keep_erased_case_empty・refuse_writes_to_erased_case は「消したあと」の名前だったので、名前を替える
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS keep_erased_case_empty ON cases;
DROP FUNCTION IF EXISTS keep_erased_case_empty();

CREATE OR REPLACE FUNCTION freeze_withdrawn_case()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.consultee_withdrawn_at := OLD.consultee_withdrawn_at;
  -- 本人の求めで中身を消すとき(erase_withdrawn_case)だけは、その相談の変更を通す
  IF current_setting('samasama.erasing_case', true) = OLD.id::text THEN
    RETURN NEW;
  END IF;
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
COMMENT ON FUNCTION freeze_withdrawn_case() IS '相談者が退会した相談の中身と印を、退会したときのまま凍らせる。変えられるのは erase_withdrawn_case だけ(#224)';

DROP TRIGGER IF EXISTS freeze_withdrawn_case ON cases;
CREATE TRIGGER freeze_withdrawn_case BEFORE UPDATE ON cases
  FOR EACH ROW WHEN (OLD.consultee_withdrawn_at IS NOT NULL)
  EXECUTE FUNCTION freeze_withdrawn_case();

CREATE OR REPLACE FUNCTION refuse_writes_to_withdrawn_case()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  left_at timestamptz;
BEGIN
  -- 相談の行の鍵を待ってから見るので、退会と同時に走っていた書き込みも止まる
  SELECT consultee_withdrawn_at INTO left_at FROM cases WHERE id = NEW.case_id FOR KEY SHARE;
  RETURN CASE WHEN left_at IS NULL THEN NEW END;
END;
$$;
COMMENT ON FUNCTION refuse_writes_to_withdrawn_case() IS '相談者が退会した相談に、行を足さない(エラーにせず飛ばす。#224)';

DO $$
DECLARE
  t text;
BEGIN
  -- 指標(case_indicators)は、退会したあとも運営が仕分けて足すので、運営が足す行だけは止めない
  FOREACH t IN ARRAY ARRAY['messages', 'case_addenda', 'case_translations', 'case_suggestions', 'case_internal_notes', 'case_handover_codes', 'coordinator_nudges', 'offers', 'case_referrals', 'case_indicators'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS refuse_writes_to_erased_case ON %I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS refuse_writes_to_withdrawn_case ON %I', t);
    EXECUTE format('CREATE TRIGGER refuse_writes_to_withdrawn_case BEFORE INSERT ON %I FOR EACH ROW %s EXECUTE FUNCTION refuse_writes_to_withdrawn_case()',
                   t, CASE WHEN t = 'case_indicators' THEN 'WHEN (NEW.source <> ''ADMIN'')' ELSE '' END);
  END LOOP;
END;
$$;
DROP FUNCTION IF EXISTS refuse_writes_to_erased_case();

-- 申し出は行が残るので、退会と同時に走っていた「申し出直す」「取り下げる」が、言葉や理由を入れたり、待っている状態に戻したりしないようにする。
-- 相談の行の鍵は待たない(退会は相談 → 申し出の順に鍵を取るので、待つと互いに止まる)。退会はその相談の申し出の行をすべて書き換えるので、
-- 先に走っていた更新は退会が上書きし、あとから来た更新は退会が終わるのを待ってから、ここで印を見る
CREATE OR REPLACE FUNCTION keep_withdrawn_offer_closed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM cases WHERE id = OLD.case_id AND consultee_withdrawn_at IS NOT NULL) THEN
    NEW.message := '';
    NEW.withdrawal_reason := NULL;
    NEW.status := OLD.status;
    NEW.accepted_order := OLD.accepted_order;
    NEW.declined_at := OLD.declined_at;
    NEW.declined_by_user_id := OLD.declined_by_user_id;
    NEW.withdrawn_at := OLD.withdrawn_at;
    NEW.withdrawn_by_user_id := OLD.withdrawn_by_user_id;
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION keep_withdrawn_offer_closed() IS '相談者が退会した相談の申し出は、言葉を空のままにし、状態を変えない(#224)';

DROP TRIGGER IF EXISTS keep_withdrawn_offer_closed ON offers;
CREATE TRIGGER keep_withdrawn_offer_closed BEFORE UPDATE ON offers
  FOR EACH ROW EXECUTE FUNCTION keep_withdrawn_offer_closed();

-- 引き継ぎコードの受け取りと退会が重なっても、退会した人を相談の持ち主にしない(行の追加は v2_28 で止めている)。
-- 変更は飛ばされ、API は「コードが違うか、期限が切れています」を返す。相談は、代理で登録した団体のもとに残る
DROP TRIGGER IF EXISTS refuse_withdrawn_owner ON cases;
CREATE TRIGGER refuse_withdrawn_owner BEFORE UPDATE OF owner_user_id ON cases
  FOR EACH ROW WHEN (NEW.owner_user_id IS NOT NULL AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id)
  EXECUTE FUNCTION refuse_rows_of_withdrawn_person();

-- ---------------------------------------------------------------------------
-- 相談の中身(題・本文・書き足し・訳・地域・分類・提案・評価の言葉)を消す。退会のとき(p_erase_contents)と、退会したあとに本人が求めたときの両方で使う。
-- 行と、番号・状態・日時・指標の番号・解決の要約は残す。この版の関数の中からだけ呼ぶ
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION erase_case_contents(p_case_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  DELETE FROM case_addenda WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_translations WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_suggestions WHERE case_id = ANY (p_case_ids);
  UPDATE case_indicators SET reason = NULL WHERE case_id = ANY (p_case_ids) AND reason IS NOT NULL;
  UPDATE ratings SET comment = NULL WHERE case_id = ANY (p_case_ids) AND comment IS NOT NULL;
  UPDATE cases
  SET title = '', description_free = '', ai_sdg_suggestion = NULL, sensitive_reasons = '{}',
      region_country = NULL, region_area = NULL, region_code = NULL, municipality_code = NULL,
      intake_qna = (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(intake_qna) = 'object' THEN intake_qna ELSE '{}'::jsonb END) WHERE key IN ('version', 'indicators', 'indicator_source'))
  WHERE id = ANY (p_case_ids);
END;
$$;

-- 退会した人から求められたときに、残した相談の中身を消す。運営が本人かを確かめてから SQL Editor で呼ぶ(docs/operations.md §5.7)。
-- 返すもの: { ok, display_id } / { error: NOT_FOUND | NOT_WITHDRAWN }(error のときは何も変えない)。もう 1 回呼んでも同じ
CREATE OR REPLACE FUNCTION erase_withdrawn_case(p_case_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target cases%ROWTYPE;
BEGIN
  SELECT * INTO target FROM cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF target.consultee_withdrawn_at IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_WITHDRAWN');
  END IF;
  PERFORM set_config('samasama.erasing_case', p_case_id::text, true);
  PERFORM erase_case_contents(ARRAY[p_case_id]);
  PERFORM set_config('samasama.erasing_case', '', true);
  INSERT INTO audit_logs (action, target_table, target_id, metadata) VALUES ('case.erase_withdrawn', 'cases', p_case_id, jsonb_build_object('display_id', target.display_id));
  RETURN jsonb_build_object('ok', true, 'display_id', target.display_id);
END;
$$;
COMMENT ON FUNCTION erase_withdrawn_case(uuid) IS '相談者が退会した相談に残した中身を、本人の求めで消す(#224)';

-- ---------------------------------------------------------------------------
-- 相談者が退会した相談を閉じる。やりとりと、相談の行と表に入っている登録情報を消す。p_erase_contents のときは、題・本文などの中身も消す。
-- 取り下げた(受付中・支援中だった)相談の数を返す。withdraw_person の中からだけ呼ぶ
-- 相談に付く列や表を足したら、ここで消すか残すかを決める(scripts/tests/withdrawalErase.test.ts が、決めていない列と表を知らせる)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS erase_consultations(uuid[], uuid);

CREATE OR REPLACE FUNCTION withdraw_consultations(p_case_ids uuid[], p_user_id uuid, p_erase_contents boolean)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  cancelled_count integer;
BEGIN
  -- 書き込みの途中のものが終わるのを待つ
  PERFORM 1 FROM cases WHERE id = ANY (p_case_ids) ORDER BY id FOR UPDATE;
  SELECT count(*) INTO cancelled_count FROM cases WHERE id = ANY (p_case_ids) AND status IN ('OPEN', 'MATCHED');

  -- v1 の災害の相談の写真(intake_qna.photos)。置き場所を控えてから消す
  INSERT INTO pending_file_deletions (bucket, path)
  SELECT 'case-photos', photo ->> 'path'
  FROM cases c
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.intake_qna -> 'photos') = 'array' THEN c.intake_qna -> 'photos' ELSE '[]'::jsonb END) AS photo
  WHERE c.id = ANY (p_case_ids) AND photo ->> 'path' IS NOT NULL
  ON CONFLICT DO NOTHING;

  -- 引き継ぎコードは使えなくする。v1 の内部メモは、支え手が相談者の氏名や連絡先を見ながら書いたもので、v2 に読む画面もないので消す
  DELETE FROM case_handover_codes WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_internal_notes WHERE case_id = ANY (p_case_ids);

  -- やりとりと、支え手が相談者のことを書いた文を消す(message_translations は messages と一緒に消える)。行を残すものは、文だけを消す
  DELETE FROM messages WHERE case_id = ANY (p_case_ids);
  UPDATE offers SET message = '', withdrawal_reason = NULL WHERE case_id = ANY (p_case_ids);
  UPDATE coordinator_nudges SET message = NULL WHERE case_id = ANY (p_case_ids) AND message IS NOT NULL;
  UPDATE case_referrals SET note = NULL WHERE case_id = ANY (p_case_ids) AND note IS NOT NULL;

  UPDATE offers SET status = 'DECLINED', declined_at = now(), declined_by_user_id = p_user_id, updated_at = now()
  WHERE case_id = ANY (p_case_ids) AND status IN ('PENDING', 'INVITED');
  -- 運営がまだ伝えていないつなぎ先には、もう伝えない
  UPDATE case_referrals SET status = 'WITHDRAWN' WHERE case_id = ANY (p_case_ids) AND status = 'CONSENTED';

  -- 題・本文・地域・分類・提案・評価の言葉も消す
  IF p_erase_contents THEN
    PERFORM erase_case_contents(p_case_ids);
  END IF;

  UPDATE cases
  SET -- intake_qna は、残すと決めた項目だけを残す(ここに無い項目は消える)。
      --   残す: version・locale、indicators・indicator_texts・indicator_source(分類)、since・wish(いつから・望むこと。本文の続き)、
      --         qa・qa_ids(v1 の質問への答え)、disaster の event_id・answers・needs(v1 の災害の相談の答えと分類)
      --   消す: proxy_display_name(代理の登録で聞いた本人の呼び名。登録情報)、
      --         disaster.location(v1 で預かった住まいの市町村と校区。住所として消すと約束した)、photos(v1 の写真。家や人が写る)
      intake_qna = (
        SELECT coalesce(jsonb_object_agg(key, CASE WHEN key = 'disaster' AND jsonb_typeof(value) = 'object' THEN value - 'location' ELSE value END), '{}'::jsonb)
        FROM jsonb_each(CASE WHEN jsonb_typeof(intake_qna) = 'object' THEN intake_qna ELSE '{}'::jsonb END)
        WHERE key IN ('version', 'locale', 'indicators', 'indicator_texts', 'indicator_source', 'since', 'wish', 'qa', 'qa_ids', 'disaster')
      ),
      -- 相談所のコードは、どの店や窓口から相談したかが分かる。残すと約束した「地域」より細かいので消す
      entry_code = NULL,
      status = CASE WHEN status IN ('OPEN', 'MATCHED') THEN 'CANCELLED' ELSE status END,
      consultee_withdrawn_at = now(),
      updated_at = now()
  WHERE id = ANY (p_case_ids) AND consultee_withdrawn_at IS NULL;

  RETURN cancelled_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 退会(団体・個人情報の扱いは v2_28 と同じ)。p_successors は、ただ 1 人の管理の人になっている団体の id → 次の管理の人の organization_memberships.id
-- p_erase_contents は相談の題・本文なども消すか、p_erase_records は社会貢献の記録とありがとうも消すか。残すのは false を渡したときだけ
-- 返すもの: { ok, cancelled_cases, new_owner_user_ids, orphaned_cases: [{ caseId, displayId }] }
--   / { ok, already } / { error: NOT_FOUND | NOT_PERSON | LAST_OWNER, organization_ids }(error のときは何も変えない)
-- 届いた招待を探すのに auth.users のメールアドレスを読むので、SECURITY DEFINER にする(呼べるのは service_role だけ)
-- ---------------------------------------------------------------------------
-- 引数の違う前の形が残ると、どちらを呼ぶか決まらなくなる
DROP FUNCTION IF EXISTS withdraw_person(uuid, jsonb);

CREATE OR REPLACE FUNCTION withdraw_person(p_user_id uuid, p_successors jsonb DEFAULT '{}'::jsonb, p_erase_contents boolean DEFAULT true, p_erase_records boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  -- NULL を渡されたときも消す
  erase_contents boolean := coalesce(p_erase_contents, true);
  erase_records boolean := coalesce(p_erase_records, true);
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

  -- 2. 個人として出した相談と、閉じた会社・地域の相談を閉じる
  cancelled_count := withdraw_consultations(ARRAY(
    SELECT id FROM cases WHERE (subject_type = 'PERSON' AND owner_user_id = p_user_id) OR subject_organization_id = ANY (closing)
  ), p_user_id, erase_contents);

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

  -- 5. 本人の登録・設定・連絡先。社会貢献の記録(contributions)とありがとう(supporter_badges)、この人が書いた評価の言葉(ratings)は、
  --    記録も消すときだけ消す(消すと選んだ相談に付いた評価の言葉は、上の 2 で消えている)。残した記録が指すのは users の番号だけで、その行の名前などは下で消す
  IF erase_records THEN
    DELETE FROM contributions WHERE user_id = p_user_id;
    DELETE FROM supporter_badges WHERE supporter_user_id = p_user_id;
    UPDATE ratings SET comment = NULL WHERE rater_user_id = p_user_id AND comment IS NOT NULL;
  END IF;
  DELETE FROM supporter_profiles WHERE user_id = p_user_id;
  DELETE FROM notification_prefs WHERE user_id = p_user_id;
  DELETE FROM push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM coordinator_team_members WHERE user_id = p_user_id;
  DELETE FROM identity_relink_requests WHERE user_id = p_user_id;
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

-- ---------------------------------------------------------------------------
-- 解決の記録(v2_14 と同じ。対象の人の選び方だけ、解決したときに記録が付いた人を足す)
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
BEGIN
  SELECT * INTO target_case FROM cases WHERE id = p_case_id;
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
      INSERT INTO contributions (user_id, organization_id, case_id, kind, indicator_codes, population, points)
      VALUES (participant.user_id, participant.organization_id, p_case_id, 'RESOLVED', codes, GREATEST(target_case.affected_population, 1), target_points);
      inserted := inserted + 1;
    -- 点が同じでも、指標が入れ替わったら訂正の行を足す(画面は指標ごとの数を最新の行で数える。11/12)
    ELSIF existing_points <> target_points OR latest_codes IS DISTINCT FROM codes THEN
      INSERT INTO contributions (user_id, organization_id, case_id, kind, indicator_codes, population, points, note)
      VALUES (participant.user_id, participant.organization_id, p_case_id, 'CORRECTION', codes, GREATEST(target_case.affected_population, 1),
              target_points - existing_points, '運営が指標を確かめ直した');
      inserted := inserted + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'rows', inserted, 'points', target_points, 'indicators', codes);
END;
$$;
REVOKE ALL ON FUNCTION record_case_resolution(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_case_resolution(uuid) TO service_role;

-- 中で使う関数は、だれからも直接は呼べない(withdraw_person と erase_withdrawn_case は持ち主の権限で動くので呼べる)
REVOKE ALL ON FUNCTION keep_withdrawn_offer_closed() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION erase_case_contents(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION erase_withdrawn_case(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION erase_withdrawn_case(uuid) TO service_role;
REVOKE ALL ON FUNCTION freeze_withdrawn_case() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION refuse_writes_to_withdrawn_case() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION withdraw_consultations(uuid[], uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION withdraw_person(uuid, jsonb, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION withdraw_person(uuid, jsonb, boolean, boolean) TO service_role;

COMMIT;
