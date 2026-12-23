-- ============================================================================
-- v2_27_translate_consent.sql(#188・#190)
-- 目的: やりとりの訳の同意(利用規約 第5条5項)を、ほかの同意と別に持つ。
--   - users.translate_consent_at: 同意した日時。NULL は、同意していない・止めた
--   - 同意していない人の文は、ほかの人が「訳を見る」を押しても AI に送らない(messages/translate の API が見る)
--   - 同意と停止の履歴は audit_logs の person.translate_consent に残す
-- 列を足すだけ。何度流しても同じ結果になる。前の版のアプリは、この列を見ない。
-- 実行場所: v2_26 のあと。Staging で確かめてから本番。アプリの新しい版を出す前に流す。
-- 戻し方: ALTER TABLE users DROP COLUMN translate_consent_at;
-- ============================================================================

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS translate_consent_at timestamptz;
COMMENT ON COLUMN users.translate_consent_at IS 'やりとりの訳に同意した日時。NULL は、同意していない・止めた(利用規約 第5条5項)';

COMMIT;
