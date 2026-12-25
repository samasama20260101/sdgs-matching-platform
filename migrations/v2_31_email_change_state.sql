-- ============================================================================
-- v2_31_email_change_state.sql(#241、2026-12-25 の会議)
-- 目的: メールアドレスを変える画面が、「今のアドレス」にもコードが送られたかを知る。
--   Auth の double_confirm_changes が true のときだけ、今のアドレスにもコードが届く。Auth の API の返事からは、どちらの設定かが分からない。
--   false のまま「今のアドレスに届いたコード」を聞くと、届かないコードを待って進めなくなるので、送ったかどうかを Auth の表から読む。
--   返すのは、待っているかどうか(true / false)だけ。コードもアドレスも返さない
-- 実行場所と順番: v2_30 のあと。アプリより先に流す。流さずにアプリを出しても、アドレスは変えられる(新しいアドレスのコードから先に聞く)。
--   何度流しても同じ結果
-- 影響: 関数を 1 つ足すだけ。表も行も変えない
-- 戻し方: DROP FUNCTION email_change_waits_for_current(uuid);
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

COMMIT;
