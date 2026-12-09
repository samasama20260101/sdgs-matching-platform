-- ============================================================================
-- v2_22_case_addenda.sql(#193、2026-12-09)
-- 目的: 届けた相談への書き足しを残す表 case_addenda を置く。
--   相談に合う支援団体の提案が 0 件だったとき、相談者が「困っていること、いつからか、どうしたいか」を書き足せる
--   (岡本さんが 12-09 に決めた。キャンバスの決定案 K1〜K3)。追記だけで、元の文(cases.description_free)は変えない。
--   書き足したら、サーバーが元の文と合わせて分類し直し(緊急・機微は上げる方向だけ)、提案を作り直す。
--   決まりは src/lib/domain/caseAddenda.ts(字数 500・回数 3。下の CHECK と同じ数で、単体テストが突き合わせる)。
-- 見える範囲: 相談の本文と同じ。cases と同じく RLS を有効にして規則を置かず、anon・authenticated からは読み書きできない。
--   読み書きはサーバー(service_role)だけで、相談を見られる人にだけ API が渡す(相談者・選ばれた支え手・相談をさがす支え手・運営)。
-- 実行場所: v2_21 のあと。Staging で確かめてから本番(本番は v2 の画面に切り替えるときに続けて流す)。
--   表を足すだけなので、画面を出す前に流してよい。何度流しても同じ結果になる。
-- 消すとき: 相談を消すと書き足しも消える(ON DELETE CASCADE)。書いた人を消すと created_by_user_id が空になる
--   (テスト用ユーザーの消す順番 messages → offers → cases → public.users → auth.users は変わらない)。
-- 戻し方: DROP TABLE IF EXISTS case_addenda;
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS case_addenda (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id            uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    -- 何回目の書き足しか。相談ごとに 1 から数え、重ならない。上限の回数(ADDENDUM_MAX_COUNT)を DB でも止める
    seq                smallint NOT NULL CHECK (seq BETWEEN 1 AND 3),
    -- 書き足した文(前後の空白を除いたもの)。上限の字数(ADDENDUM_MAX_CHARS)を DB でも止める
    body               text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
    -- 書き足した人(本人の相談は本人、会社・地域の相談は担当者、代理の相談は登録した人)
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (case_id, seq)
);

COMMENT ON TABLE case_addenda IS '届けた相談への書き足し(#193)。追記だけ。見える範囲は相談の本文と同じ(サーバーだけが読み書きする)';

ALTER TABLE case_addenda ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE case_addenda FROM anon, authenticated;
GRANT ALL ON TABLE case_addenda TO service_role;

COMMIT;
