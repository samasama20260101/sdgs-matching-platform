-- ============================================================================
-- v2_45_recruitments.sql(手伝いの募集と応募、#242 の PR 1、2026-12-29)
-- 目的: 支援団体が手伝いの募集を出し、個人の支え手が応募して、団体が参加を決める(支え手向け利用規約 第5条・第5条の2)。
--   - recruitments: 募集。出せるのは公開の一覧に載る団体(is_listed_supporter、v2_44)だけ
--   - recruitment_applications: 応募と、応募した時点で団体に渡した写し(shared_*。本名と、本人が選んだ項目だけ)。状態を変えるのは下の関数だけ
--   - recruitment_messages: 参加が決まった人と団体のやりとり。相談の messages とは別の表にする(通信の秘密。読むファイルを数個に固定する)。
--     使うのは次の移行(v2_46)から。退会の trigger が参照するので、表だけ先に作る
--   - 状態を変える関数は、どれも募集の行を FOR UPDATE で押さえてから応募の行を見る。同じ募集への操作は 1 つずつ進む。
--     鍵を取る順は users → supporter_profiles → organizations → recruitments → recruitment_applications。
--     退会で団体が閉じるときなど順がそろわない場合が残るので、アプリは retryDeadlock を通す
--   - 退会・利用停止・年齢の変更・支え手の登録の取りやめ・団体の停止は、下の 3 つの trigger が受ける。withdraw_person(v2_29)と stop_supporting(v2_36)は変えない
--   - 支えられる人かは v2_41 の person_may_support、公開の一覧に載る団体かは v2_44 の is_listed_supporter を、そのまま使う。前からある関数・表の定義と権限は変えない
--     (scripts/tests/migrationsKeepExisting.test.ts が、流す前と後を比べる)
-- 実行場所と順番: v2_44 のあと。**アプリより先に流す**(先にアプリを出すと、募集の画面と、退会・停止のあとの知らせが失敗する)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 表を 3 つと関数・trigger を足す。今ある行は変えない。募集は 0 件から始まる。users・supporter_profiles・organizations に
--   短く強い鍵を取る。5 秒で取れなければ、何も変えずに止まるので、流し直す
-- 戻し方:
--   **退会・利用停止・年齢の変更・団体の停止が失敗するようになったら、まず下の 3 行だけを流す。元の動きに戻る(募集の画面と表は残る)。**
--     DROP TRIGGER IF EXISTS end_applications_of_person ON users;
--     DROP TRIGGER IF EXISTS end_applications_of_supporter ON supporter_profiles;
--     DROP TRIGGER IF EXISTS cancel_recruitments_of_organization ON organizations;
--   外しているあいだは、退会した人の写しが残り、止めた団体の募集も中止にならない。原因を直したら、この移行を流し直して trigger を戻し、
--   外していたあいだに退会した人・止めた団体の分を片付ける(docs/operations.md §5.9)
--   機能を閉じるだけなら、アプリの RECRUITMENTS_OPEN を外す(DB は変えなくてよい)。
--   すべて消すとき(募集・応募・やりとりが消える): v2_46 を流してあれば、先に v2_46 の戻し方を流す。上の 3 行のあと、次を流す。前からある関数は消さない(person_may_support を消すと、退会も停止も、支え手を選ぶこともできなくなる)
--     DROP TABLE recruitment_messages, recruitment_applications, recruitments;
--     DROP FUNCTION end_applications_of_person(), end_applications_of_supporter(), cancel_recruitments_of_organization(), cancel_open_applications(uuid, boolean),
--       refuse_unlisted_recruitment(), refuse_closed_recruitment_message(), apply_to_recruitment(uuid, uuid, boolean, boolean, boolean, text), leave_recruitment(uuid, uuid, text),
--       decide_application(uuid, uuid, uuid, text), change_recruitment(uuid, uuid, jsonb), cancel_recruitments(uuid[], text), take_recruitment_notices(integer),
--       recruitment_counts(uuid[]), find_open_recruitments(text, integer, integer), taken_places(uuid);
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 募集。「締め切り」「満員」「終わり」は保存せず、日付と人数から決める(src/lib/domain/recruitment.ts の recruitmentPhase)。
-- 値の範囲は同じファイルの検証と同じ
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recruitments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES organizations(id),
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  title              text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60 AND title = btrim(title)),
  body               text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  date_kind          text NOT NULL CHECK (date_kind IN ('DAY', 'UNTIL')),
  held_on            date NOT NULL,
  starts_at          time,
  ends_at            time,
  capacity           smallint NOT NULL CHECK (capacity BETWEEN 1 AND 100),
  apply_by           date NOT NULL,
  region_code        text CHECK (region_code ~ '^JP-[0-9]{2}$'),
  place              text CHECK (char_length(place) BETWEEN 1 AND 200),
  remote_ok          boolean NOT NULL DEFAULT false,
  payment            text CHECK (char_length(payment) BETWEEN 1 AND 200),
  insurance          text NOT NULL CHECK (insurance IN ('COVERED', 'NONE')),
  status             text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'CANCELLED')),
  cancelled_by       text CHECK (cancelled_by IN ('ORGANIZATION', 'ADMIN', 'SYSTEM')),
  submission_key     text,
  erased_at          timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recruitments_time CHECK (CASE date_kind WHEN 'DAY' THEN starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at > starts_at ELSE starts_at IS NULL AND ends_at IS NULL END),
  CONSTRAINT recruitments_apply_by CHECK (apply_by <= held_on),
  CONSTRAINT recruitments_place CHECK (remote_ok OR (region_code IS NOT NULL AND place IS NOT NULL)),
  CONSTRAINT recruitments_cancelled_by CHECK ((status = 'CANCELLED') = (cancelled_by IS NOT NULL))
);
COMMENT ON TABLE recruitments IS '支援団体が出す手伝いの募集(#242)。公開のページには出さない';
COMMENT ON COLUMN recruitments.date_kind IS 'DAY = held_on の日の手伝い / UNTIL = held_on までに行う手伝い(離れた場所からの作業など)';
COMMENT ON COLUMN recruitments.apply_by IS '応募の締め切り。この日の終わり(日本時間)まで応募できる';
COMMENT ON COLUMN recruitments.payment IS '交通費や謝礼の内容と金額。NULL は支払いなし(支え手向け利用規約 第5条の2 3項)';
COMMENT ON COLUMN recruitments.erased_at IS '手伝いの日から 90 日たち、応募の写しとやりとりを消した時刻(v2_46)';
CREATE INDEX IF NOT EXISTS idx_recruitments_open ON recruitments (held_on, id) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS idx_recruitments_organization ON recruitments (organization_id, held_on DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recruitments_submission_key ON recruitments (submission_key) WHERE submission_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 応募。shared_* は、応募した時点で団体に渡した写し。本人が選ばなかった項目は NULL
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recruitment_applications (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recruitment_id        uuid NOT NULL REFERENCES recruitments(id),
  user_id               uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                text NOT NULL CHECK (status IN ('APPLIED', 'WITHDRAWN', 'CONFIRMED', 'DECLINED', 'CANCELLED', 'ATTENDED', 'ABSENT')),
  cancelled_by          text CHECK (cancelled_by IN ('PERSON', 'ORGANIZATION', 'SYSTEM')),
  shared_name           text,
  shared_skill_areas    text[],
  shared_region_country text,
  shared_region_code    text,
  shared_remote_ok      boolean,
  shared_note           text CHECK (char_length(shared_note) <= 500),
  applied_at            timestamptz NOT NULL DEFAULT now(),
  decided_at            timestamptz,
  decided_by_user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  settled_at            timestamptz,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  notice_due            text CHECK (notice_due IN ('PERSON', 'ORGANIZATION')),
  UNIQUE (recruitment_id, user_id),
  CONSTRAINT recruitment_applications_cancelled_by CHECK ((status = 'CANCELLED') = (cancelled_by IS NOT NULL)),
  -- 取り下げたら、写しをその場で消す
  CONSTRAINT recruitment_applications_withdrawn CHECK (
    status <> 'WITHDRAWN'
    OR (shared_name IS NULL AND shared_skill_areas IS NULL AND shared_region_country IS NULL AND shared_region_code IS NULL AND shared_remote_ok IS NULL AND shared_note IS NULL)
  )
);
COMMENT ON TABLE recruitment_applications IS '手伝いの募集への応募と、団体に渡した写し(#242)。写しを読めるのは、本人と、応募先の団体の今のメンバーだけ。運営も読まない(プライバシーポリシー 第10条・第11条1項)';
COMMENT ON COLUMN recruitment_applications.decided_at IS '参加を決めた・見送った時刻。取り消しになった応募のうち、ここが入っている物だけを、名前つきで団体に見せる';
COMMENT ON COLUMN recruitment_applications.notice_due IS 'まとめて取り消しになったとき(退会・停止・中止)に、まだ知らせていない相手。take_recruitment_notices が取り出す';
CREATE INDEX IF NOT EXISTS idx_recruitment_applications_user ON recruitment_applications (user_id, applied_at DESC);
CREATE INDEX IF NOT EXISTS idx_recruitment_applications_notice ON recruitment_applications (id) WHERE notice_due IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 参加が決まった人と団体のやりとり
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recruitment_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES recruitment_applications(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side           text NOT NULL CHECK (side IN ('PERSON', 'ORGANIZATION')),
  content        text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
  submission_key text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE recruitment_messages IS '手伝いの参加が決まった人と団体のやりとり(#242)。通信の秘密なので、運営・集計・AI は読まない';
CREATE INDEX IF NOT EXISTS idx_recruitment_messages_application ON recruitment_messages (application_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recruitment_messages_submission_key ON recruitment_messages (submission_key) WHERE submission_key IS NOT NULL;

ALTER TABLE recruitments ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruitment_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE recruitment_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recruitments, recruitment_applications, recruitment_messages FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON recruitments TO service_role;
GRANT SELECT ON recruitment_applications TO service_role;
GRANT SELECT, INSERT ON recruitment_messages TO service_role;

-- ---------------------------------------------------------------------------
-- 決まり
-- ---------------------------------------------------------------------------
-- 参加が決まった人数(来た・来なかった人も含む)
CREATE OR REPLACE FUNCTION taken_places(p_recruitment_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT count(*)::integer FROM recruitment_applications WHERE recruitment_id = p_recruitment_id AND status IN ('CONFIRMED', 'ATTENDED', 'ABSENT')
$$;

-- 募集を出せるのは、公開の一覧に載る団体だけ。団体の行の鍵(FOR SHARE)で、団体の停止と順番を付ける。
-- 先に止まっていれば断り、あとから止まれば下の trigger が中止にする
CREATE OR REPLACE FUNCTION refuse_unlisted_recruitment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  org organizations%ROWTYPE;
BEGIN
  SELECT * INTO org FROM organizations WHERE id = NEW.organization_id FOR SHARE;
  IF is_listed_supporter(org) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_LISTED';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS refuse_unlisted_recruitment ON recruitments;
CREATE TRIGGER refuse_unlisted_recruitment BEFORE INSERT ON recruitments
  FOR EACH ROW EXECUTE FUNCTION refuse_unlisted_recruitment();

-- やりとりを足せるのは、参加が決まった応募だけ。本人が退会したあとは、団体も足せない。応募の行の鍵で、退会・取り消しと順番を付ける
CREATE OR REPLACE FUNCTION refuse_closed_recruitment_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target recruitment_applications%ROWTYPE;
BEGIN
  SELECT * INTO target FROM recruitment_applications WHERE id = NEW.application_id FOR SHARE;
  IF target.status IS NULL OR target.status NOT IN ('CONFIRMED', 'ATTENDED')
     OR EXISTS (SELECT 1 FROM recruitments WHERE id = target.recruitment_id AND erased_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM users WHERE id IN (NEW.sender_user_id, target.user_id) AND withdrawn_at IS NOT NULL)
     OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.sender_user_id) THEN
    RAISE EXCEPTION 'CLOSED';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS refuse_closed_recruitment_message ON recruitment_messages;
CREATE TRIGGER refuse_closed_recruitment_message BEFORE INSERT ON recruitment_messages
  FOR EACH ROW EXECUTE FUNCTION refuse_closed_recruitment_message();

-- ---------------------------------------------------------------------------
-- 応募する。写しは DB が支え手の登録から取り、画面から本名を受け取らない。
-- 返すもの: { ok, application_id, status, repeated }(repeated = もう応募してある) /
--   { error: NOT_FOUND | NOT_ALLOWED | PHONE_REQUIRED | NAME_REQUIRED | OWN_ORGANIZATION | DECIDED | CLOSED | FULL }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION apply_to_recruitment(p_recruitment_id uuid, p_user_id uuid, p_share_skills boolean, p_share_region boolean, p_share_remote boolean, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person users%ROWTYPE;
  profile supporter_profiles%ROWTYPE;
  org organizations%ROWTYPE;
  target recruitments%ROWTYPE;
  mine recruitment_applications%ROWTYPE;
BEGIN
  SELECT * INTO person FROM users WHERE id = p_user_id FOR SHARE;
  SELECT * INTO profile FROM supporter_profiles WHERE user_id = p_user_id FOR SHARE;
  IF person_may_support(person) IS NOT TRUE OR profile.status IS DISTINCT FROM 'ACTIVE' THEN
    RETURN jsonb_build_object('error', 'NOT_ALLOWED');
  END IF;
  SELECT * INTO org FROM organizations WHERE id = (SELECT organization_id FROM recruitments WHERE id = p_recruitment_id) FOR SHARE;
  SELECT * INTO target FROM recruitments WHERE id = p_recruitment_id FOR UPDATE;
  IF target.id IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;

  SELECT * INTO mine FROM recruitment_applications WHERE recruitment_id = p_recruitment_id AND user_id = p_user_id FOR UPDATE;
  IF mine.status IN ('APPLIED', 'CONFIRMED') THEN
    RETURN jsonb_build_object('ok', true, 'application_id', mine.id, 'status', mine.status, 'repeated', true);
  END IF;
  IF mine.status IS NOT NULL AND mine.status <> 'WITHDRAWN' THEN
    RETURN jsonb_build_object('error', 'DECIDED');
  END IF;
  IF target.status <> 'OPEN' OR is_listed_supporter(org) IS NOT TRUE OR target.apply_by < (now() AT TIME ZONE 'Asia/Tokyo')::date THEN
    RETURN jsonb_build_object('error', 'CLOSED');
  END IF;
  -- 自分の団体の募集に応募できると、自分たちで手伝いの記録を作れてしまう
  IF EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = org.id AND user_id = p_user_id AND status IN ('ACTIVE', 'SUSPENDED')) THEN
    RETURN jsonb_build_object('error', 'OWN_ORGANIZATION');
  END IF;
  IF taken_places(target.id) >= target.capacity THEN
    RETURN jsonb_build_object('error', 'FULL');
  END IF;
  IF profile.phone_verified_at IS NULL THEN
    RETURN jsonb_build_object('error', 'PHONE_REQUIRED');
  END IF;
  IF coalesce(btrim(profile.real_name), '') = '' THEN
    RETURN jsonb_build_object('error', 'NAME_REQUIRED');
  END IF;

  INSERT INTO recruitment_applications AS a (recruitment_id, user_id, status, shared_name, shared_skill_areas, shared_region_country, shared_region_code, shared_remote_ok, shared_note)
  VALUES (target.id, p_user_id, 'APPLIED', profile.real_name,
    CASE WHEN p_share_skills THEN profile.skill_areas END,
    CASE WHEN p_share_region THEN profile.region_country END,
    CASE WHEN p_share_region THEN profile.region_code END,
    CASE WHEN p_share_remote THEN profile.remote_ok END,
    nullif(btrim(p_note), ''))
  ON CONFLICT (recruitment_id, user_id) DO UPDATE
    SET status = 'APPLIED', shared_name = EXCLUDED.shared_name, shared_skill_areas = EXCLUDED.shared_skill_areas,
        shared_region_country = EXCLUDED.shared_region_country, shared_region_code = EXCLUDED.shared_region_code,
        shared_remote_ok = EXCLUDED.shared_remote_ok, shared_note = EXCLUDED.shared_note,
        applied_at = now(), updated_at = now(), decided_at = NULL, decided_by_user_id = NULL, notice_due = NULL
  RETURNING a.* INTO mine;
  RETURN jsonb_build_object('ok', true, 'application_id', mine.id, 'status', mine.status, 'repeated', false);
END;
$$;

-- ---------------------------------------------------------------------------
-- 本人が、返事の前に取り下げる(APPLIED)・決まったあとに参加できなくなったと伝える(CONFIRMED。手伝いの日の当日まで)。
-- p_expected は、画面が見ていた状態。そのあいだに返事が出ていたら変えない。
-- 返すもの: { ok, status } / { error: NOT_FOUND | FINISHED } / { error: CHANGED, status }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION leave_recruitment(p_application_id uuid, p_user_id uuid, p_expected text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target recruitments%ROWTYPE;
  mine recruitment_applications%ROWTYPE;
BEGIN
  SELECT * INTO target FROM recruitments WHERE id = (SELECT recruitment_id FROM recruitment_applications WHERE id = p_application_id AND user_id = p_user_id) FOR UPDATE;
  SELECT * INTO mine FROM recruitment_applications WHERE id = p_application_id AND user_id = p_user_id FOR UPDATE;
  IF target.id IS NULL OR mine.id IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF mine.status IS DISTINCT FROM p_expected OR mine.status NOT IN ('APPLIED', 'CONFIRMED') THEN
    RETURN jsonb_build_object('error', 'CHANGED', 'status', mine.status);
  END IF;
  IF mine.status = 'APPLIED' THEN
    UPDATE recruitment_applications
    SET status = 'WITHDRAWN', shared_name = NULL, shared_skill_areas = NULL, shared_region_country = NULL, shared_region_code = NULL, shared_remote_ok = NULL, shared_note = NULL, updated_at = now()
    WHERE id = mine.id;
    RETURN jsonb_build_object('ok', true, 'status', 'WITHDRAWN');
  END IF;
  IF target.held_on < (now() AT TIME ZONE 'Asia/Tokyo')::date THEN
    RETURN jsonb_build_object('error', 'FINISHED');
  END IF;
  UPDATE recruitment_applications SET status = 'CANCELLED', cancelled_by = 'PERSON', updated_at = now() WHERE id = mine.id;
  RETURN jsonb_build_object('ok', true, 'status', 'CANCELLED');
END;
$$;

-- ---------------------------------------------------------------------------
-- 団体が、参加を決める(CONFIRM)・見送る(DECLINE)・決めた参加を取り消す(CANCEL)。その団体の今のメンバーかは API が確かめてから呼ぶ。
-- 返すもの: { ok, status } / { error: NOT_FOUND | NOT_LISTED | FINISHED | FULL | OWN_ORGANIZATION } / { error: CHANGED, status }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION decide_application(p_application_id uuid, p_organization_id uuid, p_actor_user_id uuid, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  org organizations%ROWTYPE;
  target recruitments%ROWTYPE;
  app recruitment_applications%ROWTYPE;
  next_status text;
BEGIN
  SELECT * INTO org FROM organizations WHERE id = p_organization_id FOR SHARE;
  SELECT * INTO target FROM recruitments
  WHERE id = (SELECT recruitment_id FROM recruitment_applications WHERE id = p_application_id) AND organization_id = p_organization_id FOR UPDATE;
  SELECT * INTO app FROM recruitment_applications WHERE id = p_application_id AND recruitment_id = target.id FOR UPDATE;
  IF target.id IS NULL OR app.id IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF is_listed_supporter(org) IS NOT TRUE THEN
    RETURN jsonb_build_object('error', 'NOT_LISTED');
  END IF;
  IF target.status = 'CANCELLED' OR target.held_on < (now() AT TIME ZONE 'Asia/Tokyo')::date THEN
    RETURN jsonb_build_object('error', 'FINISHED');
  END IF;
  next_status := CASE
    WHEN app.status = 'APPLIED' AND p_action = 'CONFIRM' THEN 'CONFIRMED'
    WHEN app.status = 'APPLIED' AND p_action = 'DECLINE' THEN 'DECLINED'
    WHEN app.status = 'CONFIRMED' AND p_action = 'CANCEL' THEN 'CANCELLED'
  END;
  IF next_status IS NULL THEN
    RETURN jsonb_build_object('error', 'CHANGED', 'status', app.status);
  END IF;
  IF next_status = 'CONFIRMED' THEN
    -- 応募したあとに、その団体のメンバーになった人
    IF EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = org.id AND user_id = app.user_id AND status IN ('ACTIVE', 'SUSPENDED')) THEN
      RETURN jsonb_build_object('error', 'OWN_ORGANIZATION');
    END IF;
    IF taken_places(target.id) >= target.capacity THEN
      RETURN jsonb_build_object('error', 'FULL');
    END IF;
  END IF;
  UPDATE recruitment_applications
  SET status = next_status,
      cancelled_by = CASE WHEN next_status = 'CANCELLED' THEN 'ORGANIZATION' END,
      decided_at = CASE WHEN next_status = 'CANCELLED' THEN decided_at ELSE now() END,
      decided_by_user_id = p_actor_user_id, updated_at = now()
  WHERE id = app.id;
  RETURN jsonb_build_object('ok', true, 'status', next_status);
END;
$$;

-- ---------------------------------------------------------------------------
-- 募集を変える。p_change は、締め切る・再開なら { "status": "CLOSED" | "OPEN" }、編集なら変える列だけ(値は API が確かめてから渡す)。
-- 返事を待つ人か参加が決まった人がいる募集は、人数と締め切りだけ変えられる(伝えた条件を、応募のあとに変えない)。
-- 返すもの: { ok } / { error: NOT_FOUND | NOT_LISTED | FINISHED | HAS_APPLICANTS | BELOW_CONFIRMED }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION change_recruitment(p_recruitment_id uuid, p_organization_id uuid, p_change jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  org organizations%ROWTYPE;
  target recruitments%ROWTYPE;
  changed recruitments%ROWTYPE;
  fixed_change jsonb;
BEGIN
  SELECT * INTO org FROM organizations WHERE id = p_organization_id FOR SHARE;
  SELECT * INTO target FROM recruitments WHERE id = p_recruitment_id AND organization_id = p_organization_id FOR UPDATE;
  IF target.id IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF is_listed_supporter(org) IS NOT TRUE THEN
    RETURN jsonb_build_object('error', 'NOT_LISTED');
  END IF;
  IF target.status = 'CANCELLED' OR target.held_on < (now() AT TIME ZONE 'Asia/Tokyo')::date THEN
    RETURN jsonb_build_object('error', 'FINISHED');
  END IF;

  IF p_change ->> 'status' IN ('OPEN', 'CLOSED') THEN
    UPDATE recruitments SET status = p_change ->> 'status', updated_at = now() WHERE id = target.id;
    RETURN jsonb_build_object('ok', true);
  END IF;

  -- 編集できる列だけを取り出し、人数と締め切りのほかが変わるかを見る
  SELECT coalesce(jsonb_object_agg(key, value), '{}') INTO fixed_change FROM jsonb_each(p_change)
  WHERE key IN ('title', 'body', 'date_kind', 'held_on', 'starts_at', 'ends_at', 'region_code', 'place', 'remote_ok', 'payment', 'insurance');
  changed := jsonb_populate_record(target, fixed_change);
  IF changed IS DISTINCT FROM target AND EXISTS (SELECT 1 FROM recruitment_applications WHERE recruitment_id = target.id AND status IN ('APPLIED', 'CONFIRMED', 'ATTENDED', 'ABSENT')) THEN
    RETURN jsonb_build_object('error', 'HAS_APPLICANTS');
  END IF;
  changed := jsonb_populate_record(changed, (SELECT coalesce(jsonb_object_agg(key, value), '{}') FROM jsonb_each(p_change) WHERE key IN ('capacity', 'apply_by')));
  IF changed.capacity < taken_places(target.id) THEN
    RETURN jsonb_build_object('error', 'BELOW_CONFIRMED');
  END IF;
  UPDATE recruitments
  SET title = changed.title, body = changed.body, date_kind = changed.date_kind, held_on = changed.held_on, starts_at = changed.starts_at, ends_at = changed.ends_at,
      capacity = changed.capacity, apply_by = changed.apply_by, region_code = changed.region_code, place = changed.place, remote_ok = changed.remote_ok,
      payment = changed.payment, insurance = changed.insurance, updated_at = now()
  WHERE id = target.id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 募集を中止にする(p_by = ORGANIZATION・ADMIN・SYSTEM)。返事を待つ応募と決まった参加も取り消しにし、知らせる印を付ける。
-- 手伝いの日を過ぎた募集と、もう中止した募集は変えない。返すもの: { ok, cancelled: [中止にした募集の id] }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cancel_recruitments(p_recruitment_ids uuid[], p_by text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ids uuid[];
BEGIN
  PERFORM 1 FROM recruitments WHERE id = ANY (p_recruitment_ids) ORDER BY id FOR UPDATE;
  WITH stopped AS (
    UPDATE recruitments SET status = 'CANCELLED', cancelled_by = p_by, updated_at = now()
    WHERE id = ANY (p_recruitment_ids) AND status <> 'CANCELLED' AND held_on >= (now() AT TIME ZONE 'Asia/Tokyo')::date
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM stopped;
  UPDATE recruitment_applications
  SET status = 'CANCELLED', cancelled_by = CASE WHEN p_by = 'ORGANIZATION' THEN 'ORGANIZATION' ELSE 'SYSTEM' END, notice_due = 'PERSON', updated_at = now()
  WHERE recruitment_id = ANY (ids) AND status IN ('APPLIED', 'CONFIRMED');
  RETURN jsonb_build_object('ok', true, 'cancelled', to_jsonb(ids));
END;
$$;

-- ---------------------------------------------------------------------------
-- まだ知らせていない取り消しを、手伝いの日が近い順に取り出し(過ぎた分は最後)、同時に印を消す。送れたか分からない分を、2 度送らない。
-- 返すもの: [{ recruitment_id, user_id, due }]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION take_recruitment_notices(p_limit integer)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH waiting AS (
    SELECT a.id, a.recruitment_id, a.user_id, a.notice_due FROM recruitment_applications a JOIN recruitments r ON r.id = a.recruitment_id
    WHERE a.notice_due IS NOT NULL ORDER BY r.held_on < (now() AT TIME ZONE 'Asia/Tokyo')::date, r.held_on, a.id LIMIT p_limit FOR UPDATE OF a SKIP LOCKED
  ), taken AS (
    UPDATE recruitment_applications a SET notice_due = NULL FROM waiting w WHERE a.id = w.id RETURNING w.recruitment_id, w.user_id, w.notice_due
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('recruitment_id', recruitment_id, 'user_id', user_id, 'due', notice_due)), '[]') FROM taken
$$;

-- 募集ごとの、状態ごとの応募の数。{ 募集の id: { APPLIED: 数, … } }。応募のない募集は入らない
CREATE OR REPLACE FUNCTION recruitment_counts(p_recruitment_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_object_agg(recruitment_id, counts), '{}') FROM (
    SELECT recruitment_id, jsonb_object_agg(status, n) AS counts
    FROM (SELECT recruitment_id, status, count(*) AS n FROM recruitment_applications WHERE recruitment_id = ANY (p_recruitment_ids) GROUP BY 1, 2) AS by_status
    GROUP BY recruitment_id
  ) AS by_recruitment
$$;

-- 個人の支え手に見せる募集(募集中の物だけ)。日にちが近い順。p_region_code があれば、その都道府県の募集だけ。
-- 募集中の決まりは、apply_to_recruitment と src/lib/domain/recruitment.ts の recruitmentPhase と同じ。返すもの: { total, ids }
CREATE OR REPLACE FUNCTION find_open_recruitments(p_region_code text, p_offset integer, p_limit integer)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH shown AS (
    SELECT r.id, r.held_on FROM recruitments r JOIN organizations o ON o.id = r.organization_id
    WHERE r.status = 'OPEN' AND r.apply_by >= (now() AT TIME ZONE 'Asia/Tokyo')::date AND is_listed_supporter(o)
      AND (p_region_code IS NULL OR r.region_code = p_region_code)
      AND taken_places(r.id) < r.capacity
  ), page AS (
    SELECT id, held_on FROM shown ORDER BY held_on, id OFFSET p_offset LIMIT p_limit
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM shown), 'ids', (SELECT coalesce(jsonb_agg(id ORDER BY held_on, id), '[]') FROM page))
$$;

-- ---------------------------------------------------------------------------
-- 支えられなくなった人の応募を取り消す。p_every = 手伝いの日が過ぎた分も(退会のとき)。
-- 参加が決まっていた人なら、当日の人数が変わるので、団体に知らせる印を付ける
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cancel_open_applications(p_user_id uuid, p_every boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Tokyo')::date;
BEGIN
  PERFORM 1 FROM recruitments WHERE id IN (SELECT recruitment_id FROM recruitment_applications WHERE user_id = p_user_id AND status IN ('APPLIED', 'CONFIRMED')) ORDER BY id FOR UPDATE;
  UPDATE recruitment_applications a
  SET status = 'CANCELLED', cancelled_by = 'SYSTEM', updated_at = now(),
      notice_due = CASE WHEN a.status = 'CONFIRMED' AND r.held_on >= today THEN 'ORGANIZATION' END
  FROM recruitments r
  WHERE r.id = a.recruitment_id AND a.user_id = p_user_id AND a.status IN ('APPLIED', 'CONFIRMED') AND (p_every OR r.held_on >= today);
END;
$$;

-- 退会・利用停止・年齢の変更。退会なら、日付によらず取り消し、すべての応募の写しと、その応募のやりとり(団体が書いた文も)を消す
CREATE OR REPLACE FUNCTION end_applications_of_person()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF person_may_support(NEW) THEN
    RETURN NULL;
  END IF;
  PERFORM cancel_open_applications(NEW.id, NEW.withdrawn_at IS NOT NULL);
  IF NEW.withdrawn_at IS NOT NULL THEN
    UPDATE recruitment_applications
    SET shared_name = NULL, shared_skill_areas = NULL, shared_region_country = NULL, shared_region_code = NULL, shared_remote_ok = NULL, shared_note = NULL
    WHERE user_id = NEW.id;
    DELETE FROM recruitment_messages WHERE application_id IN (SELECT id FROM recruitment_applications WHERE user_id = NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION end_applications_of_person() IS '退会した・止められた・18歳未満になった人の、手伝いの応募を取り消す。退会なら、団体に渡した写しとやりとりも消す(#242)';
DROP TRIGGER IF EXISTS end_applications_of_person ON users;
CREATE TRIGGER end_applications_of_person AFTER UPDATE OF role, withdrawn_at, is_suspended, age_years, age_base_date ON users
  FOR EACH ROW EXECUTE FUNCTION end_applications_of_person();

-- 支え手の登録をやめた・止められた
CREATE OR REPLACE FUNCTION end_applications_of_supporter()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.status IS DISTINCT FROM 'ACTIVE' THEN
    PERFORM cancel_open_applications(OLD.user_id, false);
  END IF;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION end_applications_of_supporter() IS '支え手の登録をやめた・止められた人の、これからの手伝いの応募を取り消す(#242)';
DROP TRIGGER IF EXISTS end_applications_of_supporter ON supporter_profiles;
CREATE TRIGGER end_applications_of_supporter AFTER UPDATE OF status OR DELETE ON supporter_profiles
  FOR EACH ROW EXECUTE FUNCTION end_applications_of_supporter();

-- 団体が公開の一覧から外れた(停止・見送り・閉じた)。これからの募集を中止にする。もう一度承認しても、募集は戻らない(応募した人には中止と知らせている)
CREATE OR REPLACE FUNCTION cancel_recruitments_of_organization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF is_listed_supporter(NEW) IS NOT TRUE THEN
    PERFORM cancel_recruitments(ARRAY(SELECT id FROM recruitments WHERE organization_id = NEW.id AND status <> 'CANCELLED'), 'SYSTEM');
  END IF;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION cancel_recruitments_of_organization() IS '公開の一覧から外れた団体の、これからの手伝いの募集を中止にする(#242)';
DROP TRIGGER IF EXISTS cancel_recruitments_of_organization ON organizations;
CREATE TRIGGER cancel_recruitments_of_organization AFTER UPDATE OF status, vetting_status, application ON organizations
  FOR EACH ROW EXECUTE FUNCTION cancel_recruitments_of_organization();

-- ---------------------------------------------------------------------------
-- 権限。アプリ(service_role)が呼ぶのは 8 つだけ。ほかは、この移行の関数と trigger の中からだけ動く
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION taken_places(uuid), cancel_open_applications(uuid, boolean),
  refuse_unlisted_recruitment(), refuse_closed_recruitment_message(), end_applications_of_person(), end_applications_of_supporter(), cancel_recruitments_of_organization()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION apply_to_recruitment(uuid, uuid, boolean, boolean, boolean, text), leave_recruitment(uuid, uuid, text), decide_application(uuid, uuid, uuid, text),
  change_recruitment(uuid, uuid, jsonb), cancel_recruitments(uuid[], text), take_recruitment_notices(integer), recruitment_counts(uuid[]), find_open_recruitments(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_to_recruitment(uuid, uuid, boolean, boolean, boolean, text), leave_recruitment(uuid, uuid, text), decide_application(uuid, uuid, uuid, text),
  change_recruitment(uuid, uuid, jsonb), cancel_recruitments(uuid[], text), take_recruitment_notices(integer), recruitment_counts(uuid[]), find_open_recruitments(text, integer, integer)
  TO service_role;

COMMIT;
