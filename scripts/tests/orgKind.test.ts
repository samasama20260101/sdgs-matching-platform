// 支援団体の種類(2026-12-23 代表: コーポレートサイトの選択肢に合わせる)。実行: npm run test:units
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ORG_KINDS, ORG_KIND_JA, ORG_TYPE_OF, orgKind } from '../../src/lib/domain/orgKind'

// DB の CHECK にある org_type は、どれも 6 つのどれかに写る(知らない種類が「その他」に紛れない)
const sql = readFileSync(join(process.cwd(), 'migrations/v2_01_people_and_organizations.sql'), 'utf8')
const check = /organizations_org_type_check CHECK \(org_type IN \(([^)]*)\)/.exec(sql)?.[1] ?? ''
const types = [...check.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])
assert.equal(types.length, 11)
assert.deepEqual(types.filter((t) => orgKind(t) === 'OTHER').sort(), ['COMMUNITY', 'OTHER', 'SCHOOL'])
assert.equal(orgKind('NGO'), 'NPO')
assert.equal(orgKind('INTERMEDIARY'), 'NPO')
assert.equal(orgKind('NATIONAL_AGENCY'), 'GOVERNMENT')
assert.equal(orgKind(null), 'OTHER')

// 申し込みで選んだ種類は、保存したあと同じ種類で出る。保存する値は DB の CHECK にある
for (const k of ORG_KINDS) {
  assert.equal(orgKind(ORG_TYPE_OF[k]), k)
  assert.ok(types.includes(ORG_TYPE_OF[k]), ORG_TYPE_OF[k])
}

// 名前は messages と同じ。6 つがそろっている
for (const locale of ['ja', 'en', 'es']) {
  const names = JSON.parse(readFileSync(join(process.cwd(), `messages/${locale}/common.json`), 'utf8')).supporterType as Record<string, string>
  assert.deepEqual(Object.keys(names).sort(), [...ORG_KINDS].sort(), locale)
  if (locale === 'ja') assert.deepEqual(names, ORG_KIND_JA)
}
console.log('orgKind: ok')
