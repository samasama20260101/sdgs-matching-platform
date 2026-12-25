// 退会の決まり(純粋関数。利用規約 第7条3項・4項)。
// ただ 1 人の管理の人になっている支援団体や会社・地域は、次の管理の人を選んでから退会する。
// ほかにメンバーがいないときは、その登録を閉じて退会する
import type { ConsentStatus } from '@/lib/domain/consents'

// 退会するときに、残すはずのものも消すか(#224、2026-12-25)。contents = 相談の題・本文など / records = 社会貢献の記録とありがとう
export type WithdrawErasure = { contents: boolean; records: boolean }

// 今の規約に同意していない人には、前の規約の「退会したら個人情報を消す」の約束が効くので、どちらも残さない。
// 同意している人は、相談の内容だけを、本人が退会の画面で選んだとおりにする(chosen = 「相談の内容も消す」)
export function withdrawErasure(consents: ConsentStatus, chosen: boolean): WithdrawErasure {
  return consents.terms ? { contents: chosen, records: false } : { contents: true, records: true }
}

export type WithdrawOrganization = {
  id: string
  name: string
  // 支える側の団体か、相談する側の会社・地域か
  supporter: boolean
  // 自分のほかのメンバー。空なら登録を閉じる
  members: { membershipId: string; name: string }[]
}
export type Successors = Record<string, string>

// 次の管理の人をまだ選んでいない団体。選んだ人がメンバーにいないとき(選んだあとに抜けた)も選び直してもらう
export function withoutSuccessor(organizations: readonly WithdrawOrganization[], successors: Successors): WithdrawOrganization[] {
  return organizations.filter((o) => o.members.length > 0 && !o.members.some((m) => m.membershipId === successors[o.id]))
}

// 自分が今いる団体の、自分のほかのメンバー。usable = アカウントが止まっていない(止められた人は団体を動かせないので、引き継げない)
export type OrganizationToLeave = {
  id: string
  name: string
  supporter: boolean
  myRole: 'OWNER' | 'MEMBER'
  others: { membershipId: string; name: string; role: 'OWNER' | 'MEMBER'; usable: boolean }[]
}

// 退会の画面に出す団体: 次の管理の人を選ぶ団体(ただ 1 人の管理の人)と、閉じることになる団体(ほかにメンバーがいない)だけ。
// 同じ決まりを DB の withdraw_person(migrations/v2_29)でも確かめる
export function organizationsToSettle(organizations: readonly OrganizationToLeave[]): WithdrawOrganization[] {
  return organizations.flatMap(({ id, name, supporter, myRole, others }) => {
    const usable = others.filter((m) => m.usable)
    if (usable.length > 0 && (myRole !== 'OWNER' || usable.some((m) => m.role === 'OWNER'))) return []
    return [{ id, name, supporter, members: usable.map((m) => ({ membershipId: m.membershipId, name: m.name })) }]
  })
}
