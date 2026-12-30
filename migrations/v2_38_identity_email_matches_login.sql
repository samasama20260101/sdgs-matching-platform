-- ============================================================================
-- v2_38_identity_email_matches_login.sql(公開前の点検、2026-12-28)
-- 目的: ログインのアドレス(auth.users.email)の決まりを 2 つ、DB でも守る。
--   1. つないだログインの方法(Google など、メール以外の identity)が持つアドレスは、いつも本人のログインのアドレスと同じにする。
--      違うアドレスが書かれたらログインのアドレスに置き換え、確かめ済みの印(email_verified)は外す(連携先が確かめたのは別のアドレスなので)。
--      ログインのアドレスがまだない人(LINE だけの人)の identity には、アドレスを持たせない。
--      identity を足す・その方法で入り直す・ログインのアドレスを変える、のどれでもそろう。大文字と小文字の違いは同じアドレスと見る
--   2. アドレスの変更は、このアプリが使う方式(いつもの supabase。src/lib/supabase/client.ts)で始めたものだけを受け付ける
-- 変えないもの:
--   - アドレスを持たない identity(LINE・電話番号)
--   - ログインのアドレスがまだない人の登録。Google をつないでも、今までどおりアドレスはないままで、「わたし」で登録する。登録すると、
--     そのアドレスのメールの identity ができ、keep_login_identity(v2_32)が守る。Google の identity は、次に Google で入ったときにそろう
--   - どの Google・LINE の人かの見分け(provider と provider_id)。ログインのアドレスと違うアドレスの Google でも、今までどおり同じ人として入れる
--   - identity の created_at・updated_at・last_sign_in_at(どの方法で入ったかを updated_at で見分けている。src/lib/domain/accountEmail.ts の checkRelogin)
--   - 電話番号の変更と、LINE・Google のログイン(src/lib/client/oauthLogin.ts)
-- 1 は値をそろえるだけで、ログインや登録を断らない。断るのは 2 だけ。
-- 値を消さずに置き換えるのは、keep_login_identity(v2_32)と Auth の両方が、ログインのアドレスと同じアドレスの identity があるかを見るため。
-- v2_32 が守るのは「ログインのアドレスと同じアドレスを持つ identity が、いつも 1 つは残る」こと。アドレスがそろった Google も、その 1 つに数える
-- trigger には、見る列も条件(WHEN)も書かない。書くと、Auth の更新がその列の形を変えられなくなる。何を見るかは関数の中で決める
-- 実行場所と順番: v2_37 のあと。アプリとの前後は決まっていない(どちらが先でも動き、前の版のアプリもそのまま動く)。何度流しても同じ結果。
--   auth の表に短い時間だけ鍵をかけるので、人の少ない時刻に流す。5 秒待って取れなければ何も変えずに止まるので、もう一度流す
-- 流す前に見る(postgres は流す人の役割。すべて true であること):
--   SELECT has_table_privilege('postgres', 'auth.users', 'TRIGGER'), has_table_privilege('postgres', 'auth.identities', 'TRIGGER'),
--     has_table_privilege('postgres', 'auth.flow_state', 'TRIGGER'),
--     has_table_privilege('postgres', 'auth.users', 'UPDATE'), has_table_privilege('postgres', 'auth.identities', 'UPDATE'),
--     has_table_privilege('postgres', 'auth.one_time_tokens', 'DELETE'), (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = 'postgres');
-- 影響: 関数を 3 つと trigger を 4 つ足し、最後に、すでにある行をそろえる。流す前に件数を見る(流したあとは、どちらも 0):
--   そろえる identity(ログインのアドレスがある人・ない人): SELECT count(*) FILTER (WHERE u.email <> ''), count(*) FILTER (WHERE coalesce(u.email, '') = '')
--     FROM auth.identities i JOIN auth.users u ON u.id = i.user_id
--     WHERE i.provider <> 'email' AND i.email <> '' AND lower(i.email) <> lower(coalesce(u.email, ''));
--   取り消す、途中のアドレスの変更(本人は「わたし」からやり直せる): SELECT count(*) FROM auth.users
--     WHERE starts_with(email_change_token_current, 'pkce_') OR starts_with(email_change_token_new, 'pkce_');
-- 戻し方: auth の表の持ち主でないので、trigger は外せない。関数の中身を、何もせずに通す形に差し替える:
--   CREATE OR REPLACE FUNCTION match_identity_email() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
--   CREATE OR REPLACE FUNCTION match_identities_to_login_email() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;
--   CREATE OR REPLACE FUNCTION check_email_change_method() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$;
--   置き換えたアドレスは、その人が次に Google で入ったときに Google の値に戻る
-- 単体テスト: scripts/tests/identityEmail.test.ts(手元の Postgres で、Auth が流すのと同じ書き込みを確かめる)
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 流す人から auth の行が見えないと、下の関数は何もそろえないまま通ってしまう。気づけるように、ここで止める
DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'v2_38: 流す人(%)は auth の行を読めない。BYPASSRLS を持つ役割で流す', current_user;
  END IF;
END;
$$;

