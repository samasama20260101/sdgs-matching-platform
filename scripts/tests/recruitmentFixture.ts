// 手伝いの募集のテストで使う、使い捨ての DB と見本の人・団体(recruitment*Db.test.ts・recruitmentApi.test.ts)。
// 移行をすべて流した DB を使うので、withdraw_person などは本番と同じ関数が動く
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { disposablePostgres } from './postgres'
import { loadFullSchema } from './fullSchema'

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// 募集した団体の人 / 応募する個人の支え手 / 関係のない人
export const P = { 管理者: id(1), メンバー: id(2), 花子: id(3), 次郎: id(4), 三郎: id(5), 相談者: id(6), 他団体の管理者: id(7), 契約だけの団体の人: id(8), 脱退した人: id(9), 運営: id(10) }
export const ORG = id(21), OTHER_ORG = id(22), COORDINATOR = id(23)
export const JOB = id(31), JOB_B = id(32), OTHER_JOB = id(33)
export const NAME = { 花子: '本名 花子', 次郎: '本名 次郎', 三郎: '本名 三郎' }
export const today = "(now() AT TIME ZONE 'Asia/Tokyo')::date"

// 相談・申し出・やりとり・社会貢献の記録・同意のある人たち
export const LIFE = `
  INSERT INTO cases (id, title, description_free, owner_user_id, status, display_id) VALUES ('${id(51)}', '題', '本文', '${P.相談者}', 'MATCHED', 'C-1'), ('${id(52)}', '題', '本文', '${P.相談者}', 'OPEN', 'C-2'), ('${id(53)}', '題', '本文', '${P.花子}', 'OPEN', 'C-3');
  INSERT INTO offers (id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at) VALUES
    ('${id(61)}', '${id(51)}', 'INDIVIDUAL', '${P.花子}', NULL, '${P.花子}', '手伝います', 'ACCEPTED', 1, now()), ('${id(62)}', '${id(51)}', 'ORGANIZATION', '${P.管理者}', '${ORG}', '${P.管理者}', '手伝います', 'ACCEPTED', 2, now()),
    ('${id(63)}', '${id(52)}', 'INDIVIDUAL', '${P.花子}', NULL, '${P.花子}', '手伝います', 'PENDING', NULL, NULL), ('${id(64)}', '${id(53)}', 'ORGANIZATION', '${P.他団体の管理者}', '${OTHER_ORG}', '${P.他団体の管理者}', '手伝います', 'PENDING', NULL, NULL);
  INSERT INTO messages (id, case_id, sender_user_id, content, sender_display_name_snapshot, sender_role_snapshot) VALUES ('${id(71)}', '${id(51)}', '${P.花子}', 'やりとり', '${NAME.花子}', 'SUPPORTER');
  INSERT INTO contributions (id, user_id, case_id, kind, points) VALUES ('${id(81)}', '${P.花子}', '${id(51)}', 'RESOLVED', 1);
  INSERT INTO record_publications (user_id, token) VALUES ('${P.花子}', 'abcdefghijklmnopqrstuv');
  UPDATE organization_memberships SET public_name = '公開 花子' WHERE user_id = '${P.メンバー}';
  UPDATE supporter_profiles SET photo_path = user_id || '/${id(91)}.jpg' WHERE user_id = '${P.花子}'`

