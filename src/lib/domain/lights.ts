// 社会貢献の記録の「灯り」。解決に関わった相談 1 件が、灯り 1 つになる。本人の画面に返す中身は、このファイルだけで決める(ほかの人に見せる中身は contributionRecord.ts)。
// 伏せる中身は、画面で隠すのでなく、ここで落として返さない。伏せた理由も返さない(どの種類の相談だったかが分かるため)。2段階認証をしていても同じ
//   全部伏せる(withheld): 相談者が退会した・命や暴力などの相談など。どれを伏せるかは shownCases.ts。番号・言葉・日付を返さない
//   困りごとだけ伏せる: 上に当たらず、運営が指標をまだ確かめていない(codes が空)。言葉と日付は返す
// key は、古い順に 1 から振る画面の中だけの番号で、相談の番号ではない。記録は追記だけなので、件数が増えても前の番号と灯りの位置は変わらない
import { THANKS_WORDS, type ThanksWord } from './offers'
import { latestCodes, type ContributionRow } from './score'

export type Light = {
  key: string
  // 解決した日時。全部伏せるときは null
  at: string | null
  codes: string[]
  words: ThanksWord[]
  thanked: boolean
  withheld: boolean
}
// 「ありがとう」だけの手紙。解決したあとに受け持ちが替わったなどで、本人に解決の記録が付いていない相談の分。灯りにはならず、件数にも入らない
export type LooseLetter = Pick<Light, 'words'>
// まだ見せていないもの。keys = 解決したばかりの灯り / thanksKeys = 「ありがとう」が届いたばかりの灯り(keys と重なることがある)/ loose = 灯りのない「ありがとう」
// until = 今の返事に入れた解決と「ありがとう」の行の数。見せ終えたら、そのまま返してもらう(日時で渡すと、伏せる相談の日時が分かる)。なければ null
export type Unseen = { keys: string[]; thanksKeys: string[]; loose: LooseLetter[]; until: number | null }

export type LightBadge = { case_id: string; supporter_user_id: string | null; supporter_organization_id: string | null; badge_key: string }
type LightRow = ContributionRow & { organization_id: string | null }

// DB の時刻は、マイクロ秒まで並びを決める。Date ではミリ秒までになるので、文字のまま比べられる形にする
export function stampOf(at: string): string {
  const fraction = /\.(\d+)/.exec(at)?.[1] ?? ''
  return `${new Date(Date.parse(at)).toISOString().slice(0, 19)}.${fraction.padEnd(6, '0').slice(0, 6)}`
}
const byStamp = (a: { stamp: string }, b: { stamp: string }) => (a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : 0)

// 見せる物になる行(解決と「ありがとう」)の時刻。古い順
export function shownStamps(rows: readonly Pick<ContributionRow, 'kind' | 'created_at'>[]): { stamp: string; at: string }[] {
  return rows.filter((r) => r.kind === 'RESOLVED' || r.kind === 'THANKS').map((r) => ({ stamp: stampOf(r.created_at), at: r.created_at })).sort(byStamp)
}

// 見せ終えた数(until)を、印に入れる時刻に直す。その人の行の数を超える数・1 より小さい数は null(受け付けない)。
// 本人の行の時刻だけになるので、未来の時刻や、ほかの人の番号は入らない
export function seenAt(rows: readonly Pick<ContributionRow, 'kind' | 'created_at'>[], until: number): string | null {
  return Number.isInteger(until) && until >= 1 ? shownStamps(rows)[until - 1]?.at ?? null : null
}

// rows は新しい順(最新の行の指標で数える。score.ts と同じ)。shown = 中身を出してよい相談(shownCases.ts)。
// seen = 最後に見せた時刻。分からないとき(列がまだない・読めない)は null で、「まだ見せていない」を空にする
export function buildLights(rows: readonly LightRow[], shown: ReadonlySet<string>, badges: readonly LightBadge[], userId: string, seen: string | null): { lights: Light[]; unseen: Unseen } {
  const latest = latestCodes(rows)
  const resolved = new Map<string, { caseId: string; at: string; stamp: string }>()
  const thanks = new Map<string, string[]>()
  const thankedAs = new Set<string>()
  for (const r of rows) {
    if (!r.case_id) continue
    if (r.kind === 'THANKS') {
      thanks.set(r.case_id, [...(thanks.get(r.case_id) ?? []), stampOf(r.created_at)])
      thankedAs.add(JSON.stringify([r.case_id, r.organization_id]))
      continue
    }
    if (r.kind === 'RESOLVED') resolved.set(r.case_id, { caseId: r.case_id, at: r.created_at, stamp: stampOf(r.created_at) })
  }
  // 言葉は、その人(か、その時の所属)に贈られた分だけ(score.ts の countThanksWords と同じ)
  const words = new Map<string, Set<string>>()
  for (const b of badges) {
    if (!thankedAs.has(JSON.stringify([b.case_id, b.supporter_organization_id]))) continue
    if (!b.supporter_organization_id && b.supporter_user_id !== userId) continue
    words.set(b.case_id, (words.get(b.case_id) ?? new Set()).add(b.badge_key))
  }
  const wordsOf = (caseId: string) => (shown.has(caseId) ? THANKS_WORDS.filter((w) => words.get(caseId)?.has(w)) : [])
  const after = seen === null ? null : stampOf(seen)
  const unseen: Unseen = { keys: [], thanksKeys: [], loose: [], until: null }
  const lights = [...resolved.values()].sort(byStamp).map(({ caseId, at, stamp }, i): Light => {
    const key = String(i + 1)
    const codes = [...new Set(latest.get(caseId))]
    const withheld = !shown.has(caseId)
    if (after !== null && stamp > after) unseen.keys.push(key)
    if (after !== null && thanks.get(caseId)?.some((t) => t > after)) unseen.thanksKeys.push(key)
    return {
      key,
      at: withheld ? null : at,
      codes: withheld ? [] : codes,
      words: wordsOf(caseId),
      thanked: thanks.has(caseId),
      withheld,
    }
  })
  if (after !== null) {
    const loose = [...thanks].filter(([caseId]) => !resolved.has(caseId)).map(([caseId, at]) => ({ caseId, stamp: at[0] })).filter((l) => l.stamp > after)
    unseen.loose = loose.sort(byStamp).map(({ caseId }) => ({ words: wordsOf(caseId) }))
  }
  if (unseen.keys.length + unseen.thanksKeys.length + unseen.loose.length > 0) unseen.until = shownStamps(rows).length
  return { lights, unseen }
}

// 困りごとごとの件数。指標が 2 つ付いた相談は、両方に数える
export function countByIndicator(lights: readonly Light[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const l of lights) for (const code of l.codes) counts[code] = (counts[code] ?? 0) + 1
  return counts
}

// 画面の一覧。困りごとは、関わった相談の新しい順。code が null の組は、困りごとを出さない分(最後)で、件数には全部伏せる分も入れ、行は日付を出せるものだけにする
export type LightGroup = { code: string | null; count: number; lights: Light[] }
export function groupLights(lights: readonly Light[]): LightGroup[] {
  const groups = new Map<string, LightGroup>()
  const rest: LightGroup = { code: null, count: 0, lights: [] }
  for (const l of [...lights].reverse()) {
    if (l.codes.length === 0) {
      rest.count += 1
      if (!l.withheld) rest.lights.push(l)
    }
    for (const code of l.codes) {
      const g = groups.get(code) ?? { code, count: 0, lights: [] }
      g.count += 1
      g.lights.push(l)
      groups.set(code, g)
    }
  }
  return rest.count > 0 ? [...groups.values(), rest] : [...groups.values()]
}
