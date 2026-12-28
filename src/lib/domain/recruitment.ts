// 手伝いの募集と応募の決まり(純粋関数、#242。支え手向け利用規約 第5条・第5条の2)。画面と API で同じ物を使う。
// 値の範囲と、応募・確定できるかの決まりは、DB(migrations/v2_45・v2_46)でも同じ形で守る。どちらかを変えるときは両方を直す
export const RECRUITMENT_TITLE_MAX = 60
export const RECRUITMENT_BODY_MAX = 1000
export const RECRUITMENT_PLACE_MAX = 200
export const RECRUITMENT_PAYMENT_MAX = 200
export const RECRUITMENT_CAPACITY_MAX = 100
export const APPLICATION_NOTE_MAX = 500
export const STOP_REASON_MAX = 500
// 手伝いの日は、今日からこの日数のうちに限る
export const RECRUITMENT_DAYS_AHEAD = 365

export type RecruitmentDateKind = 'DAY' | 'UNTIL'
export type RecruitmentInput = {
  title: string
  body: string
  // DAY = その日の手伝い / UNTIL = その日までに行う手伝い(離れた場所からの作業など)
  dateKind: RecruitmentDateKind
  // 'YYYY-MM-DD'・'HH:MM'(日本時間)
  heldOn: string
  startsAt: string | null
  endsAt: string | null
  capacity: number
  applyBy: string
  regionCode: string | null
  place: string | null
  remoteOk: boolean
  // 交通費や謝礼の内容と金額。null は支払いなし
  payment: string | null
  insurance: 'COVERED' | 'NONE'
}
export const RECRUITMENT_FIELDS = ['title', 'body', 'dateKind', 'heldOn', 'time', 'capacity', 'applyBy', 'regionCode', 'place', 'payment', 'insurance'] as const
export type RecruitmentField = (typeof RECRUITMENT_FIELDS)[number]

const PREFECTURE = /^JP-(0[1-9]|[1-3]\d|4[0-7])$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

// 人が書いた文を整える。1 行の欄は改行も空白にする。長さは文字の数(DB の char_length と同じ)で数える
export function cleanText(v: unknown, max: number, lines: boolean): string | null {
  if (typeof v !== 'string') return null
  const shown = v.replace(/\r\n?/g, '\n').replace(lines ? /[^\P{Cc}\n\t]/gu : /\p{Cc}+/gu, lines ? '' : ' ').trim()
  return shown !== '' && [...shown].length <= max ? shown : null
}

// kept: 編集のときの、今の締め切り。過ぎた締め切りでも、変えずに人数だけを直せるようにする
export function parseRecruitment(raw: unknown, today: string, kept?: { applyBy: string }): { ok: true; value: RecruitmentInput } | { ok: false; fields: RecruitmentField[] } {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const wrong = new Set<RecruitmentField>()
  const need = <T>(field: RecruitmentField, value: T | null, fallback: T): T => {
    if (value === null) wrong.add(field)
    return value ?? fallback
  }
  const remoteOk = v.remoteOk === true
  const dateKind = need<RecruitmentDateKind>('dateKind', v.dateKind === 'DAY' || v.dateKind === 'UNTIL' ? v.dateKind : null, 'DAY')
  const heldOn = need('heldOn', isDay(v.heldOn) && v.heldOn >= today && v.heldOn <= addDays(today, RECRUITMENT_DAYS_AHEAD) ? v.heldOn : null, '')
  const applyBy = need('applyBy', isDay(v.applyBy) && (v.applyBy >= today || v.applyBy === kept?.applyBy) && (heldOn === '' || v.applyBy <= heldOn) ? v.applyBy : null, '')
  const startsAt = dateKind === 'DAY' ? v.startsAt : null
  const endsAt = dateKind === 'DAY' ? v.endsAt : null
  if (dateKind === 'DAY' && !(typeof startsAt === 'string' && typeof endsAt === 'string' && TIME.test(startsAt) && TIME.test(endsAt) && startsAt < endsAt)) wrong.add('time')
  const blank = (x: unknown) => x === null || x === undefined || (typeof x === 'string' && x.trim() === '')
  // 離れた場所からできる手伝いでは、都道府県と場所は空でもよい
  const regionCode = remoteOk && blank(v.regionCode) ? null : need('regionCode', typeof v.regionCode === 'string' && PREFECTURE.test(v.regionCode) ? v.regionCode : null, '')
  const place = remoteOk && blank(v.place) ? null : need('place', cleanText(v.place, RECRUITMENT_PLACE_MAX, false), '')
  const value: RecruitmentInput = {
    title: need('title', cleanText(v.title, RECRUITMENT_TITLE_MAX, false), ''),
    body: need('body', cleanText(v.body, RECRUITMENT_BODY_MAX, true), ''),
    dateKind, heldOn, applyBy, startsAt: startsAt as string | null, endsAt: endsAt as string | null,
    capacity: need('capacity', typeof v.capacity === 'number' && Number.isInteger(v.capacity) && v.capacity >= 1 && v.capacity <= RECRUITMENT_CAPACITY_MAX ? v.capacity : null, 1),
    regionCode, place, remoteOk,
    // 払うかどうかを必ず答えてもらう: null = 支払いなし。空の文は、払うのに内容を書いていない(第5条の2 3項)
    payment: v.payment === null ? null : need('payment', cleanText(v.payment, RECRUITMENT_PAYMENT_MAX, false), ''),
    insurance: need<RecruitmentInput['insurance']>('insurance', v.insurance === 'COVERED' || v.insurance === 'NONE' ? v.insurance : null, 'NONE'),
  }
  return wrong.size > 0 ? { ok: false, fields: RECRUITMENT_FIELDS.filter((f) => wrong.has(f)) } : { ok: true, value }
}

