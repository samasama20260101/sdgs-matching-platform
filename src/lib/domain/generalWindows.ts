// 分野を問わない窓口(#193、2026-12-09 岡本さん。純粋関数)。
// 相談に合う支援団体の提案が 0 件のとき、「どこに相談すればよいか分からないときは」として 1 つだけ出す窓口の選び方。
// 提案ではないので case_suggestions に残さず、画面を開いたときに選ぶ(src/lib/server/suggestions.ts の loadGeneralWindow)。
// 札は提案の札と同じ形で、「運営から伝えてもらう」は出さない。
//   - 個人: 相談者の市区町村の福祉の総合相談窓口。無ければ市区町村の社会福祉協議会
//   - 会社: 相談者の都道府県のよろず支援拠点
//   - 地域: 相談者の市区町村の社会福祉協議会
//   - 日本の外の相談、個人と地域で市区町村が分からない相談には出さない(書き足すだけ)。会社はよろず支援拠点が都道府県ごとなので
//     都道府県が分かれば出す。地区ごとの窓口は、相談者の地区が分からないので出さない(#173 と同じ)。
//     政令市のほかの区の窓口は出さず、自分の区の窓口を市の窓口より先にする(servesHome・wardOfWindow)
import type { SubjectType } from './intake'
import { prefectureInName, servesHome, wardOfWindow, type SuggestCandidate, type SuggestCase } from './suggestions'

export type GeneralWindowRule = {
  // 窓口の種類(directory_entries.categories)。先にあるものほど優先する
  categories: readonly string[]
  // MUNICIPALITY = 相談者の市区町村の窓口 / PREFECTURE = 相談者の都道府県の窓口
  scope: 'MUNICIPALITY' | 'PREFECTURE'
}

export const GENERAL_WINDOW_RULES: Readonly<Partial<Record<SubjectType, GeneralWindowRule>>> = {
  PERSON: { categories: ['COMPREHENSIVE_WELFARE_CONSULTATION', 'MUNICIPAL_SOCIAL_WELFARE_COUNCIL'], scope: 'MUNICIPALITY' },
  COMPANY: { categories: ['YOROZU_SUPPORT_CENTER'], scope: 'PREFECTURE' },
  COMMUNITY: { categories: ['MUNICIPAL_SOCIAL_WELFARE_COUNCIL'], scope: 'MUNICIPALITY' },
}

export type GeneralWindowCase = Pick<SuggestCase, 'subject' | 'regionCountry' | 'regionCode' | 'municipalityCodes' | 'wards'>

// その相談に分野を問わない窓口を出すなら、選び方の決まり。出さないなら null
export function generalWindowRule(k: GeneralWindowCase): GeneralWindowRule | null {
  const rule = GENERAL_WINDOW_RULES[k.subject]
  if (!rule) return null
  if ((k.regionCountry ?? 'JP') !== 'JP' || !k.regionCode || !/^JP-\d{2}$/.test(k.regionCode)) return null
  if (rule.scope === 'MUNICIPALITY' && (k.municipalityCodes ?? []).length === 0) return null
  return rule
}

export type GeneralWindowCandidate = Pick<SuggestCandidate, 'id' | 'kind' | 'categories' | 'name' | 'prefectureCode' | 'localGovCode' | 'serviceScope' | 'serviceCodes'>

// 窓口がその相談の受け持ちか(種類は見ない)
function serves(c: GeneralWindowCandidate, k: GeneralWindowCase, rule: GeneralWindowRule): boolean {
  if (c.kind !== 'PUBLIC_WINDOW') return false
  if (rule.scope === 'MUNICIPALITY') return c.serviceScope === 'MUNICIPALITY' && servesHome(c, k)
  // 都道府県の窓口: 相談者の都道府県のもの(全国の窓口・名前にほかの都道府県が入っているものは出さない)
  if (c.serviceScope !== 'PREFECTURE') return false
  if (c.prefectureCode !== k.regionCode && !c.serviceCodes.includes(k.regionCode ?? '')) return false
  const named = prefectureInName(c.name)
  return !named || named === k.regionCode
}

// 分野を問わない窓口を 1 つ選ぶ。種類の優先の順 > 相談者の近く(自分の区の窓口 > 市区町村の窓口)> 名前の順。無ければ null。
// type は選んだ窓口の種類(札の説明の文言を選ぶのに使う)
export function pickGeneralWindow<C extends GeneralWindowCandidate>(candidates: readonly C[], k: GeneralWindowCase): { candidate: C; type: string } | null {
  const rule = generalWindowRule(k)
  if (!rule) return null
  const own = k.municipalityCodes?.[0] ?? null
  const closeness = (c: C) => (own && c.localGovCode === own ? 0 : wardOfWindow(c, k) === 'OWN' ? 0 : 1)
  const typed = candidates
    .filter((c) => serves(c, k, rule))
    .flatMap((c) => {
      const rank = rule.categories.findIndex((cat) => c.categories.includes(cat))
      return rank < 0 ? [] : [{ candidate: c, rank }]
    })
  typed.sort((a, b) => a.rank - b.rank || closeness(a.candidate) - closeness(b.candidate) || a.candidate.name.localeCompare(b.candidate.name, 'ja'))
  const best = typed[0]
  return best ? { candidate: best.candidate, type: rule.categories[best.rank] } : null
}

// 札の説明の文言のキー(messages/<言語>/consult.json の referrals.general.<主体>.<種類>)
export function generalWindowMessageKey(subject: SubjectType, type: string): string {
  return `${subject}.${type}`
}
