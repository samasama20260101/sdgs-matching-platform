-- ============================================================================
-- v2_53_contributions_seen.sql(社会貢献の記録で、届いたことをもう見せたかの印、2026-12-29)
-- 目的: users.contributions_seen_at = 本人の画面で「解決しました」「ありがとう」を最後に見せた記録(contributions)の created_at。
--   これより後の RESOLVED・THANKS の行が「まだ見せていない」になり、記録の画面を開いたときに 1 回だけ見せる。端末でなくサーバーに持つので、機種を替えてもまた流れない
--   - 今いる人の値は、この移行を流した時刻になる(過去の「ありがとう」が一度に流れない)。あとから登録した人は、登録した時刻
--   - 退会すると、trigger が空にし、空のままにする(通知の設定などと同じく、退会で消す)。withdraw_person は作り直さない
-- 前からある物で変えるのは、users に足す列 1 つと trigger 1 つだけ。行は書き換えない(列の既定の値なので、表も書き直さない)
-- 実行場所と順番: v2_52 のあと。**アプリより先に流す**。前の版のアプリはそのまま動く。先にアプリを出しても画面は動き、流すまで「届いたとき」の動きが出ないだけ。
--   何度流しても同じ結果(2 回目からは、今の値を変えない)。users に短く強い鍵を取る。5 秒で取れなければ、何も変えずに止まるので、流し直す
-- 戻し方(アプリは、前の版でも今の版でも動く。流し直すと、流した時刻からやり直しになる):
--   戻す SQL はここから
--     DROP TRIGGER forget_contributions_seen ON users;
--     DROP FUNCTION forget_contributions_seen();
--     ALTER TABLE users DROP COLUMN contributions_seen_at;
--   戻す SQL はここまで
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS contributions_seen_at timestamptz DEFAULT now();
COMMENT ON COLUMN users.contributions_seen_at IS '社会貢献の記録の画面で、届いたことを最後に見せた記録の created_at。これより後の解決と「ありがとう」を、次に開いたとき 1 回だけ見せる。退会した人は NULL';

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

COMMIT;
