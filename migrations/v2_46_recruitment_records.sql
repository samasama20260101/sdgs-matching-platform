-- ============================================================================
-- v2_46_recruitment_records.sql(手伝いの募集と応募、#242 の PR 2、2026-12-29)
-- 目的: 参加が決まったあとの処理。
--   - contributions に、手伝いの記録(kind = HELPED)を足せるようにする。応募 1 つに 1 行。取り消しは CORRECTION の行を足す(追記だけのまま)
--   - settle_attendance: 団体が「来てくれた・来なかった」を確定する。来てくれたなら、同じトランザクションで記録を 1 行足す。戻せない
--   - revoke_help_record: 虚偽の記録を運営が取り消す(支え手向け利用規約 第6条6項)。画面はなく、手順は docs/operations.md §5.9
--   - correct_absence: 誤って「来なかった」と確定された応募を、運営が「来てくれた」に直し、記録を 1 行足す。画面はなく、手順は同じ所
--   - take_settle_reminders: 手伝いの日から 3 日たっても確定が残っている募集を、1 度だけ取り出す(団体への知らせ。送った印 recruitments.settle_reminded_at を先に付ける)
--   - recruitment_last_messages: やりとりの一覧に出す、応募ごとの最後の 1 通
--   - erase_finished_recruitments: 手伝いの日から 90 日たった募集の、応募の写しとやりとりを消す(プライバシーポリシー 第12条1項)。募集・応募の状態・記録は残す
--   v2_45 の関数と trigger は変えない(v2_45 を流し直しても、この移行の動きは変わらない)
-- 前からある物で変えるのは 2 つの表だけ。recruitments には列を 1 つ(settle_reminded_at)足す。contributions には、列を 1 つ・制約を 2 つ(外部キーと contributions_helped)・索引を 2 つ足し、contributions_kind_check に HELPED を足す。
--   今ある行は変えない。解決・ありがとう・指標の数は、これまでと同じ行から数える
-- 実行場所と順番: v2_45 のあと。**アプリより先に流す**(先にアプリを出すと、「わたしの社会貢献」・証明書・公開した記録が開かない)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果。contributions に短く強い鍵を取る。5 秒で取れなければ、何も変えずに止まるので、流し直す
-- 戻し方(手伝いの記録が消える。確定した応募の状態は残る。先にアプリを前の版に戻す。v2_45 も戻すときは、これを先に流す):
--     DROP FUNCTION settle_attendance(uuid, uuid, uuid, boolean, timestamptz), revoke_help_record(uuid, uuid, text), correct_absence(uuid, uuid, text), recruitment_last_messages(uuid, uuid), take_settle_reminders(timestamptz, integer), erase_finished_recruitments(timestamptz, integer);
--     DELETE FROM contributions WHERE recruitment_application_id IS NOT NULL;
--     ALTER TABLE contributions DROP COLUMN recruitment_application_id, DROP CONSTRAINT contributions_kind_check, ADD CONSTRAINT contributions_kind_check CHECK (kind IN ('RESOLVED', 'THANKS', 'CORRECTION'));
--     ALTER TABLE recruitments DROP COLUMN settle_reminded_at;
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 手伝いの記録。organization_id は「本人のその時の所属」の意味なので入れない。どの団体の手伝いかは、応募から引く。
-- 応募の行は消さないので、外部キーに ON DELETE は付けない(SET NULL にすると、追記だけの trigger が断る)
-- ---------------------------------------------------------------------------
ALTER TABLE contributions ADD COLUMN IF NOT EXISTS recruitment_application_id uuid REFERENCES recruitment_applications(id);
COMMENT ON COLUMN contributions.recruitment_application_id IS '手伝いの記録(HELPED)と、その取り消し(CORRECTION)が指す応募(#242)。相談の記録では NULL';

ALTER TABLE contributions DROP CONSTRAINT IF EXISTS contributions_kind_check;
ALTER TABLE contributions ADD CONSTRAINT contributions_kind_check CHECK (kind IN ('RESOLVED', 'THANKS', 'CORRECTION', 'HELPED'));
-- 手伝いの行は、相談・所属・指標・点を持たない。解決した相談の数にも、指標の数にも混ざらない
ALTER TABLE contributions DROP CONSTRAINT IF EXISTS contributions_helped;
ALTER TABLE contributions ADD CONSTRAINT contributions_helped CHECK (
  CASE WHEN recruitment_application_id IS NULL THEN kind <> 'HELPED'
  ELSE kind IN ('HELPED', 'CORRECTION') AND case_id IS NULL AND organization_id IS NULL AND points = 0 AND indicator_codes = '{}' END
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_contributions_helped_once ON contributions (recruitment_application_id) WHERE kind = 'HELPED';
CREATE UNIQUE INDEX IF NOT EXISTS idx_contributions_help_corrected_once ON contributions (recruitment_application_id) WHERE kind = 'CORRECTION' AND recruitment_application_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 団体が、来てくれた・来なかったを確定する(支え手向け利用規約 第5条5項)。その団体の今のメンバーかは API が確かめてから呼ぶ。
-- 日を決めた手伝い(DAY)は当日から、期限までの手伝い(UNTIL)は参加が決まったあといつでも。写しを消したあと(90 日)は確定できない。
-- 応募した人があとで団体のメンバーになっても、ほかのメンバーなら確定できる。自分の分だけは自分で確定できない。
-- p_now は、日付の境目をテストするため。先の日時を渡しても、手伝いの日より早くは確定できない
-- 返すもの: { ok, status } / { error: INVALID | NOT_FOUND | NOT_LISTED | OWN_APPLICATION | FINISHED | NOT_YET } / { error: CHANGED, status }
-- 鍵を取る順は v2_45 と同じ(users → organizations → recruitments → recruitment_applications)。退会と重なったら、先に済んだほうに合わせる
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION settle_attendance(p_application_id uuid, p_organization_id uuid, p_actor_user_id uuid, p_attended boolean, p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person users%ROWTYPE;
  org organizations%ROWTYPE;
  target recruitments%ROWTYPE;
  app recruitment_applications%ROWTYPE;
  next_status text;
BEGIN
  IF p_attended IS NULL OR p_actor_user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'INVALID');
  END IF;
  SELECT * INTO person FROM users WHERE id = (SELECT user_id FROM recruitment_applications WHERE id = p_application_id) FOR SHARE;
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
  -- 退会した人の応募は v2_45 の trigger が取り消すが、trigger を外しているあいだも確定させない
  IF app.status <> 'CONFIRMED' OR person.withdrawn_at IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'CHANGED', 'status', app.status);
  END IF;
  IF app.user_id = p_actor_user_id THEN
    RETURN jsonb_build_object('error', 'OWN_APPLICATION');
  END IF;
  IF target.status = 'CANCELLED' OR target.erased_at IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'FINISHED');
  END IF;
  IF target.date_kind = 'DAY' AND target.held_on > (LEAST(p_now, now()) AT TIME ZONE 'Asia/Tokyo')::date THEN
    RETURN jsonb_build_object('error', 'NOT_YET');
  END IF;

  next_status := CASE WHEN p_attended THEN 'ATTENDED' ELSE 'ABSENT' END;
  UPDATE recruitment_applications SET status = next_status, settled_at = now(), updated_at = now() WHERE id = app.id;
  IF p_attended THEN
    INSERT INTO contributions (user_id, kind, recruitment_application_id) VALUES (app.user_id, 'HELPED', app.id);
  END IF;
  -- だれが確定したかを残す(虚偽の記録を調べるとき)。応募した人の名前は入れない
  INSERT INTO audit_logs (actor_user_id, organization_id, action, target_table, target_id, metadata)
  VALUES (p_actor_user_id, org.id, 'recruitment.settle', 'recruitment_applications', app.id, jsonb_build_object('attended', p_attended));
  RETURN jsonb_build_object('ok', true, 'status', next_status);
