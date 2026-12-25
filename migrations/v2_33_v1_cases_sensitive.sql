-- ============================================================================
-- v2_33_v1_cases_sensitive.sql(v2.0 #191)
-- 目的: v1 で届いた相談を、機微な相談として扱う(理由 AI_UNAVAILABLE)。
--   v2 は「AI が分類できていない相談は機微として届ける」(AGENTS.md、src/lib/domain/sensitivity.ts)。
--   v1 の相談は v2 の分類を通っていないのに、v2_06 は本人が選んだ指標だけで印を付けるので、
--   本文にだけ命や暴力のことを書いた相談に印が付かなかった。プライバシーポリシー 第3条2項に合わせる。
--   v2 の分類の記録には必ず kind(CLASSIFICATION / REFUSED)がある。それがない相談を v1 の相談とみなす。
--   上げる方向だけ。運営が外した相談(ADMIN_CLEARED)と、相談者が退会した相談は触らない。
-- 実行場所: v2_32 のあと、v2 のアプリを出す前。何度流しても同じ結果。
-- 戻し方: UPDATE cases SET sensitive_reasons = array_remove(sensitive_reasons, 'AI_UNAVAILABLE'),
--           is_sensitive = cardinality(array_remove(sensitive_reasons, 'AI_UNAVAILABLE')) > 0
--         WHERE created_at < <流した時刻> AND 'AI_UNAVAILABLE' = ANY(sensitive_reasons)
--           AND COALESCE(ai_sdg_suggestion ->> 'kind', '') NOT IN ('CLASSIFICATION', 'REFUSED');
-- ============================================================================

BEGIN;

UPDATE cases
SET is_sensitive = true,
    sensitive_reasons = sensitive_reasons || ARRAY['AI_UNAVAILABLE']
WHERE COALESCE(ai_sdg_suggestion ->> 'kind', '') NOT IN ('CLASSIFICATION', 'REFUSED')
  AND NOT (sensitive_reasons && ARRAY['AI_UNAVAILABLE', 'ADMIN_CLEARED'])
  AND consultee_withdrawn_at IS NULL;

COMMIT;
