// 知らせのメールの文面(純粋関数)。相談の中身・相手の名前・団体の名前を入れない。件名は言語ごとに1つだけ
import type { NoticeKind } from './notifyUser'

const SUBJECT: Record<string, string> = {
  ja: '明日もsamasama からのお知らせ',
  en: 'A notice from samasama',
  es: 'Un aviso de samasama',
}

const BODY: Record<string, string> = {
  ja: '新しいお知らせがあります。アプリを開いて確かめてください。',
  en: 'You have a new notice. Please open the app to check it.',
  es: 'Tienes un aviso nuevo. Abre la app para verlo.',
}

const FOOTER: Record<string, string> = {
  ja: 'このメールを止めるときは、アプリの「わたし」→「お知らせの受け取り方」でメールをオフにしてください。',
  en: 'To stop these emails, turn off email in Me → Notifications in the app.',
  es: 'Para dejar de recibir estos correos, desactiva el correo en Yo → Avisos dentro de la app.',
}

export function buildNoticeEmail(locale: string, kind: NoticeKind, origin: string): { subject: string; text: string } {
  const l = locale in SUBJECT ? locale : 'ja'
  // 種類によって変えるのは開く先だけ(中身が分かる言葉を入れない)
  const path = kind === 'NEW_OFFER' || kind === 'RESOLVE_REPORTED' ? '/home' : kind === 'NEW_MESSAGE' ? '/talk' : '/support'
  const prefix = l === 'ja' ? '' : `/${l}`
  return { subject: SUBJECT[l], text: `${BODY[l]}\n\n${origin}${prefix}${path}\n\n${FOOTER[l]}\n` }
}

const localePath = (locale: string, path: string) => (locale === 'ja' ? path : `/${locale}${path}`)

// ---------------------------------------------------------------------------
// ただ 1 人の管理者が退会し、次の管理者に選ばれた人へ(#224)。役割が変わる知らせなので、メールをオフにしていても送る。
// 退会した人の名前も、団体の名前も書かない
// ---------------------------------------------------------------------------
const NEW_OWNER: Record<string, { body: string; footer: string }> = {
  ja: {
    body: 'あなたが所属する支援団体か会社・地域の管理者が退会し、あなたが次の管理者になりました。アプリを開いて確かめてください。',
    footer: 'このお知らせは、メールをオフにしている方にもお送りしています。',
  },
  en: {
    body: 'The manager of a support organization, company or community you belong to has left samasama, and you are now its manager. Please open the app to check it.',
    footer: 'We send this notice even if you have turned email off.',
  },
  es: {
    body: 'La persona que administraba una organización de apoyo, empresa o comunidad de la que formas parte se dio de baja, y ahora la administras tú. Abre la app para verlo.',
    footer: 'Enviamos este aviso aunque tengas el correo desactivado.',
  },
}

export function buildNewOwnerEmail(locale: string, origin: string): { subject: string; text: string } {
  const l = locale in NEW_OWNER ? locale : 'ja'
  return { subject: SUBJECT[l], text: `${NEW_OWNER[l].body}\n\n${origin}${localePath(l, '/home')}\n\n${NEW_OWNER[l].footer}\n` }
}

// ---------------------------------------------------------------------------
// コーディネーターからの声かけ(#212)。支援団体のメンバー宛てなので、相談の番号とコーディネーターの団体名は書く。相談の内容は書かない
// ---------------------------------------------------------------------------
const NUDGE: Record<string, { subject: string; body: (name: string, displayId: string) => string }> = {
  ja: {
    subject: '【明日もsamasama】相談の紹介が届きました',
    body: (name, id) => `申し出のない相談を支援団体につなぐコーディネーターの${name}から、相談 ${id} を見てほしいと声がかかりました。内容は「明日もsamasama」で確かめてください。`,
  },
  en: {
    subject: '[samasama] A coordinator would like you to look at a request',
    body: (name, id) => `${name}, a coordinator who connects unanswered requests with support organizations, would like you to look at request ${id}. Please open samasama to see the details.`,
  },
  es: {
    subject: '[samasama] Un coordinador quiere que veas una consulta',
    body: (name, id) => `${name}, que conecta las consultas sin respuesta con organizaciones de apoyo, quiere que veas la consulta ${id}. Abre samasama para ver los detalles.`,
  },
}

