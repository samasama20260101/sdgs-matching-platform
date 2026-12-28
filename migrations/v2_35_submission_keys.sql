-- ============================================================================
-- v2_35_submission_keys.sql(公開前の点検、2026-12-28)
-- 目的: 保存のあとで返事が端末に届かず、もう一度押されたときに、同じ相談・書き足し・やりとり・お問い合わせを 2 件にしない。
--   画面が送信ごとに付ける印と中身から作った値(HMAC)を行に残し、同じ値の行は 1 つしか入らないようにする(src/lib/server/submission.ts)。
--   2 回目には、1 回目にできた行の番号を返す。代理の登録も cases の行なので、同じ列で守る
--   残すのは、元の印と鍵がないと何も分からない値だけ。退会しても消さない(相談の中身でも、だれかを指すものでもない)
-- 実行場所と順番: v2_34 のあと。**アプリより先に流す**(先にアプリを出すと、相談・書き足し・やりとり・代理の登録・お問い合わせが保存できない)。
--   前の版のアプリは、この列を書かないので、そのまま動く(二重を防ぐ働きがないだけ)。何度流しても同じ結果
-- 影響: 列を 4 つと索引を 4 つ足すだけ。今ある行は変えない(前からある重なりは、どちらが要る相談かを機械で決められないので触らない)
-- 戻し方: アプリを前の版に戻してから、
--   ALTER TABLE cases DROP COLUMN submission_key; ALTER TABLE messages DROP COLUMN submission_key; ALTER TABLE inquiries DROP COLUMN submission_key;
--   ALTER TABLE case_addenda DROP COLUMN submission_key;
-- ============================================================================

BEGIN;

ALTER TABLE cases ADD COLUMN IF NOT EXISTS submission_key text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS submission_key text;
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS submission_key text;
ALTER TABLE case_addenda ADD COLUMN IF NOT EXISTS submission_key text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_submission_key ON cases (submission_key) WHERE submission_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_submission_key ON messages (submission_key) WHERE submission_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_inquiries_submission_key ON inquiries (submission_key) WHERE submission_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_case_addenda_submission_key ON case_addenda (submission_key) WHERE submission_key IS NOT NULL;

COMMENT ON COLUMN cases.submission_key IS '同じ送信を 2 回受けないための値(HMAC)。中身は読み取れない';
COMMENT ON COLUMN messages.submission_key IS '同じ送信を 2 回受けないための値(HMAC)。中身は読み取れない';
COMMENT ON COLUMN inquiries.submission_key IS '同じ送信を 2 回受けないための値(HMAC)。中身は読み取れない';
COMMENT ON COLUMN case_addenda.submission_key IS '同じ送信を 2 回受けないための値(HMAC)。中身は読み取れない';

COMMIT;
