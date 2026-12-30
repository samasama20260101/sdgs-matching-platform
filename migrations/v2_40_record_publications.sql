-- ============================================================================
-- v2_40_record_publications.sql(社会貢献の記録の公開、2026-12-28)
-- 目的: 本人が社会貢献の記録を公開しているあいだだけ、公開ページの URL に使う番号を持つ表 record_publications を足す
--   (支え手向け利用規約 第6条7項・8項、プライバシーポリシー 第9条2項・第12条3項)。
--   - 1 人に 1 行まで。行がなければ公開していない。公開を止めると行を消すので、もう一度公開すると別の URL になる
--   - 退会した・運営が利用を止めた・18歳未満になった人の行は、trigger が消す。止めるのを解いても、公開は戻らない
--   - その人たちの行は、入れようとしても入らない(公開する操作と停止・退会が重なったときも残さない)
--   記録の中身は持たない。公開ページは、開くたびに contributions から作る
-- 実行場所と順番: v2_39 のあと。**アプリより先に流す**(先にアプリを出すと、「わたし」の記録の入口と、公開の切り替えが使えない)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 表を 1 つと関数を 3 つ足し、users と record_publications に trigger を付ける。今ある行は変えない。公開している人は 0 人から始まる
--   users に短く強い鍵を取る。5 秒で取れなければ、何も変えずに止まるので、流し直す
-- 戻し方: アプリを前の版に戻してから、次の順に流す(先に表を消すと、退会と利用の停止が失敗する)。公開はすべて止まり、流し直しても前の URL は戻らない
--   BEGIN; DROP FUNCTION close_record_publication() CASCADE; DROP TABLE record_publications;
--   DROP FUNCTION refuse_closed_publication(); DROP FUNCTION may_publish_record(users); COMMIT;
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS record_publications (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token      text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE record_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON record_publications FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON record_publications TO service_role;

-- 公開していてよい人か。今の年齢は、聞いた日の年齢に、日本時間の今日までの年数を足す(src/lib/domain/age.ts の currentAge と同じ。分からない人は止めない)
CREATE OR REPLACE FUNCTION may_publish_record(person users)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT person.withdrawn_at IS NULL
    AND person.is_suspended IS NOT TRUE
    AND coalesce(person.age_years + extract(year FROM age((now() AT TIME ZONE 'Asia/Tokyo')::date, person.age_base_date)), 18) >= 18
$$;

-- users の行の鍵(FOR SHARE)で、停止・退会・年齢の変更と順番を付ける。先に変わっていれば行を入れず、あとから変われば下の trigger が消す
CREATE OR REPLACE FUNCTION refuse_closed_publication()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  person users%ROWTYPE;
BEGIN
  SELECT * INTO person FROM users WHERE id = NEW.user_id FOR SHARE;
  RETURN CASE WHEN may_publish_record(person) THEN NEW END;
END;
$$;

DROP TRIGGER IF EXISTS refuse_closed_publication ON record_publications;
CREATE TRIGGER refuse_closed_publication BEFORE INSERT ON record_publications
  FOR EACH ROW EXECUTE FUNCTION refuse_closed_publication();

-- だれが users を変えても消せるように、SECURITY DEFINER にする(表に触れるのは service_role だけ)
CREATE OR REPLACE FUNCTION close_record_publication()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT may_publish_record(NEW) THEN
    DELETE FROM record_publications WHERE user_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS close_record_publication ON users;
CREATE TRIGGER close_record_publication AFTER UPDATE OF withdrawn_at, is_suspended, age_years, age_base_date ON users
  FOR EACH ROW EXECUTE FUNCTION close_record_publication();

REVOKE ALL ON FUNCTION may_publish_record(users) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION refuse_closed_publication() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION close_record_publication() FROM PUBLIC, anon, authenticated;

COMMIT;
