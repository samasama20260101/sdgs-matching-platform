-- ============================================================================
-- v2_49_case_outcomes.sql(解決のときの、対策とその後の経過。2026-12-29)
-- 目的: 相談者が、解決のときか解決のあとに、講じた対策とその後の経過を 1 度だけ書けるようにし、解決の要約に使う(利用規約 第4条3項)。
--   - case_addenda.kind: ADDENDUM = 届けた相談への追記(これまでの行はすべてこれ) / OUTCOME = 対策とその後の経過
--   - 追記は seq が 1〜3、経過は seq が 4 だけ。(case_id, seq) が重ならない決まりはそのままなので、経過は 1 つの相談に 1 件で、追記の回数を減らさない
--   - case_summaries.includes_outcome: その要約が経過を使って作ったものか。使っていない要約だけを作り直すため
--   新しい表にしないのは、退会のときの残し方・消し方、退会したあとの書き込みを止める trigger、見える範囲が、相談の追記と同じため
-- 前からある物で変えるのは、case_addenda の seq の CHECK 1 つ(case_addenda_seq_check を case_addenda_kind_seq に替える)と、足す列 2 つだけ。行の中身は変えない
-- 実行場所と順番: v2_48 のあと。**アプリより先に流す**(先にアプリを出すと、相談の画面が開かず、分類と提案と要約も作れない)。
--   前の版のアプリはそのまま動く(kind を書かないので、追記として入る)。何度流しても同じ結果。5 秒で鍵を取れなければ、何も変えずに止まるので、流し直す
-- 戻し方(先にアプリを前の版に戻す。書いてもらった経過は消える。経過を使った要約は残る):
--     DELETE FROM case_addenda WHERE kind = 'OUTCOME';
--     ALTER TABLE case_addenda DROP CONSTRAINT case_addenda_kind_seq, DROP COLUMN kind, ADD CONSTRAINT case_addenda_seq_check CHECK (seq BETWEEN 1 AND 3);
--     ALTER TABLE case_summaries DROP COLUMN includes_outcome;
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE case_addenda ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'ADDENDUM';
ALTER TABLE case_addenda DROP CONSTRAINT IF EXISTS case_addenda_seq_check;
ALTER TABLE case_addenda DROP CONSTRAINT IF EXISTS case_addenda_kind_seq;
ALTER TABLE case_addenda ADD CONSTRAINT case_addenda_kind_seq
  CHECK ((kind = 'ADDENDUM' AND seq BETWEEN 1 AND 3) OR (kind = 'OUTCOME' AND seq = 4));

-- 前の CHECK の名前が違う DB では、経過が 1 件も入らないまま気づけないので、ここで止める
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'case_addenda'::regclass AND contype = 'c' AND conname <> 'case_addenda_kind_seq' AND pg_get_constraintdef(oid) ~ '\mseq\M') THEN
    RAISE EXCEPTION 'case_addenda の seq に、別の名前の CHECK が残っている';
  END IF;
END;
$$;

COMMENT ON TABLE case_addenda IS '届けた相談への追記(#193)と、解決のあとの経過(v2_49)。どちらも書いたあとは直せない。見える範囲は相談の本文と同じ(サーバーだけが読み書きする)。経過を読むのは相談者・選ばれた支え手・運営だけ';
COMMENT ON COLUMN case_addenda.kind IS 'ADDENDUM = 届けた相談への追記(3 回まで) / OUTCOME = 講じた対策とその後の経過(1 つの相談に 1 件、seq は 4)';

ALTER TABLE case_summaries ADD COLUMN IF NOT EXISTS includes_outcome boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN case_summaries.includes_outcome IS '相談者が書いた経過(case_addenda の OUTCOME)を使って作った要約か';

COMMIT;
