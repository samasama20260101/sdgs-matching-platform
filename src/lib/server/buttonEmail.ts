// ボタンのあるメール(#241): 支え手への返事のリマインド・合う相談の件数・お知らせのメール。文章だけの版(text)と、見た目を付けた版(html)を同じ文から作る(純粋関数)。
// 件名は、ほかの知らせと同じ 1 つだけ(プライバシーポリシー 第6条の表に書いてある)。
// リマインドと合う相談のメールには件数だけを書き、相談の題・中身・番号・相手の名前を書かない
import type { NewsMailAudience } from '@/lib/domain/newsMail'
import type { ReplyCounts } from '@/lib/domain/replyReminder'
import { CONTACT_FOOTER, FOOTER, localePath, SUBJECT, type ContactOf } from './noticeEmail'

export type ButtonEmail = { subject: string; text: string; html: string }

type Part =
  | { kind: 'title' | 'text' | 'body' | 'note'; text: string }
  | { kind: 'button'; label: string; url: string }

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const lines = (s: string) => escapeHtml(s).replace(/\n/g, '<br>')
// お知らせの本文の小見出し(行頭の「## 」。docs/news_section_design.md §2.5)
const HEADING = /^## +(.*)$/gm

function partHtml(p: Part): string {
  switch (p.kind) {
    case 'title': return `<p style="margin:0 0 16px;font-weight:600">${lines(p.text)}</p>`
    case 'text': return `<p style="margin:0 0 16px">${lines(p.text)}</p>`
    case 'body': return `<p style="margin:0 0 16px">${escapeHtml(p.text).replace(HEADING, '<b>$1</b>').replace(/\n/g, '<br>')}</p>`
    case 'button': return `<p style="margin:0 0 16px"><a href="${escapeHtml(p.url)}" style="display:block;border-radius:8px;background:#062F5E;color:#FFFFFF;font-weight:600;text-decoration:none;text-align:center;padding:12px 16px">${escapeHtml(p.label)}</a></p>`
    case 'note': return `<p style="margin:0 0 8px;font-size:12px;color:#4B5B6E">${lines(p.text)}</p>`
  }
}

function render(locale: string, parts: readonly Part[], notes: readonly string[]): ButtonEmail {
  const body = parts.map((p) => (p.kind === 'button' ? `${p.label}\n${p.url}` : p.kind === 'body' ? p.text.replace(HEADING, '■ $1') : p.text)).join('\n\n')
  return {
    subject: SUBJECT[locale],
    text: `${body}\n\n----\n${notes.join('\n\n')}\n`,
    html: `<!doctype html><html lang="${locale}"><body style="margin:0;background:#FFFFFF"><div style="max-width:560px;margin:0 auto;padding:24px;color:#081428;font-family:'Hiragino Sans','Yu Gothic',Meiryo,sans-serif;font-size:14px;line-height:1.8">${parts.map(partHtml).join('')}<div style="border-top:1px solid #D5E0EA;padding-top:16px">${notes.map((text) => partHtml({ kind: 'note', text })).join('')}</div></div></body></html>`,
  }
}

const known = (locale: string) => (locale in SUBJECT ? locale : 'ja')

// ---------------------------------------------------------------------------
// 返事のリマインド
// ---------------------------------------------------------------------------
type ReplyText = {
  waiting: (n: number) => string
  // 待っている相談のうち、3 営業日を過ぎたものの件数
  overdue: (overdue: number, waiting: number) => string
  guide: string
  button: string
  tip: string
  daily: string
  // 団体の連絡先のメール。何のサービスか・していただくこと・返事を書く人への一言
  service: string
  forward: (name: string) => string
  contactButton: string
  contactTip: string
}

