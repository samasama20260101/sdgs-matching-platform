-- ============================================================================
-- v2_47_lead_notices.sql(主担当の引き継ぎの知らせ、2026-12-29)
-- 目的: 主担当(中心の支え手。accepted_order = 1)が抜けて新しく主担当になった支え手に、画面とメールで知らせる(プライバシーポリシー 第2条6項)。
--   主担当は 6 つの表の trigger からも移る(v2_41)ので、API ごとに知らせず、移した所で DB が印を付け、アプリが印を 1 回だけ取り出して送る
--   - offers.lead_handed_at: 主担当を引き継いだ時刻 / offers.lead_notified_at: 知らせた時刻
--   - settle_case_leads: v2_41 と同じ。変えたのは、引き継ぐ人を accepted_order = 1 にする UPDATE の 1 文だけ。
--     相談者に選ばれて、そのまま主担当になった人(accepted_at がこのトランザクションの now())には、「選ばれた」の知らせが別に届くので、印を付けない。
--     時刻は、相談の行の鍵を待ったあとの clock_timestamp()。now() だと、待つあいだに選ばれた人の accepted_at より前になることがある
--   - take_lead_notices: まだ知らせていない引き継ぎを、印を付けながら取り出す
-- 前からある物で変えるのは、settle_case_leads の中身と、offers に足す列 2 つ・索引 1 つだけ。行は書き換えない(これまでの引き継ぎは知らせない)
-- 実行場所と順番: v2_46 のあと。**アプリより先に流す**(先にアプリを出すと、支える側の相談の画面が開かない)。前の版のアプリはそのまま動く。何度流しても同じ結果。
--   **v2_41 を流し直したら、続けてこれも流す**(流さないと、settle_case_leads が印を付けない前の形に戻り、だれにも知らせが届かなくなる)。
--   offers に短く強い鍵を取る。5 秒で取れなければ、何も変えずに止まるので、流し直す
-- 戻し方(先にアプリを前の版に戻す。主担当は変わらない。権限は CREATE OR REPLACE では変わらない):
--   戻す SQL はここから
--     CREATE OR REPLACE FUNCTION settle_case_leads(p_case_ids uuid[])
--     RETURNS void
--     LANGUAGE plpgsql
--     SET search_path = public, pg_temp
--     AS $$
--     DECLARE
--       target uuid;
--       lead offers%ROWTYPE;
--       heir offers%ROWTYPE;
--     BEGIN
--       FOR target IN SELECT id FROM cases WHERE id = ANY (p_case_ids) AND status = 'MATCHED' AND consultee_withdrawn_at IS NULL LOOP
--         SELECT * INTO lead FROM offers WHERE case_id = target AND status = 'ACCEPTED' AND accepted_order = 1;
--         CONTINUE WHEN lead.id IS NOT NULL AND offer_is_active(lead);
--         SELECT o.* INTO heir FROM offers o
--         WHERE o.case_id = target AND o.status = 'ACCEPTED' AND o.id IS DISTINCT FROM lead.id AND (lead.id IS NULL OR offer_is_active(o))
--         ORDER BY offer_is_active(o) DESC, coalesce(o.accepted_at, o.created_at), o.accepted_order, o.id LIMIT 1;
--         CONTINUE WHEN heir.id IS NULL;
--         -- 同じ相談の中で番号は重ならない(一意の索引)ので、前の中心を先に動かす
--         UPDATE offers SET accepted_order = (SELECT max(accepted_order) + 1 FROM offers WHERE case_id = target), updated_at = now() WHERE id = lead.id;
--         UPDATE offers SET accepted_order = 1, updated_at = now() WHERE id = heir.id;
--         INSERT INTO audit_logs (action, target_table, target_id, metadata)
--         VALUES ('case.lead_handover', 'cases', target, jsonb_build_object('from_offer_id', lead.id, 'to_offer_id', heir.id));
--       END LOOP;
--     END;
--     $$;
--     DROP FUNCTION take_lead_notices(integer);
--     ALTER TABLE offers DROP COLUMN lead_handed_at, DROP COLUMN lead_notified_at;
--   戻す SQL はここまで
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE offers ADD COLUMN IF NOT EXISTS lead_handed_at timestamptz;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS lead_notified_at timestamptz;
COMMENT ON COLUMN offers.lead_handed_at IS '前の主担当から引き継いだ時刻(v2_47)。相談者に選ばれて主担当になったときは NULL。抜けたあとに選び直されると古い時刻が残るので、accepted_at よりあとのときだけ使う';
COMMENT ON COLUMN offers.lead_notified_at IS '主担当を引き継いだことを知らせた時刻(v2_47)。1 回の引き継ぎに 1 度だけ';
-- まだ知らせていない引き継ぎだけ
CREATE INDEX IF NOT EXISTS idx_offers_lead_notice_due ON offers (lead_handed_at) WHERE lead_handed_at IS NOT NULL AND lead_notified_at IS NULL;

-- ---------------------------------------------------------------------------
-- 支援中の相談の中心を決め直す(v2_41 と同じ。引き継いだ人に印を付ける)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settle_case_leads(p_case_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target uuid;
  lead offers%ROWTYPE;
  heir offers%ROWTYPE;
BEGIN
  FOR target IN SELECT id FROM cases WHERE id = ANY (p_case_ids) AND status = 'MATCHED' AND consultee_withdrawn_at IS NULL LOOP
    SELECT * INTO lead FROM offers WHERE case_id = target AND status = 'ACCEPTED' AND accepted_order = 1;
    CONTINUE WHEN lead.id IS NOT NULL AND offer_is_active(lead);
    SELECT o.* INTO heir FROM offers o
    WHERE o.case_id = target AND o.status = 'ACCEPTED' AND o.id IS DISTINCT FROM lead.id AND (lead.id IS NULL OR offer_is_active(o))
    ORDER BY offer_is_active(o) DESC, coalesce(o.accepted_at, o.created_at), o.accepted_order, o.id LIMIT 1;
    CONTINUE WHEN heir.id IS NULL;
    -- 同じ相談の中で番号は重ならない(一意の索引)ので、前の中心を先に動かす
    UPDATE offers SET accepted_order = (SELECT max(accepted_order) + 1 FROM offers WHERE case_id = target), updated_at = now() WHERE id = lead.id;
    UPDATE offers SET accepted_order = 1, updated_at = now(), lead_notified_at = NULL,
      lead_handed_at = CASE WHEN heir.accepted_at = now() THEN NULL ELSE clock_timestamp() END
    WHERE id = heir.id;
    INSERT INTO audit_logs (action, target_table, target_id, metadata)
    VALUES ('case.lead_handover', 'cases', target, jsonb_build_object('from_offer_id', lead.id, 'to_offer_id', heir.id));
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- まだ知らせていない引き継ぎを、知らせた印を付けながら古い順に取り出す。同時に呼んでも、1 つの引き継ぎは 1 回だけ返る。
-- 支援中で、いまも主担当で、いまその相談を開ける支え手だけ(offer_is_active)。開けない支え手の分は印を付けずに残し、開けるようになったら返す
-- 返すもの: [{ supporter_user_id, created_by_user_id, supporter_organization_id }]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION take_lead_notices(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  taken jsonb;
BEGIN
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

COMMIT;