// before: この移行より前までの DB にする(今までの動きと比べるとき。募集の表はない)
export function recruitmentDb(name: string, port: number, before?: string) {
  const db = disposablePostgres(name, port)
  const { ok, sql } = db
  const rpc = (call: string, user = 'service_role') => JSON.parse(ok(`SELECT ${call}`, user)) as Record<string, unknown>
  const q = (v: string | null) => (v === null ? 'NULL' : `'${v}'`)
  return {
    ...db, rpc,
    start() {
      db.start()
      loadFullSchema(db, before)
    },
    // 見本の人・団体と、10 日後の募集 2 件(定員 1 人・3 人)、ほかの団体の募集 1 件
    reset() {
      this.people()
      this.job(JOB, { capacity: '1' })
      this.job(JOB_B)
      this.job(OTHER_JOB, { organization_id: q(OTHER_ORG), created_by_user_id: q(P.他団体の管理者) })
    },
    people() {
      const people = Object.values(P)
      // 移行の前・戻したあとの DB には、募集の表がない
      const hasRecruitments = ok("SELECT to_regclass('public.recruitments') IS NOT NULL") === 't'
      ok(`
        SET client_min_messages = warning; TRUNCATE ${hasRecruitments ? 'recruitment_messages, recruitment_applications, recruitments, ' : ''}record_publications, contributions, supporter_profiles, organization_memberships, organizations, users, audit_logs, rate_limit_hits, notification_prefs CASCADE;
        INSERT INTO users (id, auth_user_id, role, display_name, age_years, age_base_date) VALUES ${people.map((u) => `('${u}', '${u}', '${u === P.運営 ? 'ADMIN' : 'PERSON'}', 'よびな', 40, '2026-12-01')`).join(', ')};
        INSERT INTO supporter_profiles (user_id, real_name, skill_areas, region_code, remote_ok, phone_verified_at, intro) VALUES
          ('${P.花子}', '${NAME.花子}', '{COMPANY:4,COMMUNITY:11}', 'JP-13', true, now(), 'ひみつの自己紹介'), ('${P.次郎}', '${NAME.次郎}', '{}', 'JP-14', false, now(), NULL), ('${P.三郎}', '${NAME.三郎}', '{}', NULL, false, now(), NULL);
        INSERT INTO organizations (id, name, org_type, vetting_status, application, issue_areas) VALUES
          ('${ORG}', '見本くらしの相談室', 'NPO', 'APPROVED', '{"purpose":"SUPPORT"}', '{COMPANY:4}'), ('${OTHER_ORG}', '別の団体', 'NPO', 'APPROVED', '{}', '{}'), ('${COORDINATOR}', '見本市役所', 'MUNICIPALITY', 'NOT_APPLIED', '{"purpose":"COORDINATOR"}', '{}');
        INSERT INTO organization_memberships (organization_id, user_id, role, status, joined_at) VALUES
          ('${ORG}', '${P.管理者}', 'OWNER', 'ACTIVE', '2026-01-01'), ('${ORG}', '${P.メンバー}', 'MEMBER', 'ACTIVE', '2026-02-01'), ('${ORG}', '${P.脱退した人}', 'MEMBER', 'LEFT', '2026-01-15'),
          ('${OTHER_ORG}', '${P.他団体の管理者}', 'OWNER', 'ACTIVE', '2026-01-01'), ('${COORDINATOR}', '${P.契約だけの団体の人}', 'OWNER', 'ACTIVE', '2026-01-01');
        INSERT INTO coordinator_contracts (organization_id, plan, status, starts_on, ends_on, contact_department, contact_name, contact_email) VALUES ('${COORDINATOR}', 'TRIAL', 'ACTIVE', ${today} - 10, ${today} + 100, '福祉課', '見本', 'a@example.com')`)
    },
    // 値は SQL の式で渡す
    job(jobId: string, columns: Record<string, string> = {}) {
      const all = {
        organization_id: q(ORG), created_by_user_id: q(P.管理者), title: "'フードバンクの箱詰め'", body: "'当日の内容'", date_kind: "'DAY'", held_on: `${today} + 10`, starts_at: "'10:00'", ends_at: "'12:00'",
        capacity: '3', apply_by: `${today} + 7`, region_code: "'JP-13'", place: "'見本区民会館'", insurance: "'COVERED'", ...columns,
      }
      ok(`INSERT INTO recruitments (id, ${Object.keys(all).join(', ')}) VALUES ('${jobId}', ${Object.values(all).join(', ')})`)
    },
    apply: (job: string, user: string, share = [false, false, false], note: string | null = null) => rpc(`apply_to_recruitment('${job}', '${user}', ${share.join(', ')}, ${q(note)})`),
    applied(job: string, user: string): string {
      const r = this.apply(job, user)
      assert.equal(r.ok, true, JSON.stringify(r))
      return r.application_id as string
    },
    decide: (application: string, action: string, org = ORG) => rpc(`decide_application('${application}', '${org}', '${P.管理者}', '${action}')`),
    settle: (application: string, attended: boolean, actor = P.管理者, org = ORG) => rpc(`settle_attendance('${application}', '${org}', '${actor}', ${attended})`),
    leave: (application: string, user: string, expected: string) => rpc(`leave_recruitment('${application}', '${user}', '${expected}')`),
    // 応募の状態・取り消した側・知らせる相手
    state: (application: string) => ok(`SELECT concat_ws(' ', status, cancelled_by, notice_due) FROM recruitment_applications WHERE id = '${application}'`),
    copy: (application: string) => ok(`SELECT concat_ws('|', shared_name, shared_skill_areas::text, shared_region_country, shared_region_code, shared_remote_ok::text, shared_note) FROM recruitment_applications WHERE id = '${application}'`),
    // 手伝いの記録の行(種類と、だれの記録か)
    helped: (application: string) => ok(`SELECT string_agg(kind || ' ' || user_id, ',' ORDER BY created_at, kind DESC) FROM contributions WHERE recruitment_application_id = '${application}'`),
    jobState: (job: string) => ok(`SELECT concat_ws(' ', status, cancelled_by) FROM recruitments WHERE id = '${job}'`),
    counts: () => JSON.parse(ok(`SELECT recruitment_counts(ARRAY(SELECT id FROM recruitments))`)) as Record<string, Record<string, number>>,
    // first を流して 0.6 秒そのまま置き、そのあいだに second を流す。どちらも commit できたかと、second の答えを返す
    async overlapping(first: string, second: string): Promise<string> {
      const child = spawn(db.psql, db.args(), { stdio: ['pipe', 'ignore', 'pipe'] })
      let said = ''
      child.stderr.on('data', (d) => { said += d })
      child.stdin.end(`BEGIN; ${first}; SELECT pg_sleep(0.6); COMMIT;`)
      const done = new Promise((r) => child.on('exit', r))
      while (child.exitCode === null && sql("SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()") === '0') await new Promise((r) => setTimeout(r, 20))
      const answer = await new Promise<string>((resolve) => {
        const other = spawn(db.psql, [...db.args(), '-c', second], { stdio: ['ignore', 'pipe', 'pipe'] })
        let out = ''
        other.stdout.on('data', (d) => { out += d })
        other.stderr.on('data', (d) => { out += d })
        other.on('exit', () => resolve(out.trim()))
      })
      assert.equal(await done, 0, said)
      return answer
    },
  }
}