const REPLY: Record<string, ReplyText> = {
  ja: {
    waiting: (n) => `あなたの返事を待っている相談が${n}件あります。`,
    overdue: (m, n) => (m < n ? `そのうち${m}件は、返事の目安の3営業日を過ぎています。` : `${n > 1 ? `${n}件とも、` : ''}返事の目安の3営業日を過ぎています。`),
    guide: '返事の目安は、3営業日以内です。',
    button: 'アプリで返事を書く',
    tip: 'すぐに答えられないときは、いつごろ答えられるかだけでも伝えてください。',
    daily: '3営業日を過ぎても返事をしていない相談がある間、このメールは1日1回届きます。土日・祝日と年末年始(12月29日〜1月3日)は届きません。',
    service: '「明日もsamasama」は、困りごとの相談を支援団体などにつなぐサービスです。',
    forward: (name) => `「${name}」でこのサービスを使っている方に、このメールを転送するなどしてお伝えください。`,
    contactTip: '返事を書く方へ: すぐに答えられないときは、いつごろ答えられるかだけでも、相談者に伝えてください。',
    contactButton: 'ログインして返事を書く',
  },
  en: {
    waiting: (n) => (n === 1 ? '1 request is waiting for your reply.' : `${n} requests are waiting for your reply.`),
    overdue: (m, n) => (m < n ? `${m} of them ${m === 1 ? 'has' : 'have'} been waiting longer than 3 business days, our guideline for replying.` : `${n > 2 ? 'All of them have' : n === 2 ? 'Both have' : 'It has'} been waiting longer than 3 business days, our guideline for replying.`),
    guide: 'Please try to reply within 3 business days.',
    button: 'Write a reply in the app',
    tip: 'If you cannot answer right away, it is fine to just say when you expect to reply.',
    daily: 'This email is sent once a day as long as any request has been waiting for a reply for more than 3 business days. It is not sent on weekends or Japanese public holidays, or from December 29 to January 3.',
    service: 'samasama is a service that puts people who need help in touch with support organizations and others.',
    forward: (name) => `Please forward this email to the people at ${name} who use the service.`,
    contactTip: 'For the person replying: if you cannot answer right away, it is fine to just tell the requester when you expect to reply.',
    contactButton: 'Sign in and reply',
  },
  es: {
    waiting: (n) => (n === 1 ? '1 consulta espera tu respuesta.' : `${n} consultas esperan tu respuesta.`),
    overdue: (m, n) => (m < n ? `${m} de ellas ${m === 1 ? 'lleva' : 'llevan'} esperando más de 3 días hábiles, el plazo orientativo para responder.` : `${n > 1 ? 'Todas llevan' : 'Lleva'} esperando más de 3 días hábiles, el plazo orientativo para responder.`),
    guide: 'Procura responder en un plazo de 3 días hábiles.',
    button: 'Escribir una respuesta en la app',
    tip: 'Si no puedes responder enseguida, basta con decir cuándo crees que podrás hacerlo.',
    daily: 'Mientras haya consultas que lleven más de 3 días hábiles esperando respuesta, este correo llega una vez al día. No se envía los fines de semana ni los festivos de Japón, ni tampoco del 29 de diciembre al 3 de enero.',
    service: 'samasama es un servicio para quienes piden ayuda: los pone en contacto con organizaciones de apoyo y otras entidades.',
    forward: (name) => `Por favor, reenvíe este correo a las personas de ${name} que usan el servicio.`,
    contactTip: 'Para quien responda: si no puede hacerlo enseguida, basta con indicar cuándo cree que podrá responder a la persona que hizo la consulta.',
    contactButton: 'Entrar y responder',
  },
}

// 連絡先のメールの件数の文(「あなたの」を使わない)
const CONTACT_WAITING: Record<string, (name: string, n: number) => string> = {
  ja: (name, n) => `このサービスに登録されている「${name}」の返事を待っている相談が、${n}件あります。`,
  en: (name, n) => (n === 1 ? `1 request is waiting for a reply from ${name}, which is registered with samasama.` : `${n} requests are waiting for a reply from ${name}, which is registered with samasama.`),
  es: (name, n) => (n === 1 ? `1 consulta espera una respuesta de ${name}, organización registrada en samasama.` : `${n} consultas esperan una respuesta de ${name}, organización registrada en samasama.`),
}

