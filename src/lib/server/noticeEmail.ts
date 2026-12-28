// 知らせのメールの文面(純粋関数)。相談の中身・相手の名前・団体の名前を入れない(例外: 連絡先のメールと、次の管理者へのメールには、宛先の団体自身の名前だけを入れる)。件名は言語ごとに1つだけ
import type { NoticeKind } from './notifyUser'

export const SUBJECT: Record<string, string> = {
  ja: '明日もsamasama からのお知らせ',
  en: 'A notice from samasama',
  es: 'Un aviso de samasama',
}

const BODY: Record<string, string> = {
  ja: '新しいお知らせがあります。アプリを開いて確かめてください。',
  en: 'You have a new notice. Please open the app to check it.',
  es: 'Tienes un aviso nuevo. Abre la app para verlo.',
}

export const FOOTER: Record<string, string> = {
  ja: 'このメールを止めるときは、アプリの「わたし」→「お知らせの受け取り方」でメールをオフにしてください。',
  en: 'To stop these emails, turn off email in Me → Notifications in the app.',
  es: 'Para dejar de recibir estos correos, desactiva el correo en Yo → Avisos dentro de la app.',
}

// 支援団体の連絡先のメール(部署の代表アドレスなど、#229)に送るときの文。アプリを使っていない職員が読むこともあるので、
// 何のサービスかと、どの団体あてか(宛先の団体自身の名前)、メンバーに伝えてほしいことを書く。
// 「わたし」の設定では止まらないので、止め方は団体のページの連絡先を消すこと。管理者が分からない人のために、お問い合わせも書く
export type ContactOf = { id: string; name: string }
const CONTACT_BODY: Record<string, (name: string) => string> = {
  ja: (name) => `「明日もsamasama」は、困りごとの相談を支援団体などにつなぐサービスです。\n登録されている「${name}」に、新しいお知らせがあります。「${name}」でこのサービスを使っている方に、このメールを転送するなどしてお伝えください。お知らせは、次のページにログインして確かめられます。`,
  en: (name) => `samasama is a service that puts people who need help in touch with support organizations and others.\nThere is a new notice for ${name}, which is registered with samasama. Please forward this email to the people at ${name} who use the service. They can sign in on this page to check it.`,
  es: (name) => `samasama es un servicio para quienes piden ayuda: los pone en contacto con organizaciones de apoyo y otras entidades.\nHay un aviso nuevo para ${name}, que está registrada en samasama. Por favor, reenvíe este correo a las personas de ${name} que usan el servicio. Pueden entrar en esta página para verlo.`,
}
export const CONTACT_FOOTER: Record<string, { stop: (name: string) => string; ask: string }> = {
  ja: {
    stop: (name) => `このメールは、「${name}」の連絡先として登録されたアドレスに送っています。止めたいときは、「明日もsamasama」で「${name}」の管理者になっている方に、次のページで連絡先のメールアドレスを消すよう伝えてください。`,
    ask: '管理者が分からないときは、お問い合わせのページから運営にご連絡ください。',
  },
  en: {
    stop: (name) => `This email is sent to the address registered as the contact for ${name}. To stop these emails, ask the person who manages ${name} on samasama to delete this email address on the page below.`,
    ask: 'If you do not know who that is, please contact the team running samasama on this page.',
  },
  es: {
    stop: (name) => `Este correo se envía a la dirección registrada como contacto de ${name}. Para dejar de recibirlo, pida a la persona que administra ${name} en samasama que borre esta dirección de correo en la página siguiente.`,
    ask: 'Si no sabe quién es esa persona, escriba al equipo de samasama desde esta página.',
  },
}

// contactOf: 連絡先のメールに送るときの、その団体
function footerFor(l: string, origin: string, contactOf?: ContactOf): string {
  if (!contactOf) return FOOTER[l]
  const { stop, ask } = CONTACT_FOOTER[l]
  return `${stop(contactOf.name)}\n${origin}${localePath(l, `/support/org/${contactOf.id}`)}\n\n${ask}\n${origin}${localePath(l, '/contact')}`
}