END;
$$;

-- ---------------------------------------------------------------------------
-- 運営が、虚偽の手伝いの記録を取り消す。記録の行は消さず、CORRECTION を足す。応募の状態は変えない。理由は audit_logs にだけ残す。
-- 返すもの: { ok, repeated }(repeated = もう取り消してある) / { error: INVALID | NOT_ALLOWED | NOT_FOUND }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION revoke_help_record(p_application_id uuid, p_actor_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  helper uuid;
BEGIN
  IF coalesce(char_length(btrim(p_reason)), 0) NOT BETWEEN 1 AND 500 THEN
    RETURN jsonb_build_object('error', 'INVALID');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_user_id AND role = 'ADMIN' AND withdrawn_at IS NULL) THEN
    RETURN jsonb_build_object('error', 'NOT_ALLOWED');
  END IF;
  PERFORM 1 FROM users WHERE id = (SELECT user_id FROM recruitment_applications WHERE id = p_application_id) FOR SHARE;
  PERFORM 1 FROM recruitment_applications WHERE id = p_application_id FOR UPDATE;
  SELECT user_id INTO helper FROM contributions WHERE recruitment_application_id = p_application_id AND kind = 'HELPED';
  IF helper IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF EXISTS (SELECT 1 FROM contributions WHERE recruitment_application_id = p_application_id AND kind = 'CORRECTION') THEN
    RETURN jsonb_build_object('ok', true, 'repeated', true);
  END IF;
  INSERT INTO contributions (user_id, kind, recruitment_application_id) VALUES (helper, 'CORRECTION', p_application_id);
  INSERT INTO audit_logs (actor_user_id, action, target_table, target_id, metadata)
  VALUES (p_actor_user_id, 'admin.help_record_revoke', 'recruitment_applications', p_application_id, jsonb_build_object('reason', btrim(p_reason)));
  RETURN jsonb_build_object('ok', true, 'repeated', false);