// contactOf: 支援団体の連絡先のメールに送るときの、その団体
export function buildReplyReminderEmail(locale: string, counts: ReplyCounts, origin: string, contactOf?: ContactOf): ButtonEmail {
  const l = known(locale)
  const m = REPLY[l]
  const join = l === 'ja' ? '' : ' '
  const rest = counts.overdue > 0 ? m.overdue(counts.overdue, counts.waiting) : m.guide
  const url = `${origin}${localePath(l, '/support')}`
  if (!contactOf) {
    return render(l, [
      { kind: 'text', text: `${m.waiting(counts.waiting)}${join}${rest}` },
      { kind: 'button', label: m.button, url },
      { kind: 'text', text: m.tip },
    ], [...(counts.overdue > 0 ? [m.daily] : []), FOOTER[l]])
  }
  const { stop, ask } = CONTACT_FOOTER[l]
  return render(l, [
    { kind: 'text', text: m.service },
    { kind: 'text', text: `${CONTACT_WAITING[l](contactOf.name, counts.waiting)}${join}${rest}` },
    { kind: 'text', text: m.forward(contactOf.name) },
    { kind: 'button', label: m.contactButton, url },
    { kind: 'text', text: m.contactTip },
  ], [
    ...(counts.overdue > 0 ? [m.daily] : []),
    `${stop(contactOf.name)}\n${origin}${localePath(l, `/support/org/${contactOf.id}`)}`,
    `${ask}\n${origin}${localePath(l, '/contact')}`,
  ])
}

// ---------------------------------------------------------------------------
// 合う相談の件数(朝 8 時)。分野・地域・緊急かどうかも書かない
// ---------------------------------------------------------------------------
const MATCH: Record<string, { fresh: (n: number) => string; button: string; stop: string }> = {
  ja: {
    fresh: (n) => `あなたに合う新しい相談が${n}件あります。`,
    button: '相談の一覧を見る',
    stop: 'このメールの配信を停止するには、アプリの「マイページ」→「通知設定」で「あなたに合う相談」をオフにしてください。',
  },
  en: {
    fresh: (n) => (n === 1 ? 'There is 1 new request that matches you.' : `There are ${n} new requests that match you.`),
    button: 'See the list of requests',
    stop: 'To stop these emails, turn off “Requests for you” in My page → Notifications in the app.',
  },
  es: {
    fresh: (n) => (n === 1 ? 'Hay 1 consulta nueva que coincide contigo.' : `Hay ${n} consultas nuevas que coinciden contigo.`),
    button: 'Ver la lista de consultas',
    stop: 'Para dejar de recibir estos correos, desactiva «Consultas para ti» en Mi página → Avisos dentro de la app.',
  },
}

export function buildMatchEmail(locale: string, count: number, origin: string): ButtonEmail {
  const l = known(locale)
  const m = MATCH[l]
  return render(l, [{ kind: 'text', text: m.fresh(count) }, { kind: 'button', label: m.button, url: `${origin}${localePath(l, '/support/find')}` }], [m.stop])
}

// ---------------------------------------------------------------------------
// お知らせのメール。題と本文は運営が書いたとおり(日本語だけ)。規約の変更では「変更内容と施行日をメールで知らせる」と約束しているので、本文は省かずに全部書く
// ---------------------------------------------------------------------------
// 全員に送るときの、最後の一文(受け取りをオフにしている人に、届いた訳を伝える)
export const NEWS_TO_ALL: Record<string, string> = {
  ja: '大切なお知らせのため、メール通知をオフにしている方にもお送りしています。',
  en: 'Because this notice is important, we are also sending it to people who have turned off email notifications.',
  es: 'Como este aviso es importante, también lo enviamos a quienes han desactivado los avisos por correo.',
}
const NEWS: Record<string, { button: string; japanese: string | null }> = {
  ja: { button: 'お知らせを読む', japanese: null },
  en: { button: 'Read the notice', japanese: 'This notice is written in Japanese.' },
  es: { button: 'Leer el aviso', japanese: 'Este aviso está escrito en japonés.' },
}

export function buildNewsEmail(locale: string, post: { id: string; title: string; body: string }, audience: NewsMailAudience, origin: string): ButtonEmail {
  const l = known(locale)
  const m = NEWS[l]
  return render(l, [
    ...(m.japanese ? [{ kind: 'text' as const, text: m.japanese }] : []),
    { kind: 'title', text: post.title },
    ...(post.body ? [{ kind: 'body' as const, text: post.body }] : []),
    { kind: 'button', label: m.button, url: `${origin}${localePath(l, `/news/${post.id}`)}` },
  ], [audience === 'ALL' ? NEWS_TO_ALL[l] : FOOTER[l]])
}
