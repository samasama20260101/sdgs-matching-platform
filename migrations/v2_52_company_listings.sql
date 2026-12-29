-- ============================================================================
-- v2_52_company_listings.sql(会社も相談の提案に入れる、#207。2026-12-29)
-- 目的:
--   - company_listings: AI が会社の公開サイトを調べて、先に作った会社の一覧。中身は scripts/import-company-listings.mts が入れる(このリポジトリは公開なので、会社の名前をここに書かない)。
--     出すのは unlisted_at と hidden_at の両方が空の行だけ。unlisted_at は取り込みが付け外しし、hidden_at は運営だけが付け外しする(取り込みで戻さない)
--   - case_company_needs: 相談ごとに AI が選んだ、必要なサービスの種類。種類が決まった相談だけに行がある。会社の名前は持たない
--   - case_shown_suggestions: 種類が決まった相談で、相談者の画面に実際に出した支援団体と会社。苦情を受けたときに追うためと、一度出した団体をあとから会社に替えないため
-- 前からある物で変えるのは、erase_case_contents(相談の中身を消す)の中身だけ。v2_30 の定義に、case_company_needs と case_shown_suggestions を消す 2 文を足した。前からある行は書き換えない
-- 実行場所と順番: v2_51 のあと。アプリより先に流す。流しただけでは何も変わらない(COMPANY_LISTINGS_ENABLED が true の環境だけで使う。docs/operations.md §5.12)。
--   前の版のアプリはそのまま動く。何度流しても同じ結果。5 秒で鍵を取れなければ、何も変えずに止まるので、流し直す。
--   **v2_29・v2_30 を流し直したら、これも流し直す**(erase_case_contents が前の形に戻り、選んだ種類が消えなくなる)
-- 戻し方(先に COMPANY_LISTINGS_ENABLED を外す。一覧と、運営が掲載をやめた記録が消える。一覧は取り込み直せる):
--   戻す SQL はここから
--     CREATE OR REPLACE FUNCTION erase_case_contents(p_case_ids uuid[])
--     RETURNS void
--     LANGUAGE plpgsql
--     SET search_path = public
--     AS $$
--     BEGIN
--       DELETE FROM case_addenda WHERE case_id = ANY (p_case_ids);
--       DELETE FROM case_translations WHERE case_id = ANY (p_case_ids);
--       DELETE FROM case_suggestions WHERE case_id = ANY (p_case_ids);
--       UPDATE case_indicators SET reason = NULL WHERE case_id = ANY (p_case_ids) AND reason IS NOT NULL;
--       UPDATE ratings SET comment = NULL WHERE case_id = ANY (p_case_ids) AND comment IS NOT NULL;
--       UPDATE cases
--       SET title = '', description_free = '', ai_sdg_suggestion = NULL, sensitive_reasons = '{}',
--           region_country = NULL, region_area = NULL, region_code = NULL, municipality_code = NULL, cancel_reason = NULL, cancel_reason_note = NULL,
--           intake_qna = (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(intake_qna) = 'object' THEN intake_qna ELSE '{}'::jsonb END) WHERE key IN ('version', 'indicators', 'indicator_source'))
--       WHERE id = ANY (p_case_ids);
--     END;
--     $$;
--     DROP TABLE case_shown_suggestions;
--     DROP TABLE case_company_needs;
--     DROP TABLE company_listings;
--   戻す SQL はここまで
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS company_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_key text NOT NULL,
  area_code text NOT NULL,
  corporate_number text NOT NULL,
  name text NOT NULL,
  address text NOT NULL,
  website_url text NOT NULL,
  evidence_urls text[] NOT NULL DEFAULT '{}',
  source_checked_at timestamptz NOT NULL,
  registry_date date NOT NULL,
  unlisted_at timestamptz,
  hidden_at timestamptz,
  hidden_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_listings_once UNIQUE (service_key, area_code, corporate_number),
  CONSTRAINT company_listings_service CHECK (service_key ~ '^[A-Z][A-Z_]{1,39}$'),
  CONSTRAINT company_listings_area CHECK (area_code ~ '^JP(-(0[1-9]|[1-3][0-9]|4[0-7]))?$'),
  CONSTRAINT company_listings_number CHECK (corporate_number ~ '^[0-9]{13}$'),
  CONSTRAINT company_listings_name CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT company_listings_website CHECK (website_url ~ '^https://[^[:space:]\\]+$' AND website_url !~ '^https://[^/?#]*@'),
  CONSTRAINT company_listings_hidden CHECK ((hidden_at IS NULL) = (hidden_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_company_listings_number ON company_listings (corporate_number);
COMMENT ON TABLE company_listings IS '相談の提案に添える会社の一覧(v2_52、#207)。公開のサイトから作り、国税庁の法人番号のデータと照合したもの。審査した支援団体ではない(organizations・directory_entries と混ぜない)';
COMMENT ON COLUMN company_listings.area_code IS '対応する地域。JP-13 のような都道府県か、全国の JP';
COMMENT ON COLUMN company_listings.source_checked_at IS 'AI が会社のサイトを調べた時刻';
COMMENT ON COLUMN company_listings.registry_date IS '照合に使った、国税庁の法人番号のデータの日付(出典の表記に使う)';
COMMENT ON COLUMN company_listings.unlisted_at IS '取り込んだ一覧から無くなった時刻。取り込みだけが付け外しする';
COMMENT ON COLUMN company_listings.hidden_at IS '運営が掲載をやめた時刻。運営だけが付け外しし、取り込みでは戻さない';

CREATE TABLE IF NOT EXISTS case_company_needs (
  case_id uuid PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
  service_key text NOT NULL,
  chosen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT case_company_needs_service CHECK (service_key ~ '^[A-Z][A-Z_]{1,39}$')
);
COMMENT ON TABLE case_company_needs IS '相談ごとに AI が選んだ、必要なサービスの種類(v2_52、#207)。種類が決まった相談だけに行がある。相談の中身と同じに扱い、返すのは相談者だけ';
COMMENT ON COLUMN case_company_needs.chosen_at IS '種類を選んだ時刻。このあとに一覧へ足された会社は、この相談には出さない(出した団体を、あとから会社に替えないため)';

CREATE TABLE IF NOT EXISTS case_shown_suggestions (
  case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  item_kind text NOT NULL,
  item_id uuid NOT NULL,
  first_shown_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, item_kind, item_id),
  CONSTRAINT case_shown_suggestions_kind CHECK (item_kind IN ('ORGANIZATION', 'COMPANY'))
);
COMMENT ON TABLE case_shown_suggestions IS '必要なサービスの種類が決まった相談(case_company_needs)で、相談者の画面に実際に出した支援団体・窓口(directory_entries の id)と会社(company_listings の id)(v2_52、#207)。読むのは運営の相談の画面と、提案の並べ方だけ';

ALTER TABLE company_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE case_company_needs ENABLE ROW LEVEL SECURITY;
ALTER TABLE case_shown_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON company_listings, case_company_needs, case_shown_suggestions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON company_listings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON case_company_needs TO service_role;
GRANT SELECT, INSERT, DELETE ON case_shown_suggestions TO service_role;

-- 相談者が退会した相談に、行を足さない(v2_29 と同じ)
DROP TRIGGER IF EXISTS refuse_writes_to_withdrawn_case ON case_company_needs;
CREATE TRIGGER refuse_writes_to_withdrawn_case BEFORE INSERT ON case_company_needs
  FOR EACH ROW EXECUTE FUNCTION refuse_writes_to_withdrawn_case();
DROP TRIGGER IF EXISTS refuse_writes_to_withdrawn_case ON case_shown_suggestions;
CREATE TRIGGER refuse_writes_to_withdrawn_case BEFORE INSERT ON case_shown_suggestions
  FOR EACH ROW EXECUTE FUNCTION refuse_writes_to_withdrawn_case();

-- 相談の中身を消す(v2_30 の形に、必要なサービスの種類と、画面に出した提案を足した)。退会の関数の中からだけ呼ぶ
CREATE OR REPLACE FUNCTION erase_case_contents(p_case_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  DELETE FROM case_addenda WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_translations WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_suggestions WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_company_needs WHERE case_id = ANY (p_case_ids);
  DELETE FROM case_shown_suggestions WHERE case_id = ANY (p_case_ids);
  UPDATE case_indicators SET reason = NULL WHERE case_id = ANY (p_case_ids) AND reason IS NOT NULL;
  UPDATE ratings SET comment = NULL WHERE case_id = ANY (p_case_ids) AND comment IS NOT NULL;
  UPDATE cases
  SET title = '', description_free = '', ai_sdg_suggestion = NULL, sensitive_reasons = '{}',
      region_country = NULL, region_area = NULL, region_code = NULL, municipality_code = NULL, cancel_reason = NULL, cancel_reason_note = NULL,
      intake_qna = (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(intake_qna) = 'object' THEN intake_qna ELSE '{}'::jsonb END) WHERE key IN ('version', 'indicators', 'indicator_source'))
  WHERE id = ANY (p_case_ids);
END;
$$;
REVOKE ALL ON FUNCTION erase_case_contents(uuid[]) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
