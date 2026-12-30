// 相談をさがす一覧の並べ方(#211、2026-12-14 代表了承)。見える範囲は設けず全国の相談を出し、
// 支え手に合う相談を上に並べる。見える範囲は src/lib/domain/visibility.ts で、ここは並べ方だけ。
//   1. 社会課題と地域の両方が合う  2. 社会課題だけ合う  3. 地域だけ合う  4. どちらも合わない
//   同じ段の中は待っている時間が長い順(届いた順)。
// 社会課題が合う = 相談の大項目(相談者の種類 × ゴール)が、団体の取り組む社会課題(organizations.issue_areas)・
//   個人の支え手の得意なこと(supporter_profiles.skill_areas)と 1 つでも重なる。
// 地域が合う = 相談の都道府県が活動地域に入る(全国の団体はすべて合う)。個人の支え手は登録の都道府県。
// 社会課題を地域より上に置くのは、地域だけ合っても受けられない分野の相談より、遠くても分野の合う相談のほうが、
// 遠隔の手段や近くの仲間への紹介で手を貸せることが多いため(岡本さん案、キャンバス #211)。
import { areaKey, caseAreaGoals, isAreaSubject } from './supportAreas'

export type RankFace = {
  // "PERSON:4" の形(団体の取り組む社会課題・個人の得意なこと)
  areas: readonly string[]
  regionCodes: readonly string[]
  nationwide: boolean
}

export type RankCase = {
  id: string
  subjectType: string
  // 分類に使う指標(intake_qna.indicators。届けるときに AI が選んだもの)
  indicatorCodes: readonly string[]
  regionCode: string | null
  createdAt: string
}

export type CaseMatch = { area: boolean; region: boolean }

export function caseMatch(c: Pick<RankCase, 'subjectType' | 'indicatorCodes' | 'regionCode'>, face: RankFace): CaseMatch {
  const subject = c.subjectType
  const area = isAreaSubject(subject)
    ? caseAreaGoals(subject, c.indicatorCodes).some((g) => face.areas.includes(areaKey(subject, g)))
    : false
  const region = face.nationwide || (c.regionCode !== null && face.regionCodes.includes(c.regionCode))
  return { area, region }
}

// 小さいほど上。0 = 両方 / 1 = 社会課題だけ / 2 = 地域だけ / 3 = どちらも合わない
export function matchTier(m: CaseMatch): number {
  if (m.area && m.region) return 0
  if (m.area) return 1
  if (m.region) return 2
  return 3
}

// 並べ替えた新しい配列を返す(元の配列は変えない)。同じ段は届いた順、同じ時刻なら id の順(頁をまたいで並びが揺れないように)
export function rankCases<T extends RankCase>(cases: readonly T[], face: RankFace): T[] {
  const tiers = new Map(cases.map((c) => [c.id, matchTier(caseMatch(c, face))]))
  return [...cases].sort((a, b) =>
    (tiers.get(a.id) ?? 3) - (tiers.get(b.id) ?? 3)
    || a.createdAt.localeCompare(b.createdAt)
    || a.id.localeCompare(b.id))
}