-- 1. identity が書かれるとき。auth.users を読むので SECURITY DEFINER にする
CREATE OR REPLACE FUNCTION match_identity_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  login_email text;
BEGIN
  -- メールの identity は Auth が書いたまま。identity_data が NULL・文字列・配列のときも、ここで抜ける
  IF NEW.provider = 'email' OR coalesce(NEW.identity_data ->> 'email', '') = '' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- 同時にログインのアドレスが変わると、足したばかりの行は向こうから見えない。変え終わるのを待ってから読む
    SELECT lower(email) INTO login_email FROM auth.users WHERE id = NEW.user_id FOR NO KEY UPDATE;
  ELSE
    -- 今ある行は、アドレスを変える側(下の 2 つ目の関数)がこの行を待つので、ここでは待たない
    SELECT lower(email) INTO login_email FROM auth.users WHERE id = NEW.user_id;
  END IF;
  IF coalesce(login_email, '') = '' THEN
    NEW.identity_data := NEW.identity_data - 'email' - 'email_verified';
  ELSIF lower(NEW.identity_data ->> 'email') <> login_email THEN
    NEW.identity_data := (NEW.identity_data - 'email_verified') || jsonb_build_object('email', login_email);
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION match_identity_email() IS 'メール以外の identity が持つアドレスを、本人のログインのアドレスにそろえる';
REVOKE ALL ON FUNCTION match_identity_email() FROM PUBLIC, anon, authenticated;

-- 1. ログインのアドレスが変わったあと。書き直すだけで、値は上の match_identity_email が決める(決まりを 1 か所にする)
CREATE OR REPLACE FUNCTION match_identities_to_login_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- ログインの記録など、アドレスが変わらない書き込みでは何もしない
  IF NEW.email IS NOT DISTINCT FROM OLD.email THEN
    RETURN NULL;
  END IF;
  UPDATE auth.identities SET identity_data = identity_data
  WHERE user_id = NEW.id AND provider <> 'email' AND email <> '' AND lower(email) <> lower(coalesce(NEW.email, ''));
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION match_identities_to_login_email() IS 'ログインのアドレスが変わったら、その人のメール以外の identity のアドレスもそろえる';
REVOKE ALL ON FUNCTION match_identities_to_login_email() FROM PUBLIC, anon, authenticated;

-- 2. アドレスの変更を始めるとき。auth.users と auth.flow_state の両方で見る。
-- 列は行の JSON から読む(Auth の更新で列がなくなっても、ログインを止めない)。前から同じ値の列は見ない
CREATE OR REPLACE FUNCTION check_email_change_method()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  row_new jsonb := to_jsonb(NEW);
  refused boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'flow_state' THEN
    refused := row_new ->> 'authentication_method' = 'email_change';
  ELSIF starts_with(row_new ->> 'email_change_token_current', 'pkce_') OR starts_with(row_new ->> 'email_change_token_new', 'pkce_') THEN
    refused := TG_OP = 'INSERT'
      OR (row_new ->> 'email_change_token_current', row_new ->> 'email_change_token_new')
        IS DISTINCT FROM (to_jsonb(OLD) ->> 'email_change_token_current', to_jsonb(OLD) ->> 'email_change_token_new');
  END IF;
  IF refused THEN
    RAISE EXCEPTION 'check_email_change_method: この方式では、メールアドレスの変更を受け付けない' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION check_email_change_method() IS 'メールアドレスの変更は、このアプリが使う方式で始めたものだけを受け付ける';
REVOKE ALL ON FUNCTION check_email_change_method() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION keep_login_identity() IS 'ログインのアドレスと同じアドレスを持つ identity は、利用者が残っている間、最後の 1 つを外せない(#241)';

-- DROP TRIGGER は表の持ち主しかできないので、置き換える形で何度でも流せるようにする
CREATE OR REPLACE TRIGGER match_identity_email BEFORE INSERT OR UPDATE ON auth.identities
  FOR EACH ROW EXECUTE FUNCTION match_identity_email();
CREATE OR REPLACE TRIGGER match_identities_to_login_email AFTER UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION match_identities_to_login_email();
CREATE OR REPLACE TRIGGER check_email_change_method BEFORE INSERT OR UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION check_email_change_method();
CREATE OR REPLACE TRIGGER check_email_change_method BEFORE INSERT ON auth.flow_state
  FOR EACH ROW EXECUTE FUNCTION check_email_change_method();

-- すでにある行をそろえる(値は match_identity_email が決める)
UPDATE auth.identities i SET identity_data = i.identity_data FROM auth.users u
WHERE u.id = i.user_id AND i.provider <> 'email' AND i.email <> '' AND lower(i.email) <> lower(coalesce(u.email, ''));

-- 途中のままの変更のうち、この方式でないものを取り消す(列とその値は、Auth が途中の変更を消すときと同じ)
DELETE FROM auth.one_time_tokens
WHERE token_type::text IN ('email_change_token_current', 'email_change_token_new')
  AND user_id IN (SELECT id FROM auth.users WHERE starts_with(email_change_token_current, 'pkce_') OR starts_with(email_change_token_new, 'pkce_'));
UPDATE auth.users
SET email_change = '', email_change_token_current = '', email_change_token_new = '', email_change_sent_at = NULL, email_change_confirm_status = 0
WHERE starts_with(email_change_token_current, 'pkce_') OR starts_with(email_change_token_new, 'pkce_');

COMMIT;
