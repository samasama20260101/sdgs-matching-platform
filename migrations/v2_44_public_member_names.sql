-- ============================================================================
-- v2_44_public_member_names.sql(支援団体の公開ページに載せるメンバーの名前、2026-12-29)
-- 目的: メンバー本人が選んだときだけ、本人が公開用に入力した名前を、支援団体の公開ページに載せる(プライバシーポリシー 第1条・第4条・第12条)。
--   - organization_memberships.public_name: 載せる名前。空なら載せない。呼び名・本名からは入れない
--   - set_public_member_name: 名前を入れる・替える・消す。公開の一覧に載っている団体に、いまいる人だけが入れられる(本人かは API が確かめる)
--   - clear_public_name: 団体を離れた(LEFT)人の名前を消す。退会(withdraw_person)も所属を LEFT にするので、ここで消える
--   - clear_public_names: 団体が公開の一覧から外れたら(停止・見送り・閉じたとき)、メンバーの名前をすべて消す。もう一度承認しても、勝手に載らない
--   利用を止められた人の名前は、行に残したまま、公開ページに出さない(src/lib/server/publicSupporters.ts の publicMemberNames)
-- 実行場所と順番: v2_43 のあと。**アプリより先に流す**(先にアプリを出すと、支援団体のページと公開ページが開かない)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 列を 1 つ・関数を 4 つ・trigger を 2 つ足す。今ある行の中身は変えない。載っている名前は 0 件から始まる
-- 戻し方: アプリを前の版に戻してから、
--   DROP TRIGGER clear_public_names ON organizations; DROP TRIGGER clear_public_name ON organization_memberships;
--   DROP FUNCTION clear_public_names(), clear_public_name(), set_public_member_name(uuid, uuid, text), is_listed_supporter(organizations);
--   ALTER TABLE organization_memberships DROP COLUMN public_name;(入力された名前はすべて消える)
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE organization_memberships ADD COLUMN IF NOT EXISTS public_name text;
-- 決まりの本体は src/lib/domain/publicMemberName.ts。ここでは、長さ・制御文字・はっきりした URL だけを断る
ALTER TABLE organization_memberships DROP CONSTRAINT IF EXISTS organization_memberships_public_name_format;
ALTER TABLE organization_memberships ADD CONSTRAINT organization_memberships_public_name_format CHECK (
  public_name IS NULL
  OR (
    status IN ('ACTIVE', 'SUSPENDED')
    AND char_length(public_name) BETWEEN 1 AND 40
    AND public_name = btrim(public_name)
    AND public_name !~ '[[:cntrl:]]'
    AND public_name !~* '(://|www\.)'
  )
);
COMMENT ON COLUMN organization_memberships.public_name IS '支援団体の公開ページに載せる名前。本人が公開用に入力したときだけ入る。だれでも見られる';

-- 公開の一覧に載る団体か。src/lib/domain/publicSupporter.ts の isListedSupporter と同じ決まり
CREATE OR REPLACE FUNCTION is_listed_supporter(org organizations)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT org.status = 'ACTIVE' AND org.vetting_status = 'APPROVED' AND coalesce(org.application ->> 'purpose', '') <> 'CONSULT'
$$;

-- 返すもの: { ok } / { error: NOT_LISTED | NOT_MEMBER }。団体の行の鍵(FOR SHARE)で、公開から外れる変更と順番を付ける。
-- 先に外れていれば入れず、あとから外れれば下の trigger が消す。消すとき(p_name が NULL)は、公開していない団体でも通す
CREATE OR REPLACE FUNCTION set_public_member_name(p_organization_id uuid, p_user_id uuid, p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  org organizations%ROWTYPE;
BEGIN
  SELECT * INTO org FROM organizations WHERE id = p_organization_id FOR SHARE;
  PERFORM 1 FROM organization_memberships WHERE organization_id = p_organization_id AND user_id = p_user_id AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'NOT_MEMBER');
  END IF;
  IF p_name IS NOT NULL AND is_listed_supporter(org) IS NOT TRUE THEN
    RETURN jsonb_build_object('error', 'NOT_LISTED');
  END IF;
  UPDATE organization_memberships SET public_name = p_name
  WHERE organization_id = p_organization_id AND user_id = p_user_id AND status = 'ACTIVE';
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION clear_public_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.public_name := NULL;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clear_public_name ON organization_memberships;
CREATE TRIGGER clear_public_name BEFORE INSERT OR UPDATE ON organization_memberships
  FOR EACH ROW WHEN (NEW.public_name IS NOT NULL AND NEW.status NOT IN ('ACTIVE', 'SUSPENDED')) EXECUTE FUNCTION clear_public_name();

-- だれが団体を変えても消せるように、SECURITY DEFINER にする
CREATE OR REPLACE FUNCTION clear_public_names()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF is_listed_supporter(NEW) IS NOT TRUE THEN
    UPDATE organization_memberships SET public_name = NULL WHERE organization_id = NEW.id AND public_name IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION clear_public_names() IS '公開の一覧から外れた団体の、公開ページに載せるメンバーの名前を消す';

DROP TRIGGER IF EXISTS clear_public_names ON organizations;
CREATE TRIGGER clear_public_names AFTER UPDATE OF status, vetting_status, application ON organizations
  FOR EACH ROW EXECUTE FUNCTION clear_public_names();

REVOKE ALL ON FUNCTION is_listed_supporter(organizations) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION is_listed_supporter(organizations) TO service_role;
REVOKE ALL ON FUNCTION set_public_member_name(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_public_member_name(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION clear_public_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION clear_public_names() FROM PUBLIC, anon, authenticated;

COMMIT;
