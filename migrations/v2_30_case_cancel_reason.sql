-- ============================================================================
-- v2_30_case_cancel_reason.sql(#241、2026-12-25 の会議)
-- 目的: 相談者が相談を取り消した理由を持つ。読むのは運営だけ(支え手・コーディネーターに返さず、AI にも送らない。守るのはアプリ)。
--   - cases.cancel_reason: 選んだ理由(1 つ)
--   - cases.cancel_reason_note: 本人が書いた文章(任意。500 字まで)
--   退会したとき: どちらも、相談の本文と同じに扱う(題・本文を残すときは残し、消すときは消す)。
--   そのため、v2_29 の erase_case_contents(中身を消す)と freeze_withdrawn_case(退会したときのまま凍らせる)に、2 つの列を足して作り直す
-- 実行場所と順番: v2_29 のあと。Staging も本番も、**アプリより先に流す**(先にアプリを出すと、流すまで相談を取り消せない)。
--   前の版のアプリは理由を渡さずに取り消す。DB は理由のない取り消しを断らないので、流してからアプリを出すまでの間も取り消せる
--   (理由を必ず選んでもらうのは、アプリの API)。
--   何度流しても同じ結果。**v2_29 を流し直したら、これも流し直す**(2 つの関数が v2_29 の形に戻り、退会で理由が消えなくなるため)
-- 影響: 列を 2 つ足し、関数を 2 つ作り直すだけ。今ある行は書き換えない(前に取り消した相談の理由は NULL)
-- 戻し方: アプリを前の版に戻してから、v2_29 を流し直し、
--   ALTER TABLE cases DROP COLUMN cancel_reason_note, DROP COLUMN cancel_reason;(書いてもらった理由は戻らない)
-- ============================================================================

BEGIN;

ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancel_reason_note text;
-- 値と字数は src/lib/domain/cancelReason.ts と同じ
ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_cancel_reason_allowed;
ALTER TABLE cases ADD CONSTRAINT cases_cancel_reason_allowed
  CHECK (cancel_reason IN ('SOLVED_ELSEWHERE', 'NO_MATCH', 'NO_REPLY', 'NOT_NOW', 'OTHER'));
ALTER TABLE cases DROP CONSTRAINT IF EXISTS cases_cancel_reason_note_length;
ALTER TABLE cases ADD CONSTRAINT cases_cancel_reason_note_length
  CHECK (cancel_reason_note IS NULL OR (cancel_reason IS NOT NULL AND char_length(cancel_reason_note) BETWEEN 1 AND 500));
COMMENT ON COLUMN cases.cancel_reason IS '相談者が取り消すときに選んだ理由。運営だけが読む。NULL は、取り消していない・理由を聞く前の版で取り消した・退会で取り下げた・退会で相談の内容も消した。退会では相談の本文と同じに扱う(#241)';
COMMENT ON COLUMN cases.cancel_reason_note IS '相談者が取り消すときに書いた文章(任意)。運営だけが読む。退会では相談の本文と同じに扱う(#241)';

-- 退会した相談を凍らせる(v2_29 の形に、取り消した理由と文章を足した)
CREATE OR REPLACE FUNCTION freeze_withdrawn_case()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.consultee_withdrawn_at := OLD.consultee_withdrawn_at;
  -- 本人の求めで中身を消すとき(erase_withdrawn_case)だけは、その相談の変更を通す
  IF current_setting('samasama.erasing_case', true) = OLD.id::text THEN
    RETURN NEW;
  END IF;
  NEW.title := OLD.title;
  NEW.description_free := OLD.description_free;
  NEW.intake_qna := OLD.intake_qna;
  NEW.ai_sdg_suggestion := OLD.ai_sdg_suggestion;
  NEW.sensitive_reasons := OLD.sensitive_reasons;
  NEW.region_country := OLD.region_country;
  NEW.region_area := OLD.region_area;
  NEW.region_code := OLD.region_code;
  NEW.municipality_code := OLD.municipality_code;
  NEW.entry_code := OLD.entry_code;
  NEW.cancel_reason := OLD.cancel_reason;
  NEW.cancel_reason_note := OLD.cancel_reason_note;
  RETURN NEW;
END;
$$;

-- 相談の中身を消す(v2_29 の形に、取り消した理由と文章を足した)。v2_29 の関数の中からだけ呼ぶ
CREATE OR REPLACE FUNCTION erase_case_contents(p_case_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  DELETE FROM case_addenda WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_translations WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_suggestions WHERE case_id = ANY (p_case_ids);
  UPDATE case_indicators SET reason = NULL WHERE case_id = ANY (p_case_ids) AND reason IS NOT NULL;
  UPDATE ratings SET comment = NULL WHERE case_id = ANY (p_case_ids) AND comment IS NOT NULL;
  UPDATE cases
  SET title = '', description_free = '', ai_sdg_suggestion = NULL, sensitive_reasons = '{}',
      region_country = NULL, region_area = NULL, region_code = NULL, municipality_code = NULL, cancel_reason = NULL, cancel_reason_note = NULL,
      intake_qna = (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(intake_qna) = 'object' THEN intake_qna ELSE '{}'::jsonb END) WHERE key IN ('version', 'indicators', 'indicator_source'))
  WHERE id = ANY (p_case_ids);
END;
$$;

REVOKE ALL ON FUNCTION freeze_withdrawn_case() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION erase_case_contents(uuid[]) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
