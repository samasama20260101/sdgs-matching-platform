-- ============================================================================
-- v2_32_keep_login_identity.sql(#241、2026-12-25 の会議)
-- 目的: ログインのアドレスの元になっている identity は、利用者が残っている間は外せないようにする。
--   ログインのアドレス(auth.users.email)と同じアドレスを持つ identity が、いつも 1 つは残る。メールの identity でも、
--   Google だけで登録した人の Google の identity でも同じ。アドレスを変えられるのは、確かめる手順(src/lib/domain/accountEmail.ts)を通ったときだけになる
-- 妨げないもの:
--   - 退会・管理 API による利用者の削除(auth.users の行が先に消え、identity は外部キーの ON DELETE CASCADE で消える)
--   - アドレスを持たない identity(LINE・電話番号)をつなぐ・外す
--   - アドレスの変更(本人・運営とも、Auth は identity を消さずに書き換える)
--   - アドレスをまだ確かめていない利用者の identity を、Auth が片付けるとき(コードを入れずにやめた人が、同じアドレスの Google で入ったとき)
-- 実行場所と順番: v2_31 のあと。アプリとの前後は決まっていない(どちらが先でも動く)。何度流しても同じ結果。
--   auth の schema には関数を作れないので public に置く。流す人に auth.identities の TRIGGER 権限が要る
--   (SELECT has_table_privilege('auth.identities', 'TRIGGER'); が true)
-- 影響: 関数を 1 つと、auth.identities に trigger を 1 つ足すだけ。今ある行は変えない
-- 戻し方: auth.identities の持ち主でないので、trigger は外せない。関数の中身を、何もせずに通す形に差し替える:
--   CREATE OR REPLACE FUNCTION keep_login_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END; $$;
-- 単体テスト: scripts/tests/loginIdentity.test.ts(手元の Postgres で、通すものと断るものを確かめる)
-- ============================================================================

BEGIN;

-- auth.users と、同じ人のほかの identity を読むので SECURITY DEFINER にする
CREATE OR REPLACE FUNCTION keep_login_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  login_email text;
BEGIN
  IF coalesce(OLD.email, '') = '' THEN
    RETURN OLD;
  END IF;
  -- 同じ人の identity を 2 つ同時に外して、どちらも「もう片方が残る」と見て通らないよう、1 人ずつ順番に見る
  PERFORM pg_advisory_xact_lock(hashtextextended('keep_login_identity:' || OLD.user_id::text, 0));
  -- 利用者ごと消えるときは、もう行がない
  SELECT lower(email) INTO login_email FROM auth.users WHERE id = OLD.user_id AND email_confirmed_at IS NOT NULL;
  IF coalesce(login_email, '') = '' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.identities WHERE user_id = OLD.user_id AND id <> OLD.id AND lower(email) = login_email) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'keep_login_identity: ログインのアドレスの元になっている identity は、利用者が残っている間は外せない' USING ERRCODE = 'restrict_violation';
END;
$$;
COMMENT ON FUNCTION keep_login_identity() IS 'ログインのアドレスの元になっている identity は、利用者が残っている間は外せない(#241)';
REVOKE ALL ON FUNCTION keep_login_identity() FROM PUBLIC, anon, authenticated;

-- DROP TRIGGER は表の持ち主しかできないので、置き換える形で何度でも流せるようにする
CREATE OR REPLACE TRIGGER keep_login_identity BEFORE DELETE ON auth.identities
  FOR EACH ROW EXECUTE FUNCTION keep_login_identity();

COMMIT;
