// 「探す」の絞り込みと、「もっと見る」で開いた件数を URL に置く形。相談を開いて「戻る」と、同じ一覧に戻れるように。
// 置くのは決まった選択肢と件数だけで、どの値も一覧にない物は読まない。自由に書いた言葉・立場(団体の id)・相談の番号は置かない
// (URL は端末の履歴やサーバーの記録に残る)
import { AREA_GOALS, type AreaSubject } from './supportAreas'

export const INVOLVEMENTS = ['notOffered', 'mine', 'all'] as const
export type Involvement = (typeof INVOLVEMENTS)[number]
export type FindTab = 'cases' | 'recruitments'

// shown: 一覧に出していた件数(0 = 最初の分だけ)
export type FindQuery = { tab: FindTab; subject: AreaSubject | null; category: number | null; localOnly: boolean; involvement: Involvement; shown: number }

// 戻ったときに読み直す件数の上限(1 回に 50 件ずつ読むので、10 回まで)
export const SHOWN_MAX = 500

type Params = { get: (name: string) => string | null }

// subjects: いまの立場で選べる、相談した人の種類。選べない種類は「すべて」として読む
export function parseFindQuery(params: Params, subjects: readonly AreaSubject[]): FindQuery {
  const subject = subjects.find((s) => s === params.get('subject')) ?? null
  const category = Number(params.get('category'))
  const shown = Number(params.get('shown'))
  return {
    tab: params.get('tab') === 'recruitments' ? 'recruitments' : 'cases',
    subject,
    category: subject && AREA_GOALS[subject].includes(category) ? category : null,
    localOnly: params.get('local') === '1',
    involvement: INVOLVEMENTS.find((v) => v === params.get('involvement')) ?? 'notOffered',
    shown: Number.isInteger(shown) && shown > 0 ? Math.min(shown, SHOWN_MAX) : 0,
  }
}

// 初めの値は書かない(何も選んでいなければ /support/find のまま)
export function findQueryText(q: FindQuery): string {
  const params = new URLSearchParams()
  if (q.tab !== 'cases') params.set('tab', q.tab)
  if (q.subject) params.set('subject', q.subject)
  if (q.subject && q.category) params.set('category', String(q.category))
  if (q.localOnly) params.set('local', '1')
  if (q.involvement !== 'notOffered') params.set('involvement', q.involvement)
  if (q.shown > 0) params.set('shown', String(q.shown))
  const text = params.toString()
  return text ? `?${text}` : ''
}