// 募集の今。中止 > 終わり > 締め切り > 満員 > 募集中 の順で、先に当たった 1 つ。保存しないで、開くたびに決める
export type RecruitmentPhase = 'CANCELLED' | 'FINISHED' | 'CLOSED' | 'FULL' | 'OPEN'
export type RecruitmentStatus = 'OPEN' | 'CLOSED' | 'CANCELLED'
export function recruitmentPhase(r: { status: RecruitmentStatus; heldOn: string; applyBy: string; capacity: number }, taken: number, today: string): RecruitmentPhase {
  if (r.status === 'CANCELLED') return 'CANCELLED'
  if (r.heldOn < today) return 'FINISHED'
  if (r.status === 'CLOSED' || r.applyBy < today) return 'CLOSED'
  return taken >= r.capacity ? 'FULL' : 'OPEN'
}

export type ApplicationStatus = 'APPLIED' | 'WITHDRAWN' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED' | 'ATTENDED' | 'ABSENT'
export type ApplicationCounts = Partial<Record<ApplicationStatus, number>>
// 参加が決まった人数(来た・来なかった人も含む)と、返事を待っている人数
export const takenPlaces = (c: ApplicationCounts): number => (c.CONFIRMED ?? 0) + (c.ATTENDED ?? 0) + (c.ABSENT ?? 0)
export const waitingCount = (c: ApplicationCounts): number => c.APPLIED ?? 0

// 応募した本人に見せる、応募の今
//   WAITING 返事待ち / CONFIRMED 参加が決まった / DECLINED 選ばれなかった / UNANSWERED 返事のないまま終わった / WITHDRAWN 取り下げた
//   ATTENDED 来てくれたと団体が確定し、記録に加わった / ABSENT 来なかったと確定した / REVOKED 運営が手伝いの記録を取り消した
//   LEFT 自分から参加をやめた / REMOVED 団体が参加を取り消した / STOPPED 募集が中止になった / ENDED 応募が取り消しになった(利用停止などで支えられなくなった)
export type ApplicationView = 'WAITING' | 'CONFIRMED' | 'DECLINED' | 'UNANSWERED' | 'WITHDRAWN' | 'ATTENDED' | 'ABSENT' | 'REVOKED' | 'LEFT' | 'REMOVED' | 'STOPPED' | 'ENDED'
export function applicationView(a: { status: ApplicationStatus; cancelledBy: 'PERSON' | 'ORGANIZATION' | 'SYSTEM' | null }, r: { status: RecruitmentStatus; heldOn: string }, today: string, revoked = false): ApplicationView {
  if (a.status === 'APPLIED') return r.heldOn < today ? 'UNANSWERED' : 'WAITING'
  if (a.status === 'ATTENDED' && revoked) return 'REVOKED'
  if (a.status !== 'CANCELLED') return a.status
  if (a.cancelledBy === 'PERSON') return 'LEFT'
  if (r.status === 'CANCELLED') return 'STOPPED'
  return a.cancelledBy === 'ORGANIZATION' ? 'REMOVED' : 'ENDED'
}

// 募集した団体に、応募した人をどこまで見せるか。取り下げた人・見送った人・返事の前に取り消しになった人は出さない。
// 参加が決まったあとに取り消しになった人は、当日の人数が変わったことが分かるように、本名だけを出す
export function applicantShown(a: { status: ApplicationStatus; decidedAt: string | null }): 'ALL' | 'NAME' | 'NONE' {
  if (a.status === 'APPLIED' || a.status === 'CONFIRMED' || a.status === 'ATTENDED' || a.status === 'ABSENT') return 'ALL'
  return a.status === 'CANCELLED' && a.decidedAt !== null ? 'NAME' : 'NONE'
}
// 顔写真は、写しに入れず、今載せている物を見せる(支え手向け利用規約 第1条12項)
export const applicantPhotoShown = (status: ApplicationStatus): boolean => status === 'APPLIED' || status === 'CONFIRMED' || status === 'ATTENDED'

// 団体が「来てくれた・来なかった」を確定できるか。日を決めた手伝いは当日から、期限までの手伝いは参加が決まったあといつでも
export const canSettle = (r: { dateKind: RecruitmentDateKind; heldOn: string }, today: string): boolean => r.dateKind === 'UNTIL' || r.heldOn <= today

// 参加が決まった人と団体のやりとり。OPEN 書ける / READ 読めるだけ(取り消しになった・来なかった) / NONE ない。
// 参加が決まる前・退会した人の応募・90 日の片付けが済んだ募集では、あるかどうかも教えない(DB の refuse_closed_recruitment_message と同じ決まり)
export const RECRUITMENT_MESSAGE_MAX = 2000
export type TalkState = 'OPEN' | 'READ' | 'NONE'
export function talkState(a: { status: ApplicationStatus; decidedAt: string | null; withdrawn: boolean; erased: boolean }): TalkState {
  if (a.withdrawn || a.erased) return 'NONE'
  if (a.status === 'CONFIRMED' || a.status === 'ATTENDED') return 'OPEN'
  return a.status === 'ABSENT' || (a.status === 'CANCELLED' && a.decidedAt !== null) ? 'READ' : 'NONE'
}

// 本人の得意なことと、団体の取り組む社会課題が、1 つでも重なるか("COMPANY:4" の形。supportAreas.ts)
export const matchesSkills = (skillAreas: readonly string[], issueAreas: readonly string[]): boolean => skillAreas.some((a) => issueAreas.includes(a))
