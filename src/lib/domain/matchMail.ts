// 合う相談を支え手に知らせるメールの決まり(純粋関数)。1 日 1 回、朝 8 時に、件数だけを 1 通で知らせる(支え手向け利用規約 第1条10項)。
//   - 合う = 得意なこと(団体は取り組む社会課題)と活動地域の両方が当てはまる(caseRanking.ts の caseMatch)。片方だけの相談は、一覧で見えるだけ
//   - 数えるのは、その人が中身を見られる相談だけ(visibility.ts の visibleCases)。
//     機微・18歳未満の相談は、認証アプリの登録を済ませた人の分にだけ入れる。入っていることは、メールに書かない
//   - 自分・自分の団体の相談と、もう申し出た(取り下げた・見送られたものも)相談は数えない
import { caseMatch, type RankFace } from './caseRanking'
import { visibleCases, type CaseForVisibility, type SupporterFace } from './visibility'

// DB の claim_match_notices が返す相談(migrations/v2_42)
export type MatchCase = CaseForVisibility & {
  id: string
  region_code: string | null
  indicators: string[]
  offers: { kind: string; user_id: string | null; organization_id: string | null }[]
}

export type MatchFace = RankFace & { face: SupporterFace }

const offeredAs = (face: SupporterFace) => (o: MatchCase['offers'][number]) =>
  face.kind === 'INDIVIDUAL' ? o.kind === 'INDIVIDUAL' && o.user_id === face.userId : o.kind === 'ORGANIZATION' && o.organization_id === face.organizationId

// その人のどれかの立場に合う相談の数。いくつの団体に入っていても、同じ相談は 1 回だけ数える。
// authenticator: 認証アプリの登録を済ませているか
export function countMatches(cases: readonly MatchCase[], faces: readonly MatchFace[], options: { authenticator: boolean; requireMfaForSensitive: boolean }): number {
  const found = new Set<string>()
  for (const f of faces) {
    const face: SupporterFace = f.face.kind === 'ORGANIZATION' ? { ...f.face, mfaVerified: options.authenticator } : f.face
    for (const c of visibleCases(cases, face, options).open) {
      const m = caseMatch({ subjectType: c.subject_type, indicatorCodes: c.indicators, regionCode: c.region_code }, f)
      if (m.area && m.region && !c.offers.some(offeredAs(face))) found.add(c.id)
    }
  }
  return found.size
}

// 支える側のホームの「あなたに合う相談」に出す案内。1 つだけ出し、受け取れている人には出さない。
//   AREAS = 社会課題(個人は得意なこと)か活動地域を選ぶ(団体の管理の人と、個人の支え手) / ASK_ADMIN = 選べるのは管理の人(団体のメンバー) / EMAIL = メールがオフ
// 承認の前と、コーディネーターの契約だけの団体には、この知らせを送らないので出さない。
// regionsListed: その国の地域の一覧があるか。ない国の個人は地域を選べず、選びに行っても案内が消えないので出さない
export type MatchMailGuide = 'AREAS' | 'ASK_ADMIN' | 'EMAIL'
export function matchMailGuide(face: { kind: 'ORGANIZATION' | 'INDIVIDUAL'; vetted?: boolean; approved: boolean; role?: 'OWNER' | 'MEMBER' }, setup: { matchable: boolean; email: boolean; regionsListed: boolean }): MatchMailGuide | null {
  if (face.kind === 'ORGANIZATION' ? !face.vetted : !face.approved) return null
  if (!setup.matchable && face.kind === 'INDIVIDUAL') return setup.regionsListed ? 'AREAS' : null
  if (!setup.matchable) return face.role === 'OWNER' ? 'AREAS' : 'ASK_ADMIN'
  return setup.email ? null : 'EMAIL'
}

// 社会課題(得意なこと)と活動地域のどちらかが空だと、合う相談が決まらない
export const isMatchable = (f: RankFace): boolean => f.areas.length > 0 && (f.nationwide || f.regionCodes.length > 0)
