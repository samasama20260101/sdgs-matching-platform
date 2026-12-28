-- ============================================================================
-- v2_48_referral_told_notice.sql(運営が団体に伝えたことの知らせ、2026-12-29)
-- 目的: 相談者が「運営から伝えてもらう」を選び、運営が団体に伝えたと記録したときに、相談者に知らせる(プライバシーポリシー 第2条6項)。
--   case_referrals.told_notified_at に、知らせた時刻を入れる。運営が記録を取り消しても消さない(付け直したときに、2 通目を送らないため)
-- 前からある物で変えるのは、case_referrals に足す列 1 つだけ。行は書き換えない
-- 実行場所と順番: v2_47 のあと。アプリより先に流す(先にアプリを出すと、知らせが届かない。記録と画面は動く)。前の版のアプリはそのまま動く。何度流しても同じ結果
-- 戻し方(先にアプリを前の版に戻す。だれに知らせたかの記録が消える):
--     ALTER TABLE case_referrals DROP COLUMN told_notified_at;
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE case_referrals ADD COLUMN IF NOT EXISTS told_notified_at timestamptz;
COMMENT ON COLUMN case_referrals.told_notified_at IS '運営が団体に伝えたことを、相談者に知らせた時刻(v2_48)。1 度だけ。記録を取り消しても消さない';

COMMIT;
