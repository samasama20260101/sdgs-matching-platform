-- ============================================================================
-- v2_51_contract_end.sql(コーディネーターの契約の終わりと申し込み、2026-12-29)
-- 目的:
--   - coordinator_contracts.end_reason: 契約を終えた理由。EXPIRED = 満了 / CONVENIENCE = 都合 / VIOLATION = 違反。
--     違反で解除した団体だけは、支援中の相談も、代理で登録した相談も、続けて開けない(支え手向け利用規約 第7条6項・約款の案 第13条)
--   - end_coordinator_contract: 契約を終える。違反のときは、利用の停止(vetting_status = SUSPENDED)と、まだ始まっていない契約の終了も、同じトランザクションで行う
--   - offer_is_active: 違反で解除した団体を、主担当を引き継ぐ支え手に数えない(src/lib/domain/coordinator.ts の supportStanding と同じ決まり)
--   - terms_version・terms_url・terms_agreed_at: 申し込みのときに同意した約款。だれが同意したかは requested_by_user_id。運営が画面で更新した契約では空
--   - end_notice_sent_at: 契約の終わりが近いことを、窓口のメールに送った時刻(1 つの契約に 1 通)
--   - お試しは、1 つの団体に 1 回(見送った申し込みは数えない)、6 か月まで。DB の期間の決まりは 1 日ゆるく、正しい上限は coordinator.ts の trialBlocker
-- 前からある物で変えるのは、offer_is_active の中身と、coordinator_contracts に足す列・索引・制約だけ。行は書き換えない
-- 実行場所と順番: v2_50 のあと。**アプリより先に流す**(先にアプリを出すと、契約を読めず、ログインした団体のメンバーの画面が開かない)。前の版のアプリはそのまま動く。
--   何度流しても同じ結果。5 秒で鍵を取れなければ、何も変えずに止まるので、流し直す。**v2_41 を流し直したら、続けてこれも流す**(offer_is_active が前の形に戻るため)
--   お試しの 2 つの決まりは、いまの行に合わないものがあれば、付けずに WARNING を出して先に進む(申し込みと契約の操作を止めないため。合わない行を直して流し直すと付く)。先に見る SQL:
--     SELECT organization_id, count(*) FROM coordinator_contracts WHERE plan = 'TRIAL' AND status <> 'DECLINED' GROUP BY 1 HAVING count(*) > 1;
--     SELECT id, starts_on, ends_on FROM coordinator_contracts WHERE plan = 'TRIAL' AND ends_on > (starts_on + interval '6 months')::date;
-- 戻し方(先にアプリを前の版に戻す。違反で解除した記録は消えるので、その団体が停止になっていることを先に確かめる):
--   戻す SQL はここから
--     CREATE OR REPLACE FUNCTION offer_is_active(o offers)
--     RETURNS boolean
--     LANGUAGE sql
--     STABLE
--     SET search_path = public, pg_temp
--     AS $$
--       SELECT CASE WHEN o.supporter_kind = 'INDIVIDUAL' THEN
--         EXISTS (SELECT 1 FROM supporter_profiles p JOIN users u ON u.id = p.user_id
--           WHERE p.user_id = o.supporter_user_id AND p.status = 'ACTIVE' AND person_may_support(u))
--         AND EXISTS (SELECT 1 FROM cases c WHERE c.id = o.case_id AND c.subject_type NOT IN ('PERSON', 'NATION') AND c.is_sensitive IS NOT TRUE AND c.is_minor IS NOT TRUE)
--       ELSE
--         EXISTS (SELECT 1 FROM organizations g WHERE g.id = o.supporter_organization_id AND g.status <> 'ARCHIVED' AND g.vetting_status <> 'SUSPENDED'
--           AND (g.vetting_status = 'APPROVED' OR EXISTS (SELECT 1 FROM coordinator_contracts k
--             WHERE k.organization_id = g.id AND k.status IN ('ACTIVE', 'ENDED') AND k.ends_on IS NOT NULL AND k.starts_on <= (now() AT TIME ZONE 'Asia/Tokyo')::date)))
--         AND EXISTS (SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
--           WHERE m.organization_id = o.supporter_organization_id AND m.status = 'ACTIVE' AND person_may_support(u))
--       END
--     $$;
--     DROP FUNCTION end_coordinator_contract(uuid, text);
--     DROP INDEX IF EXISTS idx_coordinator_contracts_one_trial;
--     ALTER TABLE coordinator_contracts DROP CONSTRAINT IF EXISTS coordinator_contracts_trial_length, DROP COLUMN end_reason, DROP COLUMN terms_version, DROP COLUMN terms_url, DROP COLUMN terms_agreed_at, DROP COLUMN end_notice_sent_at;
--   戻す SQL はここまで
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE coordinator_contracts
  ADD COLUMN IF NOT EXISTS end_reason text,
  ADD COLUMN IF NOT EXISTS terms_version text,
  ADD COLUMN IF NOT EXISTS terms_url text,
  ADD COLUMN IF NOT EXISTS terms_agreed_at timestamptz,
  ADD COLUMN IF NOT EXISTS end_notice_sent_at timestamptz;
ALTER TABLE coordinator_contracts DROP CONSTRAINT IF EXISTS coordinator_contracts_end_reason;
ALTER TABLE coordinator_contracts ADD CONSTRAINT coordinator_contracts_end_reason
  CHECK (end_reason IS NULL OR (status = 'ENDED' AND end_reason IN ('EXPIRED', 'CONVENIENCE', 'VIOLATION')));
