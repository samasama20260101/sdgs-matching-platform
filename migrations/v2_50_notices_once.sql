-- ============================================================================
-- v2_50_notices_once.sql(同じ知らせが重ならないようにする、2026-12-29)
-- 目的:
--   - take_lead_notices: 主担当の引き継ぎの取り出しが同時に 2 つ動くと、同じ団体への引き継ぎ 2 件が 2 通に分かれることがあった。取り出しに鍵をかけて、順に動かす。
--     v2_47 の定義から変えたのは、最初に鍵を取る 1 文だけ(権限と search_path は同じ)
--   - case_addenda.other_text_told_at: 経過がもう書いてある相談に、別の文(命・暴力の言葉がある)が送られたことを運営に知らせた時刻。
--     文を変えて何度も送られても、知らせるのは相談ごとに 1 回にする
-- 前からある物で変えるのは、take_lead_notices の中身と、case_addenda に足す列 1 つだけ。行は書き換えない
-- 実行場所と順番: v2_49 のあと。**アプリより先に流す**(先にアプリを出すと、別の経過が送られるたびに知らせが届く)。前の版のアプリはそのまま動く。何度流しても同じ結果。
--   **v2_47 を流し直したら、続けてこれも流す**(流さないと、take_lead_notices が鍵のない前の形に戻る)。5 秒で鍵を取れなければ、何も変えずに止まるので、流し直す
-- 戻し方(先にアプリを前の版に戻す):
--   戻す SQL はここから
--     CREATE OR REPLACE FUNCTION take_lead_notices(p_limit integer DEFAULT 200)
--     RETURNS jsonb
--     LANGUAGE plpgsql
--     SET search_path = public, pg_temp
--     AS $$
--     DECLARE
--       taken jsonb;
--     BEGIN
--       WITH due AS (
--         SELECT o.id FROM offers o JOIN cases c ON c.id = o.case_id
--         WHERE o.lead_handed_at IS NOT NULL AND o.lead_notified_at IS NULL AND o.status = 'ACCEPTED' AND o.accepted_order = 1
--           AND (o.accepted_at IS NULL OR o.lead_handed_at > o.accepted_at)
--           AND c.status = 'MATCHED' AND c.consultee_withdrawn_at IS NULL AND offer_is_active(o)
--         ORDER BY o.lead_handed_at, o.id LIMIT p_limit FOR UPDATE OF o SKIP LOCKED
--       ), marked AS (
--         UPDATE offers o SET lead_notified_at = now() FROM due WHERE o.id = due.id
--         RETURNING o.supporter_user_id, o.created_by_user_id, CASE WHEN o.supporter_kind = 'ORGANIZATION' THEN o.supporter_organization_id END AS supporter_organization_id
--       )
--       SELECT coalesce(jsonb_agg(to_jsonb(marked)), '[]') INTO taken FROM marked;
--       RETURN taken;
--     END;
--     $$;
--     ALTER TABLE case_addenda DROP COLUMN other_text_told_at;
--   戻す SQL はここまで
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION take_lead_notices(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  taken jsonb;
BEGIN
  -- 同時に 2 つ動くと、同じ団体への引き継ぎ 2 件が別々に取り出され、2 通に分かれる(claim_match_notices と同じやり方)
  PERFORM pg_advisory_xact_lock(hashtextextended('take_lead_notices', 0));
  WITH due AS (
    SELECT o.id FROM offers o JOIN cases c ON c.id = o.case_id
    WHERE o.lead_handed_at IS NOT NULL AND o.lead_notified_at IS NULL AND o.status = 'ACCEPTED' AND o.accepted_order = 1
      AND (o.accepted_at IS NULL OR o.lead_handed_at > o.accepted_at)
      AND c.status = 'MATCHED' AND c.consultee_withdrawn_at IS NULL AND offer_is_active(o)
    ORDER BY o.lead_handed_at, o.id LIMIT p_limit FOR UPDATE OF o SKIP LOCKED
  ), marked AS (
    UPDATE offers o SET lead_notified_at = now() FROM due WHERE o.id = due.id
    RETURNING o.supporter_user_id, o.created_by_user_id, CASE WHEN o.supporter_kind = 'ORGANIZATION' THEN o.supporter_organization_id END AS supporter_organization_id
  )
  SELECT coalesce(jsonb_agg(to_jsonb(marked)), '[]') INTO taken FROM marked;
  RETURN taken;
END;
$$;

REVOKE ALL ON FUNCTION take_lead_notices(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION take_lead_notices(integer) TO service_role;

ALTER TABLE case_addenda ADD COLUMN IF NOT EXISTS other_text_told_at timestamptz;
COMMENT ON COLUMN case_addenda.other_text_told_at IS '経過(OUTCOME)がもうある相談に、命・暴力の言葉がある別の文が送られたことを、運営に知らせた時刻。相談ごとに 1 回だけ知らせる(v2_50)';

COMMIT;