export function buildNudgeEmail(locale: string, nudge: { caseId: string; displayId: string; coordinatorName: string; organizationId: string }, origin: string): { subject: string; text: string } {
  const l = locale in NUDGE ? locale : 'ja'
  const url = `${origin}${localePath(l, `/support/cases/${nudge.caseId}?face=org:${nudge.organizationId}`)}`
  return { subject: NUDGE[l].subject, text: `${NUDGE[l].body(nudge.coordinatorName, nudge.displayId)}\n\n${url}\n\n${FOOTER[l]}\n` }
}

// ---------------------------------------------------------------------------
// コーディネーターへの朝のメール(#212)。担当ごとに、申し出がまだない相談の件数だけを書く。相談の題・番号は書かない
// ---------------------------------------------------------------------------
export type MorningSection = {
  organizationId: string
  // チームの名前。団体全体の担当なら団体の名前
  label: string
  // 社会課題の担当があるか(市区町村は地域だけなので、内訳を書かない)
  breakdown: boolean
  fresh: { total: number; region: number; area: number; both: number }
  // 前からの分と合わせた、申し出を待っている担当の相談
  waiting: number
}

type MorningText = {
  subject: (n: number) => string
  lead: (label: string) => string
  fresh: (n: number) => string
  region: (n: number) => string
  area: (n: number) => string
  both: (n: number) => string
  waiting: (n: number) => string
  footer: string
}

const MORNING: Record<string, MorningText> = {
  ja: {
    subject: (n) => `【明日もsamasama】申し出がまだない相談が、新しく ${n} 件あります`,
    lead: (label) => `${label}の担当で、支え手からの申し出がまだない相談です。`,
    fresh: (n) => `新しく加わった相談 ${n} 件`,
    region: (n) => `・担当の地域の相談 ${n} 件`,
    area: (n) => `・担当の社会課題の相談 ${n} 件`,
    both: (n) => `・地域と社会課題の両方に当てはまる相談 ${n} 件(上の 2 つにも含みます)`,
    waiting: (n) => `前からの分と合わせて、申し出を待っている相談は ${n} 件です。`,
    footer: 'このメールを止めるときは、コーディネーターの画面の「設定」でオフにしてください。',
  },
  en: {
    subject: (n) => `[samasama] New requests without an offer: ${n}`,
    lead: (label) => `Requests assigned to ${label} that have no offer yet.`,
    fresh: (n) => `New requests: ${n}`,
    region: (n) => `- In your area: ${n}`,
    area: (n) => `- On your social issues: ${n}`,
    both: (n) => `- Matching both (also counted above): ${n}`,
    waiting: (n) => `Including earlier ones, requests waiting for an offer: ${n}`,
    footer: 'To stop these emails, turn them off under Settings on the coordinator page.',
  },
  es: {
    subject: (n) => `[samasama] Consultas nuevas sin ofrecimiento: ${n}`,
    lead: (label) => `Consultas asignadas a ${label} que aún no tienen ofrecimientos.`,
    fresh: (n) => `Consultas nuevas: ${n}`,
    region: (n) => `- De tu zona: ${n}`,
    area: (n) => `- De tus temas sociales: ${n}`,
    both: (n) => `- De ambos (también incluidas arriba): ${n}`,
    waiting: (n) => `Con las anteriores, consultas que esperan un ofrecimiento: ${n}`,
    footer: 'Para dejar de recibir estos correos, desactívalos en Ajustes, en la página de coordinación.',
  },
}

export function buildCoordinatorMorningEmail(locale: string, sections: readonly MorningSection[], origin: string): { subject: string; text: string } | null {
  const shown = sections.filter((s) => s.fresh.total > 0)
  if (shown.length === 0) return null
  const l = locale in MORNING ? locale : 'ja'
  const m = MORNING[l]
  const blocks = shown.map((s) => [
    m.lead(s.label),
    '',
    m.fresh(s.fresh.total),
    ...(s.breakdown ? [m.region(s.fresh.region), m.area(s.fresh.area), m.both(s.fresh.both)] : []),
    '',
    m.waiting(s.waiting),
    '',
    `${origin}${localePath(l, `/support/coordinator?face=org:${s.organizationId}`)}`,
  ].join('\n'))
  // 2 つ以上のチームに入っている人は、同じ相談を 2 度数えることがあるので、件名には一番多い担当の件数を書く
  return { subject: m.subject(Math.max(...shown.map((s) => s.fresh.total))), text: `${blocks.join('\n\n----\n\n')}\n\n${m.footer}\n` }
}
