-- ============================================================================
-- v2_31_email_change_state.sql(#241、2026-12-25 の会議)
-- 目的: メールアドレスの変更を、今のアドレスでも確かめる(#241)ために要るものを 2 つ足す。
--   1. email_change_waits_for_current(関数): Auth が「今のアドレス」に送ったコードを待っているか。
--      Auth の double_confirm_changes が true のときだけ、今のアドレスにもコードが届く。Auth の API の返事からは、どちらの設定かが分からないので、
--      Auth の表から読む。返すのは true / false だけで、コードもアドレスも返さない。
--      設定を true から false に戻したあと、途中でやめていた人では true のまま残ることがある。画面は、新しいアドレスのコードを先に入れる道をいつも出す
--   2. supporter_profiles.phone_key・phone_key_at: 個人の支え手が確かめた電話番号を、いつから使っているか。
--      今のアドレスのメールを見られない人が SMS でログインし直したとき、前からの番号かを見る。
--      phone_key は番号の HMAC(鍵はサーバーの秘密。番号そのものは今までどおり Auth の中だけ)。Auth の今の番号と一致するときだけ phone_key_at を使う。
--      Auth の phone_change_sent_at は、管理 API でアドレスを変えると消えるので使えない
-- 実行場所と順番: v2_30 のあと。**アプリより先に流す**(先にアプリを出すと、流すまで、個人の支え手の電話番号の確認を保存できない)。
--   前の版のアプリは、流したあともそのまま動く。何度流しても同じ結果
-- 影響: 関数を 1 つと列を 2 つ足すだけ。今ある行は書き換えない(NULL は「いつからか分からない」で、前からとは見なさない。
--   前に確かめた人は、アプリが次に番号を見たときに記録し、そこから 7 日を数える)
-- 戻し方: アプリを前の版に戻してから、
--   DROP FUNCTION email_change_waits_for_current(uuid); ALTER TABLE supporter_profiles DROP COLUMN phone_key, DROP COLUMN phone_key_at;
-- ============================================================================

BEGIN;

-- auth.users を読むので SECURITY DEFINER にする(呼べるのは service_role だけ)
CREATE OR REPLACE FUNCTION email_change_waits_for_current(p_auth_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = p_auth_user_id AND coalesce(email_change, '') <> '' AND coalesce(email_change_token_current, '') <> ''
  );
$$;
COMMENT ON FUNCTION email_change_waits_for_current(uuid) IS 'メールアドレスの変更で、今のアドレスに送ったコードをまだ待っているか(#241)';
REVOKE ALL ON FUNCTION email_change_waits_for_current(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION email_change_waits_for_current(uuid) TO service_role;

ALTER TABLE supporter_profiles
  ADD COLUMN IF NOT EXISTS phone_key text,
  ADD COLUMN IF NOT EXISTS phone_key_at timestamptz;
COMMENT ON COLUMN supporter_profiles.phone_key IS '確かめた電話番号の HMAC。Auth の今の番号と同じかを見るためだけに使う(#241)';
COMMENT ON COLUMN supporter_profiles.phone_key_at IS 'phone_key の番号を初めて記録した日時。番号が変わったら付け直す(#241)';

COMMIT;
