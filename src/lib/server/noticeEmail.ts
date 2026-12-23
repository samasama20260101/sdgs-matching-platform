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

// 支援団体の連絡先のメール(部署の代表アドレスなど、#229)に送るときの文。アプリを使っていない職員が読むこともあるので、
// 何のサービスかと、メンバーに伝えてほしいことを書く。「わたし」の設定では止まらないので、止め方は団体のページの連絡先を消すこと
const CONTACT_BODY: Record<string, string> = {
  ja: '「明日もsamasama」は、困りごとの相談を支援団体などにつなぐサービスです。\n支援団体に、新しいお知らせがあります。このサービスを使っているメンバーの方に、このメールをお伝えください。お知らせは、次のページにログインして確かめられます。',
  en: 'samasama is a service that connects people seeking help with support organizations.\nYour support organization has a new notice. Please pass this email on to the members who use the service. They can sign in on this page to check it.',
  es: 'samasama es un servicio que conecta a quienes piden ayuda con organizaciones de apoyo.\nTu organización de apoyo tiene un aviso nuevo. Pasa este correo a los miembros que usan el servicio. Pueden entrar en esta página para verlo.',
}
const CONTACT_FOOTER: Record<string, string> = {
  ja: 'このメールは、支援団体の連絡先に登録されたアドレスに送っています。止めたいときは、「明日もsamasama」で支援団体の管理者になっている方に、次のページで連絡先のメールアドレスを消すよう伝えてください。',
  en: 'This email is sent to the address registered as the contact of the support organization. To stop these emails, ask a manager of the support organization on samasama to delete the contact email on this page.',
  es: 'Este correo se envía a la dirección registrada como contacto de la organización de apoyo. Para dejar de recibirlo, pide a una persona responsable de la organización en samasama que borre el correo de contacto en esta página.',
}

// contactOf: 連絡先のメールに送るときの、その団体の番号
function footerFor(l: string, origin: string, contactOf?: string): string {
  return contactOf ? `${CONTACT_FOOTER[l]}\n${origin}${localePath(l, `/support/org/${contactOf}`)}` : FOOTER[l]
}

export function buildNoticeEmail(locale: string, kind: NoticeKind, origin: string, contactOf?: string): { subject: string; text: string } {
  const l = locale in SUBJECT ? locale : 'ja'
  // 種類によって変えるのは開く先だけ(中身が分かる言葉を入れない)
  const path = kind === 'NEW_OFFER' || kind === 'RESOLVE_REPORTED' ? '/home' : kind === 'NEW_MESSAGE' ? '/talk' : '/support'
  return { subject: SUBJECT[l], text: `${contactOf ? CONTACT_BODY[l] : BODY[l]}\n\n${origin}${localePath(l, path)}\n\n${footerFor(l, origin, contactOf)}\n` }
}

const localePath = (locale: string, path: string) => (locale === 'ja' ? path : `/${locale}${path}`)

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

export function buildNudgeEmail(locale: string, nudge: { caseId: string; displayId: string; coordinatorName: string; organizationId: string }, origin: string, toContact = false): { subject: string; text: string } {
  const l = locale in NUDGE ? locale : 'ja'
  const url = `${origin}${localePath(l, `/support/cases/${nudge.caseId}?face=org:${nudge.organizationId}`)}`
  return { subject: NUDGE[l].subject, text: `${NUDGE[l].body(nudge.coordinatorName, nudge.displayId)}\n\n${url}\n\n${footerFor(l, origin, toContact ? nudge.organizationId : undefined)}\n` }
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
