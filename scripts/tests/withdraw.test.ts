// 退会の決まり(利用規約 第7条4項)。実行: npm run test:units
import assert from 'node:assert/strict'
import { withoutSuccessor, type WithdrawOrganization } from '../../src/lib/domain/withdraw'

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
console.log('withdraw: ok')
