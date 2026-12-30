-- ============================================================================
-- v2_42_match_notices.sql(合う相談を支え手に知らせるメール、2026-12-28)
-- 目的: 新しく届いた相談のうち、得意なこと(団体は取り組む社会課題)と活動地域の両方が合うものの件数を、朝 8 時に 1 通で知らせる
--   (支え手向け利用規約 第1条10項)。どの相談を知らせ終えたかと、本人が受け取るかを持つ。
--   - notification_prefs.match_email_enabled: このメールを受け取るか。「メール」(email_enabled)もオンの人にだけ送る。既定はオン
--   - case_match_notices: 知らせの処理を通った相談。だれに何件送ったかは持たない
--   - claim_match_notices: まだ通っていない受付中の相談に印を付け、付けられた相談だけを返す。
--     1 日(日本時間)に 1 回だけ返すので、同時に 2 回動いても、同じ日にもう一度動いても、2 通にならない
-- 実行場所と順番: v2_41 のあと。**アプリより先に流す**(先にアプリを出すと、「わたし」のお知らせの受け取り方が開かない)。前の版のアプリは、そのまま動く
-- 影響: 列を 1 つ・表を 1 つ・関数を 1 つ足す。**表を作るときに、今ある相談をすべて「知らせ済み」にする**(noticed_at は空)。
--   もう一度流しても、表があれば印は足さない(流し直しで、新しい相談を知らせ済みにしない)
-- 戻し方: アプリを前の版に戻してから、
--   DROP FUNCTION claim_match_notices(); DROP TABLE case_match_notices; ALTER TABLE notification_prefs DROP COLUMN match_email_enabled;
--   (流し直すと、そのときにある相談はすべて知らせ済みになる)
-- ============================================================================

BEGIN;

-- cases を指す外部キーを付けるあいだ、相談への書き込みを待たせる。5 秒で鍵を取れなければ、何も変えずに止まるので、流し直す
SET LOCAL lock_timeout = '5s';

ALTER TABLE notification_prefs ADD COLUMN IF NOT EXISTS match_email_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN notification_prefs.match_email_enabled IS '合う相談の件数を知らせる朝のメールを受け取るか。email_enabled もオンのときだけ送る';

DO $$
BEGIN
  IF to_regclass('public.case_match_notices') IS NULL THEN
    CREATE TABLE case_match_notices (
      case_id    uuid PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
      -- 知らせの処理が通った時刻。空なのは、この仕組みができる前からあった相談
      noticed_at timestamptz
    );
    INSERT INTO case_match_notices (case_id) SELECT id FROM cases;
  END IF;
END;
$$;
COMMENT ON TABLE case_match_notices IS '合う相談を知らせる処理が通った相談。同じ相談を 2 回知らせないため';
ALTER TABLE case_match_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE case_match_notices FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE case_match_notices TO service_role;

-- 返すもの: 印を付けられた相談の配列。見える範囲と合うかを決めるのに使う列と、申し出た人・団体だけで、題と本文は返さない。
-- 分類がまだの相談(届いたときに AI が使えなかった)には印を付けず、分類し直したあとの朝に渡す
CREATE OR REPLACE FUNCTION claim_match_notices()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  claimed jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('case_match_notices', 0));
  IF EXISTS (SELECT 1 FROM case_match_notices WHERE noticed_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo') THEN
    RETURN '[]'::jsonb;
  END IF;
  WITH fresh AS (
    INSERT INTO case_match_notices (case_id, noticed_at)
    SELECT c.id, now() FROM cases c
    WHERE c.status = 'OPEN' AND c.visibility = 'LISTED' AND c.consultee_withdrawn_at IS NULL
      AND jsonb_typeof(c.intake_qna -> 'indicators') = 'array' AND c.intake_qna -> 'indicators' <> '[]'::jsonb
      AND NOT EXISTS (SELECT 1 FROM case_match_notices n WHERE n.case_id = c.id)
    ON CONFLICT (case_id) DO NOTHING
    RETURNING case_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'status', c.status, 'visibility', c.visibility, 'subject_type', c.subject_type, 'subject_organization_id', c.subject_organization_id,
    'owner_user_id', c.owner_user_id, 'assignee_user_id', c.assignee_user_id, 'is_sensitive', c.is_sensitive, 'is_minor', c.is_minor,
    'consultee_withdrawn_at', c.consultee_withdrawn_at, 'region_code', c.region_code, 'indicators', c.intake_qna -> 'indicators',
    'offers', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', o.supporter_kind, 'user_id', o.supporter_user_id, 'organization_id', o.supporter_organization_id)), '[]'::jsonb)
               FROM offers o WHERE o.case_id = c.id)
  ) ORDER BY c.created_at, c.id), '[]'::jsonb) INTO claimed
  FROM fresh JOIN cases c ON c.id = fresh.case_id;
  RETURN claimed;
END;
$$;
COMMENT ON FUNCTION claim_match_notices() IS '合う相談を知らせる処理が、まだ通っていない受付中の相談を 1 日 1 回だけ取り出す';
REVOKE ALL ON FUNCTION claim_match_notices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_match_notices() TO service_role;

COMMIT;
