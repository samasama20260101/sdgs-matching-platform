-- ============================================================================
-- v2_25_organization_issue_areas.sql(#211、2026-12-19)
-- 目的: 支援団体が取り組む社会課題(organizations.issue_areas)を足す。
--   個人の支え手の「得意なこと」(supporter_profiles.skill_areas、v2_07)と同じ形で、相談者の種類 × ゴール("PERSON:4" など)。
--   団体は個人・会社・地域の 3 種類の相談を支えるので、PERSON も受ける(個人の支え手は COMPANY と COMMUNITY だけ)。
--   相談をさがす一覧で、取り組む社会課題に合う相談を上に並べるのに使う(src/lib/domain/caseRanking.ts)。見える範囲には使わない
--   (2026-12-13 代表「居住地や困りごとの種類で壁を作らない」)。
--   どの組み合わせを受けるかは API(sanitizeSkillAreas)が決め、DB は形だけを見る。
-- 実行場所: v2_24 のあと。Staging で確かめてから本番(本番は v2 の画面に切り替えるときに続けて流す)。
--   列を足すだけで、行は変えない(既定は空)。何度流しても同じ結果になる。
-- 戻し方:
--   ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_issue_areas_format;
--   ALTER TABLE organizations DROP COLUMN IF EXISTS issue_areas;
-- ============================================================================

BEGIN;

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS issue_areas text[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_issue_areas_format') THEN
    ALTER TABLE organizations ADD CONSTRAINT organizations_issue_areas_format CHECK (
      cardinality(issue_areas) = 0
      OR array_to_string(issue_areas, ',') ~ '^(PERSON|COMPANY|COMMUNITY):[0-9]{1,2}(,(PERSON|COMPANY|COMMUNITY):[0-9]{1,2})*$'
    );
  END IF;
END $$;

COMMENT ON COLUMN organizations.issue_areas IS
    '支援団体が取り組む社会課題。"PERSON:4" の形(相談者の種類 × SDGs のゴール)。相談をさがす一覧の並びに使い、見える範囲には使わない(#211)';

COMMIT;