COMMENT ON COLUMN coordinator_contracts.end_reason IS '運営が契約を終えた理由。EXPIRED = 満了 / CONVENIENCE = 都合 / VIOLATION = 違反(続けて開けない)。v2_51 より前に終えた契約と、期間が過ぎただけの契約は空';
COMMENT ON COLUMN coordinator_contracts.terms_version IS '申し込みのときに同意した約款の版。運営が画面で更新した契約では空';
COMMENT ON COLUMN coordinator_contracts.end_notice_sent_at IS '契約の終わりが近いことを、窓口のメールに送った時刻。終了日を変えたら空に戻す';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM coordinator_contracts WHERE plan = 'TRIAL' AND status <> 'DECLINED' GROUP BY organization_id HAVING count(*) > 1) THEN
    RAISE WARNING 'お試しが 2 件ある団体があるので、idx_coordinator_contracts_one_trial を付けていない。直してから流し直す';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coordinator_contracts_one_trial ON coordinator_contracts (organization_id) WHERE plan = 'TRIAL' AND status <> 'DECLINED';
  END IF;
  IF EXISTS (SELECT 1 FROM coordinator_contracts WHERE plan = 'TRIAL' AND ends_on > (starts_on + interval '6 months')::date) THEN
    RAISE WARNING '6 か月を超えるお試しがあるので、coordinator_contracts_trial_length を付けていない。直してから流し直す';
  ELSIF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'coordinator_contracts'::regclass AND conname = 'coordinator_contracts_trial_length') THEN
    ALTER TABLE coordinator_contracts ADD CONSTRAINT coordinator_contracts_trial_length
      CHECK (plan <> 'TRIAL' OR starts_on IS NULL OR ends_on IS NULL OR ends_on <= (starts_on + interval '6 months')::date);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION offer_is_active(o offers)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN o.supporter_kind = 'INDIVIDUAL' THEN
    EXISTS (SELECT 1 FROM supporter_profiles p JOIN users u ON u.id = p.user_id
      WHERE p.user_id = o.supporter_user_id AND p.status = 'ACTIVE' AND person_may_support(u))
    AND EXISTS (SELECT 1 FROM cases c WHERE c.id = o.case_id AND c.subject_type NOT IN ('PERSON', 'NATION') AND c.is_sensitive IS NOT TRUE AND c.is_minor IS NOT TRUE)
  ELSE
    EXISTS (SELECT 1 FROM organizations g WHERE g.id = o.supporter_organization_id AND g.status <> 'ARCHIVED' AND g.vetting_status <> 'SUSPENDED'
      AND (g.vetting_status = 'APPROVED'
        OR EXISTS (SELECT 1 FROM coordinator_contracts k WHERE k.organization_id = g.id AND k.status = 'ACTIVE' AND (now() AT TIME ZONE 'Asia/Tokyo')::date BETWEEN k.starts_on AND k.ends_on)
        -- 終わった契約だけの団体: いちばん新しい契約が、違反による解除でなければ続けられる
        OR coalesce((SELECT k.end_reason IS DISTINCT FROM 'VIOLATION' FROM coordinator_contracts k
          WHERE k.organization_id = g.id AND k.status IN ('ACTIVE', 'ENDED') AND k.ends_on IS NOT NULL
            AND (k.starts_on <= (now() AT TIME ZONE 'Asia/Tokyo')::date OR k.end_reason = 'VIOLATION')
          ORDER BY k.starts_on DESC, (k.end_reason IS NOT DISTINCT FROM 'VIOLATION') DESC LIMIT 1), false)))
    AND EXISTS (SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = o.supporter_organization_id AND m.status = 'ACTIVE' AND person_may_support(u))
  END
$$;
REVOKE ALL ON FUNCTION offer_is_active(offers) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION offer_is_active(offers) TO service_role;

-- 契約を終える。終えられる契約(ACTIVE)でなければ false。終了日は今日にする(始まる前なら開始日、過ぎていればそのまま)。
-- 違反のときは、団体を止め、まだ終わっていないほかの契約も終える(残すと、停止を解いたあとの開始日に、また使えるようになるため)
CREATE OR REPLACE FUNCTION end_coordinator_contract(p_contract_id uuid, p_reason text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  org uuid;
  today date := (now() AT TIME ZONE 'Asia/Tokyo')::date;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('EXPIRED', 'CONVENIENCE', 'VIOLATION') THEN
    RAISE EXCEPTION 'unknown end reason';
  END IF;
  SELECT organization_id INTO org FROM coordinator_contracts WHERE id = p_contract_id AND status = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF p_reason = 'VIOLATION' THEN
    UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = org AND vetting_status <> 'SUSPENDED';
  END IF;
  UPDATE coordinator_contracts
  SET status = 'ENDED', end_reason = p_reason, closed_at = now(), ends_on = CASE WHEN starts_on > today THEN starts_on ELSE least(ends_on, today) END
  WHERE organization_id = org AND status = 'ACTIVE' AND (id = p_contract_id OR (p_reason = 'VIOLATION' AND ends_on >= today));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION end_coordinator_contract(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION end_coordinator_contract(uuid, text) TO service_role;

COMMIT;