export function buildNoticeEmail(locale: string, kind: NoticeKind, origin: string, contactOf?: ContactOf): { subject: string; text: string } {
  const l = locale in SUBJECT ? locale : 'ja'
  // 種類によって変えるのは開く先だけ(中身が分かる言葉を入れない)
  const path = kind === 'NEW_OFFER' || kind === 'RESOLVE_REPORTED' ? '/home' : kind === 'NEW_MESSAGE' ? '/talk' : '/support'
  return { subject: SUBJECT[l], text: `${contactOf ? CONTACT_BODY[l](contactOf.name) : BODY[l]}\n\n${origin}${localePath(l, path)}\n\n${footerFor(l, origin, contactOf)}\n` }
}

export const localePath = (locale: string, path: string) => (locale === 'ja' ? path : `/${locale}${path}`)

// ---------------------------------------------------------------------------
// ただ 1 人の管理者が退会し、次の管理者に選ばれた人へ(#224)。役割が変わる知らせなので、メールをオフにしていても送る。
// 選ばれたことを聞いていない人もいるので、本人が入っている団体の名前と、管理者ができることを書く。退会した人の名前は書かない
// ---------------------------------------------------------------------------
const NEW_OWNER: Record<string, { body: (name: string) => string; footer: string }> = {
  ja: {
    body: (name) => `「${name}」の管理者が「明日もsamasama」を退会したため、あなたが次の管理者になりました。\n管理者は、次のページで、メンバーを招いたり、登録の内容を直したりできます。ログインして、登録の内容を確かめてください。`,
    footer: 'このお知らせは、メールのお知らせをオフにしている方にもお送りしています。',
  },
  en: {
    body: (name) => `The admin of ${name} has left samasama, so you are now its admin.\nOn the page below, admins can invite members and update the registered details. Please sign in and check that the details are correct.`,
    footer: 'We send this notice even if you have turned off email notifications.',
  },
  es: {
    body: (name) => `La persona que administraba ${name} se dio de baja de samasama, así que ahora la administras tú.\nEn la página siguiente puedes invitar a miembros y actualizar los datos registrados. Entra y comprueba que los datos sean correctos.`,
    footer: 'Enviamos este aviso aunque hayas desactivado los avisos por correo.',
  },
}