END;
$$;

-- ---------------------------------------------------------------------------
-- 運営が、誤って「来なかった」と確定された応募を「来てくれた」に直し、本人の記録に 1 回加える。確定した日時(settled_at)は変えない。
-- 理由は audit_logs にだけ残す。逆向き(来てくれたを取り消す)は revoke_help_record。
-- 返すもの: { ok, repeated }(repeated = もう「来てくれた」になっている) /
--   { error: INVALID | NOT_ALLOWED | NOT_FOUND | WITHDRAWN(退会した人) | FINISHED(90 日の片付けのあと) | REVOKED(記録を取り消してある) } / { error: CHANGED, status }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION correct_absence(p_application_id uuid, p_actor_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person users%ROWTYPE;
  target recruitments%ROWTYPE;
  app recruitment_applications%ROWTYPE;
BEGIN
  IF coalesce(char_length(btrim(p_reason)), 0) NOT BETWEEN 1 AND 500 THEN
    RETURN jsonb_build_object('error', 'INVALID');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_user_id AND role = 'ADMIN' AND withdrawn_at IS NULL) THEN
    RETURN jsonb_build_object('error', 'NOT_ALLOWED');
  END IF;
  SELECT * INTO person FROM users WHERE id = (SELECT user_id FROM recruitment_applications WHERE id = p_application_id) FOR SHARE;
  SELECT * INTO target FROM recruitments WHERE id = (SELECT recruitment_id FROM recruitment_applications WHERE id = p_application_id) FOR UPDATE;
  SELECT * INTO app FROM recruitment_applications WHERE id = p_application_id FOR UPDATE;
  IF app.id IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  IF person.withdrawn_at IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'WITHDRAWN');
  END IF;
  IF target.erased_at IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'FINISHED');
  END IF;
  IF app.status = 'ATTENDED' THEN
    IF EXISTS (SELECT 1 FROM contributions WHERE recruitment_application_id = app.id AND kind = 'CORRECTION') THEN
      RETURN jsonb_build_object('error', 'REVOKED');
    END IF;
    RETURN jsonb_build_object('ok', true, 'repeated', true);
  END IF;
  IF app.status <> 'ABSENT' THEN
    RETURN jsonb_build_object('error', 'CHANGED', 'status', app.status);
  END IF;
  UPDATE recruitment_applications SET status = 'ATTENDED', updated_at = now() WHERE id = app.id;
  INSERT INTO contributions (user_id, kind, recruitment_application_id) VALUES (app.user_id, 'HELPED', app.id);
  INSERT INTO audit_logs (actor_user_id, organization_id, action, target_table, target_id, metadata)
  VALUES (p_actor_user_id, target.organization_id, 'admin.absence_correct', 'recruitment_applications', app.id, jsonb_build_object('reason', btrim(p_reason)));
  RETURN jsonb_build_object('ok', true, 'repeated', false);
END;
$$;

-- ---------------------------------------------------------------------------
-- 手伝いの日(期限までの手伝いは期限の日。日本時間)から 3 日たっても、参加が決まった人の確定が残っている募集を、古い順に p_limit 件取り出す。
-- 取り出すときに送った印を付けるので、同じ募集は 1 度だけ。メールは、このあとアプリが送る(途中で止まった分は届かない。2 通は送らない)。
-- 画面を開けない団体(止まった・閉じた)と、中止した募集、今日片付ける募集は取り出さない。応募の状態は変えない
-- 返すもの: [{ id, organization_id, created_by_user_id }]。p_now は、日付の境目をテストするため。先の日時を渡しても、早くは取り出さない
-- ---------------------------------------------------------------------------
ALTER TABLE recruitments ADD COLUMN IF NOT EXISTS settle_reminded_at timestamptz;
COMMENT ON COLUMN recruitments.settle_reminded_at IS '来てくれたかの確定が残っていることを、団体に知らせた時刻(v2_46)。1 度だけ';

