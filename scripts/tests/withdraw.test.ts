// 退会の決まり(利用規約 第7条4項)。実行: npm run test:units
import assert from 'node:assert/strict'
import { buildNewOwnerEmail } from '../../src/lib/server/noticeEmail'
import { organizationsToSettle, withoutSuccessor, type OrganizationToLeave, type WithdrawOrganization } from '../../src/lib/domain/withdraw'

const withMembers: WithdrawOrganization = { id: 'a', name: '団体', supporter: true, members: [{ membershipId: 'm1', name: '太郎' }, { membershipId: 'm2', name: 'さくら' }] }
const alone: WithdrawOrganization = { id: 'b', name: '会社', supporter: false, members: [] }

assert.deepEqual(withoutSuccessor([], {}), [])
// ほかにメンバーがいなければ、選ぶ人がいないので閉じて退会できる
assert.deepEqual(withoutSuccessor([alone], {}), [])
assert.deepEqual(withoutSuccessor([withMembers, alone], {}).map((o) => o.id), ['a'])
assert.deepEqual(withoutSuccessor([withMembers], { a: 'm2' }), [])
// 選んだ人がもういない・別の団体の人を指しているときは、選び直してもらう
assert.deepEqual(withoutSuccessor([withMembers], { a: 'gone' }).map((o) => o.id), ['a'])
assert.deepEqual(withoutSuccessor([withMembers], { b: 'm1' }).map((o) => o.id), ['a'])

// 退会の画面に出す団体(GET /api/me/withdraw)
const org = (over: Partial<OrganizationToLeave>): OrganizationToLeave => ({ id: 'a', name: '団体', supporter: true, myRole: 'OWNER', others: [], ...over })
const member = (id: string, role: 'OWNER' | 'MEMBER' = 'MEMBER', usable = true) => ({ membershipId: id, name: id, role, usable })
// ほかに管理の人がいる・自分が管理の人でない(ほかにメンバーがいる)団体は、何も決めずに抜けられる
assert.deepEqual(organizationsToSettle([org({ others: [member('m1', 'OWNER')] }), org({ myRole: 'MEMBER', others: [member('m1')] })]), [])
// ただ 1 人の管理の人なら、ほかのメンバーから選ぶ
assert.deepEqual(organizationsToSettle([org({ others: [member('m1'), member('m2')] })])[0].members.map((m) => m.membershipId), ['m1', 'm2'])
// アカウントが止まっている人には引き継げず、その人しかいなければ閉じる
assert.deepEqual(organizationsToSettle([org({ others: [member('m1', 'OWNER', false), member('m2')] })])[0].members.map((m) => m.membershipId), ['m2'])
assert.deepEqual(organizationsToSettle([org({ others: [member('m1', 'OWNER', false)] })])[0].members, [])
// 管理の人でなくても、最後の 1 人なら閉じる
assert.deepEqual(organizationsToSettle([org({ myRole: 'MEMBER' })]).map((o) => o.members), [[]])
// 次の管理者へのメール: 自分が入っている団体の名前と、開く先(団体のページ)を書く
for (const [locale, prefix] of [['ja', ''], ['en', '/en'], ['es', '/es'], ['xx', '']] as const) {
  const mail = buildNewOwnerEmail(locale, { id: 'o-9', name: 'テスト町 福祉課' }, 'https://app.example')
  assert.ok(mail.text.includes('テスト町 福祉課'), mail.text)
  assert.ok(mail.text.includes(`https://app.example${prefix}/support/org/o-9\n`), mail.text)
}
console.log('withdraw: ok')