export function buildNewOwnerEmail(locale: string, organization: { id: string; name: string }, origin: string): { subject: string; text: string } {
  const l = locale in NEW_OWNER ? locale : 'ja'
  return { subject: SUBJECT[l], text: `${NEW_OWNER[l].body(organization.name)}\n\n${origin}${localePath(l, `/support/org/${organization.id}`)}\n\n${NEW_OWNER[l].footer}\n` }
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

export function buildNudgeEmail(locale: string, nudge: { caseId: string; displayId: string; coordinatorName: string; organizationId: string }, origin: string, contactOf?: ContactOf): { subject: string; text: string } {
  const l = locale in NUDGE ? locale : 'ja'
  const url = `${origin}${localePath(l, `/support/cases/${nudge.caseId}?face=org:${nudge.organizationId}`)}`
  return { subject: NUDGE[l].subject, text: `${NUDGE[l].body(nudge.coordinatorName, nudge.displayId)}\n\n${url}\n\n${footerFor(l, origin, contactOf)}\n` }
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
  // 認証アプリの登録がまだの人にだけ添える、2段階認証をすると見られる相談の数(全国の数。担当に入るかは書かない)。登録済みの人は 0
  locked: number
}

type MorningText = {
  subject: (n: number) => string
  lead: (label: string) => string
  fresh: (n: number) => string
  region: (n: number) => string
  area: (n: number) => string
  both: (n: number) => string
  waiting: (n: number) => string
  locked: (n: number) => string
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
    locked: (n) => `ほかに、認証アプリで2段階認証をすると見られる相談が、全国で ${n} 件あります。担当の相談かどうかは、2段階認証をしたあとの画面で分かります。`,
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
    locked: (n) => `Other requests nationwide, visible after you verify with an authenticator app: ${n}. Once you verify, the coordinator page shows which ones are assigned to you.`,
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
    locked: (n) => `Otras consultas de todo el país, visibles tras verificar con una app de autenticación: ${n}. Después de verificar, la página de coordinación muestra cuáles están asignadas a tu organización.`,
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
  const locked = Math.max(...shown.map((s) => s.locked))
  return { subject: m.subject(Math.max(...shown.map((s) => s.fresh.total))), text: `${blocks.join('\n\n----\n\n')}\n\n${locked > 0 ? `${m.locked(locked)}\n\n` : ''}${m.footer}\n` }
}

// ---------------------------------------------------------------------------
// ログインのメールアドレスの変更(#241)。ほかのログインの方法でログインし直した人の分だけ、アプリが送る。ほかの人の分は Auth が送る
// (ops/supabase-auth/staging/supabase/templates の email-change-code.html・email-changed-notification.html と同じ文)。
// 知らせのほうには、新しいアドレスを書かない(今のアドレスのメールを、ほかの人が見ていることがある)
// ---------------------------------------------------------------------------
const EMAIL_CHANGE_CODE: Record<string, { subject: string; body: (code: string) => string }> = {
  ja: {
    subject: '明日もsamasama のメールアドレス変更のコード',
    body: (code) => `明日もsamasama のログインに使うメールアドレスを、このアドレスに変えるためのコードです。\n\n${code}\n\n10分間だけ使えます。心当たりがなければ、このメールは捨ててください。アドレスは変わりません。`,
  },
  en: {
    subject: 'Code to change your samasama email',
    body: (code) => `This is your code to change your samasama sign-in email to this address.\n\n${code}\n\nIt expires in 10 minutes. If you did not request it, you can ignore this email and nothing will change.`,
  },
  es: {
    subject: 'Código para cambiar tu correo de samasama',
    body: (code) => `Este es tu código para cambiar a esta dirección el correo con el que entras en samasama.\n\n${code}\n\nCaduca en 10 minutos. Si no lo pediste, puedes ignorar este correo y no cambiará nada.`,
  },
}

export function buildEmailChangeCodeEmail(locale: string, code: string): { subject: string; text: string } {
  const m = EMAIL_CHANGE_CODE[locale in EMAIL_CHANGE_CODE ? locale : 'ja']
  return { subject: m.subject, text: `${m.body(code)}\n` }
}

const EMAIL_CHANGED: Record<string, { subject: string; body: string }> = {
  ja: {
    subject: '明日もsamasama のメールアドレスが変わりました',
    body: '明日もsamasama のログインに使うメールアドレスが、別のアドレスに変わりました。これからは、このアドレスにログインのコードは届きません。\n\n心当たりがない場合は、次のページから運営にお知らせください。',
  },
  en: {
    subject: 'Your samasama sign-in email was changed',
    body: 'The email you use to sign in to samasama has been changed to a different address. Sign-in codes will no longer be sent here.\n\nIf you did not make this change, please contact us on this page.',
  },
  es: {
    subject: 'Tu correo de samasama ha cambiado',
    body: 'El correo con el que entras en samasama se cambió a otra dirección. Los códigos para entrar ya no llegarán aquí.\n\nSi no hiciste este cambio, avísanos desde esta página.',
  },
}

export function buildEmailChangedEmail(locale: string, origin: string): { subject: string; text: string } {
  const l = locale in EMAIL_CHANGED ? locale : 'ja'
  return { subject: EMAIL_CHANGED[l].subject, text: `${EMAIL_CHANGED[l].body}\n${origin}${localePath(l, '/contact')}\n` }
}