CREATE OR REPLACE FUNCTION take_settle_reminders(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  today date := (LEAST(p_now, now()) AT TIME ZONE 'Asia/Tokyo')::date;
  taken jsonb;
BEGIN
  WITH due AS (
    SELECT r.id FROM recruitments r JOIN organizations g ON g.id = r.organization_id
    WHERE r.settle_reminded_at IS NULL AND r.erased_at IS NULL AND r.status <> 'CANCELLED' AND r.held_on <= today - 3 AND r.held_on > today - 90 AND is_listed_supporter(g)
      AND EXISTS (SELECT 1 FROM recruitment_applications a WHERE a.recruitment_id = r.id AND a.status = 'CONFIRMED')
    ORDER BY r.held_on, r.id LIMIT p_limit FOR UPDATE OF r SKIP LOCKED
  ), marked AS (
    UPDATE recruitments r SET settle_reminded_at = now() FROM due WHERE r.id = due.id RETURNING r.id, r.organization_id, r.created_by_user_id, r.held_on
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'organization_id', organization_id, 'created_by_user_id', created_by_user_id) ORDER BY held_on, id), '[]') INTO taken FROM marked;
  RETURN taken;
END;
$$;

-- ---------------------------------------------------------------------------
-- やりとりのある応募の、最後の 1 通(新しい順に 100 件)。その人の応募か、その団体の募集への応募の、どちらか片方だけを渡す。
-- その人・その団体の今のメンバーかは API が確かめる。返すもの: [{ application_id, side, content(はじめの 200 字), at }]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION recruitment_last_messages(p_user_id uuid, p_organization_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('application_id', application_id, 'side', side, 'content', left(content, 200), 'at', created_at) ORDER BY created_at DESC, id), '[]')
  FROM (
    SELECT * FROM (
      SELECT DISTINCT ON (m.application_id) m.id, m.application_id, m.side, m.content, m.created_at
      FROM recruitment_messages m JOIN recruitment_applications a ON a.id = m.application_id JOIN recruitments r ON r.id = a.recruitment_id
      WHERE a.user_id = p_user_id OR r.organization_id = p_organization_id
      ORDER BY m.application_id, m.created_at DESC, m.id DESC
    ) AS latest
    ORDER BY created_at DESC, id LIMIT 100
  ) AS shown
$$;

-- ---------------------------------------------------------------------------
-- 手伝いの日(日本時間)から 90 日たった募集を、古い順に p_limit 件、片付ける。応募の写しとやりとりを消し、erased_at を入れる。
-- 1 回の呼び出しが 1 つのトランザクションなので、途中で止まっても、次の回が残りから続ける。返すもの: 片付けた募集の数。
-- p_now は、日付の境目をテストするため。先の日時を渡しても、今より早くは消さない
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION erase_finished_recruitments(p_now timestamptz DEFAULT now(), p_limit integer DEFAULT 200)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  last_day date := (LEAST(p_now, now()) AT TIME ZONE 'Asia/Tokyo')::date - 90;
  ids uuid[];
BEGIN
  SELECT coalesce(array_agg(id), '{}') INTO ids FROM (
    SELECT id FROM recruitments WHERE erased_at IS NULL AND held_on <= last_day ORDER BY held_on, id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) AS due;
  -- すべての応募の行を書き換えて鍵を取る。書いている途中のやりとりがあれば、済むのを待ってから下で消す
  UPDATE recruitment_applications
  SET shared_name = NULL, shared_skill_areas = NULL, shared_region_country = NULL, shared_region_code = NULL, shared_remote_ok = NULL, shared_note = NULL
  WHERE recruitment_id = ANY (ids);
  DELETE FROM recruitment_messages WHERE application_id IN (SELECT id FROM recruitment_applications WHERE recruitment_id = ANY (ids));
  UPDATE recruitments SET erased_at = now() WHERE id = ANY (ids);
  RETURN cardinality(ids);
END;
$$;

REVOKE ALL ON FUNCTION settle_attendance(uuid, uuid, uuid, boolean, timestamptz), revoke_help_record(uuid, uuid, text), correct_absence(uuid, uuid, text), recruitment_last_messages(uuid, uuid), take_settle_reminders(timestamptz, integer), erase_finished_recruitments(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION settle_attendance(uuid, uuid, uuid, boolean, timestamptz), revoke_help_record(uuid, uuid, text), correct_absence(uuid, uuid, text), recruitment_last_messages(uuid, uuid), take_settle_reminders(timestamptz, integer), erase_finished_recruitments(timestamptz, integer)
  TO service_role;

COMMIT;
