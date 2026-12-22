-- ============================================================================
-- v2_26_coordinator.sql(#212、2026-12-22)
-- 目的: コーディネーター専用の画面のための表を置く。
--   - coordinator_plans: 契約の種類ごとの料金と期間。金額はこのファイルに書かず、運営が DB に入れる(リポは公開のため)
--   - coordinator_contracts: 契約(お試し / 本契約)。運営が確認すると ACTIVE になり、期間のあいだだけ使える
--   - coordinator_invoices: 請求と入金の記録
--   - coordinator_teams / coordinator_team_members: 担当。name が空の行が団体全体の担当、名前のある行がチーム
--   - coordinator_nudges: 支援団体への声かけ。1 つの相談につき、同じ団体には 1 回だけ
--   - coordinator_recruits: 登録していない団体への連絡を運営に頼んだ記録
--   - coordinator_invites / coordinator_invite_uses: 支援団体の招待リンクと、そのリンクから申し込んだ団体
--   - organization_memberships.coordinator_mail_enabled: 朝のメールを受け取るか(本人ごと、既定はオン)
--   - 団体の用途に COORDINATOR を足す(契約だけの団体。支援団体の審査に並べず、公開の一覧にも出さない)
-- 使えるかどうかの決まりは src/lib/domain/coordinator.ts(審査で承認済み、または有効な契約がある)。DB は形だけを見る。
-- v2_01 の coordinator_scopes(運営が付ける都道府県)は coordinator_teams に写す。前の画面が読んでいるので、ここでは消さない
--   (画面を出したあとに、別の SQL で消す)。
-- 見える範囲: どの表も RLS を有効にして規則を置かず、サーバー(service_role)だけが読み書きする。
-- 実行場所: v2_25 のあと。Staging で確かめてから本番(本番は v2 の画面に切り替えるときに続けて流す)。
--   表と列を足すだけで、行は消さない。何度流しても同じ結果になる。
-- 戻し方:
--   DROP TABLE IF EXISTS coordinator_invite_uses, coordinator_invites, coordinator_recruits, coordinator_nudges,
--     coordinator_team_members, coordinator_teams, coordinator_invoices, coordinator_contracts, coordinator_plans;
--   ALTER TABLE organization_memberships DROP COLUMN IF EXISTS coordinator_mail_enabled;
--   (用途が COORDINATOR の団体を ARCHIVED にしてから)organizations_vetting_matches_purpose を v2_15 の形に戻す
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS coordinator_plans (
    plan              text PRIMARY KEY CHECK (plan IN ('TRIAL', 'ANNUAL')),
    -- 税別の料金(円)。空なら、申し込みの画面は金額を出さず「運営からご案内します」と出す
    fee_yen           integer CHECK (fee_yen IS NULL OR fee_yen >= 0),
    -- 契約の期間(月)。運営の画面で終了日の初期値に使う
    months            smallint NOT NULL CHECK (months BETWEEN 1 AND 36),
    updated_at        timestamptz NOT NULL DEFAULT now()
);
INSERT INTO coordinator_plans (plan, fee_yen, months) VALUES ('TRIAL', NULL, 6), ('ANNUAL', NULL, 12)
ON CONFLICT (plan) DO NOTHING;

CREATE TABLE IF NOT EXISTS coordinator_contracts (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    plan                 text NOT NULL REFERENCES coordinator_plans(plan),
    -- REQUESTED = 申し込み / ACTIVE = 運営が確認した(使えるのは期間のあいだだけ) / ENDED = 途中で終えた / DECLINED = 見送り
    status               text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'ACTIVE', 'ENDED', 'DECLINED')),
    starts_on            date,
    ends_on              date,
    contact_department   text NOT NULL CHECK (char_length(contact_department) BETWEEN 1 AND 100),
    contact_name         text NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 100),
    contact_email        text NOT NULL CHECK (char_length(contact_email) BETWEEN 3 AND 254),
    requested_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    confirmed_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    confirmed_at         timestamptz,
    closed_at            timestamptz,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT coordinator_contracts_period CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on),
    CONSTRAINT coordinator_contracts_active_period CHECK (status NOT IN ('ACTIVE', 'ENDED') OR (starts_on IS NOT NULL AND ends_on IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_coordinator_contracts_org ON coordinator_contracts (organization_id, status);
-- 確認を待つ申し込みは、団体ごとに 1 つ
CREATE UNIQUE INDEX IF NOT EXISTS idx_coordinator_contracts_requested ON coordinator_contracts (organization_id) WHERE status = 'REQUESTED';
-- 同じ日に始まる契約を 2 つ作らない(更新の二度押し)。期間の重なりは API が断る
CREATE UNIQUE INDEX IF NOT EXISTS idx_coordinator_contracts_active_start ON coordinator_contracts (organization_id, starts_on) WHERE status = 'ACTIVE';
DROP TRIGGER IF EXISTS set_coordinator_contracts_updated_at ON coordinator_contracts;
CREATE TRIGGER set_coordinator_contracts_updated_at BEFORE UPDATE ON coordinator_contracts
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS coordinator_invoices (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id        uuid NOT NULL REFERENCES coordinator_contracts(id) ON DELETE CASCADE,
    -- 税込の請求額(円)
    amount_yen         integer NOT NULL CHECK (amount_yen > 0),
    billed_on          date NOT NULL,
    due_on             date NOT NULL,
    paid_on            date,
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT coordinator_invoices_due CHECK (due_on >= billed_on)
);
CREATE INDEX IF NOT EXISTS idx_coordinator_invoices_contract ON coordinator_invoices (contract_id, billed_on DESC);

CREATE TABLE IF NOT EXISTS coordinator_teams (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    -- 空 = 団体全体の担当(チームに入っていないメンバーが使う)
    name              text CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 40),
    -- 地域を限らない
    nationwide        boolean NOT NULL DEFAULT false,
    region_codes      text[] NOT NULL DEFAULT '{}',
    -- 市区町村の担当(市区町村だけ)。全国地方公共団体コード 6 桁
    municipality_code text REFERENCES municipalities(code),
    -- "PERSON:4" の形(organizations.issue_areas と同じ)
    issue_areas       text[] NOT NULL DEFAULT '{}',
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT coordinator_teams_one_place CHECK (
      NOT nationwide OR (cardinality(region_codes) = 0 AND municipality_code IS NULL)
    ),
    CONSTRAINT coordinator_teams_issue_areas_format CHECK (
      cardinality(issue_areas) = 0
      OR array_to_string(issue_areas, ',') ~ '^(PERSON|COMPANY|COMMUNITY):[0-9]{1,2}(,(PERSON|COMPANY|COMMUNITY):[0-9]{1,2})*$'
    )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coordinator_teams_name ON coordinator_teams (organization_id, COALESCE(name, ''));
DROP TRIGGER IF EXISTS set_coordinator_teams_updated_at ON coordinator_teams;
CREATE TRIGGER set_coordinator_teams_updated_at BEFORE UPDATE ON coordinator_teams
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE IF NOT EXISTS coordinator_team_members (
    team_id    uuid NOT NULL REFERENCES coordinator_teams(id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_coordinator_team_members_user ON coordinator_team_members (user_id);

CREATE TABLE IF NOT EXISTS coordinator_nudges (
    id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id                     uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    coordinator_organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    target_organization_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    message                     text CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 300),
    created_by_user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at                  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT coordinator_nudges_not_self CHECK (coordinator_organization_id <> target_organization_id),
    UNIQUE (case_id, target_organization_id)
);
CREATE INDEX IF NOT EXISTS idx_coordinator_nudges_from ON coordinator_nudges (coordinator_organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coordinator_nudges_target ON coordinator_nudges (target_organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS coordinator_recruits (
    id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id                     uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    directory_entry_id          uuid NOT NULL REFERENCES directory_entries(id) ON DELETE CASCADE,
    coordinator_organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    status                      text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'CONTACTED')),
    requested_by_user_id        uuid REFERENCES users(id) ON DELETE SET NULL,
    handled_by_user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
    handled_at                  timestamptz,
    created_at                  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (case_id, directory_entry_id)
);

CREATE TABLE IF NOT EXISTS coordinator_invites (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id    uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    token              text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{22,64}$'),
    expires_at         timestamptz NOT NULL,
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_coordinator_invites_org ON coordinator_invites (organization_id, created_at DESC);

-- 1 つの団体の申し込みは、1 つの招待だけに結ぶ
CREATE TABLE IF NOT EXISTS coordinator_invite_uses (
    organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
    invite_id       uuid NOT NULL REFERENCES coordinator_invites(id) ON DELETE CASCADE,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_coordinator_invite_uses_invite ON coordinator_invite_uses (invite_id);

ALTER TABLE organization_memberships ADD COLUMN IF NOT EXISTS coordinator_mail_enabled boolean NOT NULL DEFAULT true;

-- 契約だけの団体(COORDINATOR)は、相談のための団体と同じく支援団体の審査に並べない。運営は止められる
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_vetting_matches_purpose;
ALTER TABLE organizations ADD CONSTRAINT organizations_vetting_matches_purpose CHECK (
  CASE WHEN application->>'purpose' IN ('CONSULT', 'COORDINATOR')
    THEN vetting_status IN ('NOT_APPLIED', 'SUSPENDED')
    ELSE vetting_status <> 'NOT_APPLIED'
  END
);

-- 運営が付けていた担当の都道府県を、団体全体の担当に写す(契約がなければ画面は開かない)
INSERT INTO coordinator_teams (organization_id, region_codes)
SELECT organization_id, array_agg(DISTINCT region_code ORDER BY region_code)
FROM coordinator_scopes
WHERE region_code IS NOT NULL
GROUP BY organization_id
ON CONFLICT DO NOTHING;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coordinator_plans', 'coordinator_contracts', 'coordinator_invoices', 'coordinator_teams', 'coordinator_team_members',
                           'coordinator_nudges', 'coordinator_recruits', 'coordinator_invites', 'coordinator_invite_uses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE %I TO service_role', t);
  END LOOP;
END $$;

COMMIT;
