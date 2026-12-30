-- ============================================================================
-- v2_23_consult_embedding_bge_m3.sql(#198 の 5、2026-12-10)
-- 目的: 掲載台帳の埋め込みの列を、Cloudflare Workers AI の bge-m3(@cf/baai/bge-m3)の 1024 次元に合わせる。
--   2026-12-09 に岡本さんが AI を Anthropic に一本化し、埋め込みを OpenAI(text-embedding-3-small、1536 次元)から
--   Workers AI に移すと決めた(#198)。相談文を OpenAI に送らないため(規約・プライバシーポリシーに書く送り先と一致させる)。
--   次元が変わるので、今の 1536 次元の値は使えない。列を作り直して消し、scripts/embed-directory-entries.mts で全件を作り直す。
--   アプリの次元は src/lib/ai/embedding.ts の EMBEDDING_DIMENSIONS(単体テストがこの SQL の vector(1024) と突き合わせる)。
--
-- - directory_entries.consult_embedding を vector(1024) で作り直す(作り直すのは、まだ 1024 次元でないときだけ)。
--   作り直したら、作ったモデル(consult_embedding_model)と指紋(consult_embedding_hash)も空にして、スクリプトが全件を作り直すようにする
-- - HNSW(コサイン)の部分索引を作り直す(列を消すと索引も消える。条件は v2_18 と同じ)
-- - match_directory_by_embedding を作り直す(引数・権限は v2_18 と同じ)。次元が 1024 でない問い合わせには 0 行を返す
--   (pgvector は次元の違うベクトルを比べると誤りを返す。前のアプリ(OpenAI の 1536 次元)が残っている間も、提案は指標の重なりだけで作れる)
--
-- 実行場所: v2_22 のあと(本番は v2_18 のあと、v2 の切り替え #191 の中で続けて流す。本番はまだ埋め込みが無いので消えるものは無い)。
--   何度流しても同じ結果になる(1024 次元の列があれば作り直さない。作り直した後の埋め込みは消さない)。
--   v2_18 を後から流し直すと match_directory_by_embedding が v2_18 の中身に戻るので、そのあとにこれも流し直す。
-- アプリとの順番: どちらが先でも提案は止まらない。前のアプリ(1536 次元)はこの移行のあと 0 行を受け取り、
--   新しいアプリ(1024 次元)はこの移行の前は v2_18 の関数が誤りを返すので、指標の重なりだけで引く(src/lib/server/suggestions.ts)。
--   どちらの間も、意味の近さでは引けない(手元の Postgres 18 + pgvector で確かめた。2026-12-10)。
-- 流してから台帳を作り直すまでのあいだ: 埋め込みの行が無いので、支援団体の提案の候補は指標の重なりだけで引く
--   (match_directory_by_embedding が 0 行を返す。アプリは埋め込みが使えないときと同じに動く)。
--   Staging の台帳(公開・相談を受けている民間の団体、2026-11-23 に 1,791 行)は、流したあとに次で作り直す:
--   npx tsx scripts/embed-directory-entries.mts --env staging --apply(要るものは docs/operations.md の「掲載台帳の埋め込み」)
--
-- 戻し方(1536 次元の OpenAI に戻すとき。作った埋め込みは消える。アプリと台帳のスクリプトも前の版に戻す):
--   BEGIN;
--   ALTER TABLE directory_entries DROP COLUMN IF EXISTS consult_embedding;
--   ALTER TABLE directory_entries ADD COLUMN consult_embedding extensions.vector(1536);
--   UPDATE directory_entries SET consult_embedding_model = NULL, consult_embedding_hash = NULL
--     WHERE consult_embedding_model IS NOT NULL OR consult_embedding_hash IS NOT NULL;
--   COMMIT;
--   そのあと v2_18 を流し直す(索引と match_directory_by_embedding を作る。何度流しても同じ結果)
-- ============================================================================

BEGIN;

DO $$
BEGIN
    -- pgvector は次元を型の修飾子(atttypmod)に持つ。1024 次元の列があれば何もしない
    IF NOT EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'public.directory_entries'::regclass
          AND attname = 'consult_embedding'
          AND NOT attisdropped
          AND atttypmod = 1024
    ) THEN
        -- 索引(directory_entries_consult_embedding_idx)は列と一緒に消える
        ALTER TABLE public.directory_entries DROP COLUMN IF EXISTS consult_embedding;
        ALTER TABLE public.directory_entries ADD COLUMN consult_embedding extensions.vector(1024);
        UPDATE public.directory_entries SET consult_embedding_model = NULL, consult_embedding_hash = NULL
            WHERE consult_embedding_model IS NOT NULL OR consult_embedding_hash IS NOT NULL;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS directory_entries_consult_embedding_idx
    ON directory_entries USING hnsw (consult_embedding extensions.vector_cosine_ops)
    WHERE consult_embedding IS NOT NULL AND accepts_consultation = 'YES' AND visibility = 'PUBLIC';

CREATE OR REPLACE FUNCTION match_directory_by_embedding(p_embedding extensions.vector, p_model text, p_region text, p_limit integer DEFAULT 40)
RETURNS TABLE (id uuid, similarity double precision)
LANGUAGE sql
STABLE
SET search_path = public, extensions
AS $$
    SELECT e.id, 1 - (e.consult_embedding <=> p_embedding) AS similarity
    FROM directory_entries e
    -- 列(vector(1024))と次元が違う問い合わせは比べずに 0 行(上の説明)
    WHERE vector_dims(p_embedding) = 1024
      AND e.kind = 'ORGANIZATION'
      AND e.visibility = 'PUBLIC'
      AND e.accepts_consultation = 'YES'
      AND e.claim_status <> 'CLAIMED'
      AND e.consult_embedding IS NOT NULL
      AND e.consult_embedding_model = p_model
      AND directory_entry_reachable(e, p_region)
    ORDER BY e.consult_embedding <=> p_embedding
    LIMIT least(greatest(coalesce(p_limit, 40), 1), 200)
$$;

REVOKE ALL ON FUNCTION match_directory_by_embedding(extensions.vector, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION match_directory_by_embedding(extensions.vector, text, text, integer) TO service_role;

COMMIT;
