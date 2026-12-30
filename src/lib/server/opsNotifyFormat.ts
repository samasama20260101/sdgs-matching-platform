// 運営への知らせの文面(純粋関数)。Discord は外のサービスなので、載せるものを絞る:
//   - 載せる: 番号・主体(会社・地域はその名前)・緊急/機微/18歳未満の印・分野(大項目)・AI が選んだ指標・入口・言語・国・運営の画面へのリンク
//   - 載せない: 本文・呼び名・都道府県より細かい地域。機微な相談と18歳未満の相談は、指標も載せない(分野まで)
//   - AI で分類できず機微として扱った相談は、そう書き添える(運営が確かめて直せるように。#133)
//   - お問い合わせは、番号・内容の種類(一覧にあるものだけ)・ログインした人からか・運営の画面へのリンクだけ。本文・名前・メールは載せない(#175)
//   - 相談者の書き足しで緊急・機微に上がった相談(#193)は、番号・上がった判定・運営の画面へのリンクだけ。本文(書き足しを含む)は載せない
// 中身はリンク先の運営の画面(2段階認証まで済んだログインだけが開ける)で読む(2026-11-06 岡本さん「URL と相談の類をもう少し細かく」)
import sdgsJa from '../../../messages/ja/sdgs.json'
import { INTAKE_CATEGORIES, NEIGHBOR_CATEGORY } from '@/lib/constants/intakeIndicators'
import { optionsFor, shortTitle, type SubjectType } from '@/lib/domain/intake'
import { knownContactCategory } from '@/lib/domain/contactCategories'
import { COORDINATOR_KIND_JA, type CoordinatorOrgType } from '@/lib/domain/coordinator'
import { ORG_KIND_JA, orgKind } from '@/lib/domain/orgKind'

export type OpsCaseRef = { displayId: string; caseId: string }

export type OpsEvent =
  | (OpsCaseRef & {
      kind: 'NEW_CASE'
      subjectType: SubjectType
      // 会社・地域として相談した相談者の会社・地域の名前(個人の相談では null)
      subjectName: string | null
      urgent: boolean
      sensitive: boolean
      minor: boolean
      // 届けたときに AI で分類できなかった(使えない・時間切れ・壊れた応答)。このときは機微として扱っている
      aiUnavailable?: boolean
      // AI が選んだ指標(分類に使う指標)
      indicators: string[]
      entryChannel: string
      entryCode: string | null
      // 代理の登録をした支援団体の名前
      proxyName: string | null
      locale: string | null
      country: string | null
    })
  | (OpsCaseRef & { kind: 'REFERRAL_CONSENT'; entryName: string; entryPhone: string | null })
  // 相談者の書き足しで判定が上がった相談(#193)。urgent = 緊急でなかった相談が緊急に、sensitive = 機微でなかった相談が機微に。
  // aiUnavailable = 書き足しを AI で分類できなかった(機微に上がったのがそのためなら、運営が確かめて外せるように書き添える)
  | (OpsCaseRef & { kind: 'CASE_RAISED'; urgent: boolean; sensitive: boolean; aiUnavailable: boolean })
  // 相談者が解決のあとに書いた経過に、命・暴力にかかわる言葉があった相談(v2_49)。urgent・sensitive は相談の今の判定で、この言葉では上げない。
  // saved = 経過を保存できた(false は、できなかったか、まだ分からない)
  | (OpsCaseRef & { kind: 'OUTCOME_WORDS'; urgent: boolean; sensitive: boolean; saved: boolean })
  | {
      kind: 'ORG_APPLICATION'
      organizationId: string
      organizationDisplayId: string
      name: string
      orgType: string
      country: string | null
      regionName: string | null
    }
  | { kind: 'UNMATCHED'; cases: OpsCaseRef[] }
  // 代理で登録した支援団体が閉じ、申し出を選べる人がいなくなった相談(#224)。本人にはまだ引き継がれていない
  | { kind: 'PROXY_ORG_CLOSED'; cases: OpsCaseRef[] }
  // 違反で契約を解除した団体が支援していた相談のうち、相談者にメールを送れなかったもの(v2_51)
  | { kind: 'STOP_MAIL_FAILED'; cases: OpsCaseRef[] }
  // コーディネーターの契約の申し込み(#212)。契約の種類・窓口の名前とメールは載せない(運営の画面で見る)
  | { kind: 'COORDINATOR_APPLICATION'; organizationDisplayId: string; name: string; orgType: CoordinatorOrgType; regionName: string | null }
  // コーディネーターが、登録していない団体への連絡を運営に頼んだ(#212)。団体に伝えてよいのは分野と都道府県だけ
  | (OpsCaseRef & { kind: 'COORDINATOR_RECRUIT'; coordinatorName: string; entryName: string; entryPhone: string | null })
  // お問い合わせ。category は送られたままの文字(一覧にないものは名前を出さない)。member = ログインした人から。
  // unchecked = ボットよけの印がないまま、少ない別枠で受けた(#225。運営が機械の送信かを見分ける手がかり)
  | { kind: 'NEW_INQUIRY'; displayId: string; category: string; member: boolean; unchecked?: boolean }

const SUBJECT_LABEL: Record<SubjectType, string> = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域', NATION: '国' }
const LOCALE_LABEL: Record<string, string> = { ja: '日本語', en: '英語', es: 'スペイン語' }
const AREA_LABELS = sdgsJa.area as Record<string, Record<string, string>>
// 指標は1つ 30 字までに縮め、3つまで並べる
const PICKED_MAX_CHARS = 30
// 申し出のない相談の知らせに並べる番号の数
const UNMATCHED_LIST_MAX = 10

export function adminCaseUrl(origin: string, caseId: string): string {
  return `${origin.replace(/\/$/, '')}/admin/cases/${caseId}`
}

export function adminVettingUrl(origin: string, organizationDisplayId: string): string {
  return `${origin.replace(/\/$/, '')}/admin/vetting#${organizationDisplayId}`
}

export function adminCoordinatorsUrl(origin: string): string {
  return `${origin.replace(/\/$/, '')}/admin/coordinators`
}

export function adminInquiriesUrl(origin: string): string {
  return `${origin.replace(/\/$/, '')}/admin/inquiries`
}

// 分野(大項目)の名前。会社・地域は主体ごとの名前、個人と、主体ごとの名前がない番号は個人の大項目の名前。
// 指標のない相談(AI がどれにも当てはめなかった・分類できなかった)は「SDGsの隣のお困りごと」
export function areaLabels(subject: SubjectType, indicators: string[]): string[] {
  const byId = new Map(optionsFor(subject).map((o) => [o.id, o.category]))
  const categories = [...new Set(indicators.map((id) => byId.get(id)).filter((c): c is number => typeof c === 'number'))]
  if (categories.length === 0) return [INTAKE_CATEGORIES[NEIGHBOR_CATEGORY]]
  return categories.map((c) => (subject !== 'PERSON' ? AREA_LABELS[subject]?.[String(c)] : undefined) ?? INTAKE_CATEGORIES[c] ?? String(c))
}

function pickedLabels(subject: SubjectType, indicators: string[]): string[] {
  const byId = new Map(optionsFor(subject).map((o) => [o.id, o.text]))
  return indicators.map((id) => byId.get(id)).filter((t): t is string => Boolean(t)).map((t) => (t.length > PICKED_MAX_CHARS ? `${t.slice(0, PICKED_MAX_CHARS)}…` : t))
}

function entryLabel(channel: string, code: string | null, proxyName: string | null): string {
  if (channel === 'SHOP_CODE') return code ? `相談所のコード(${code})` : '相談所のコード'
  if (channel === 'PROXY') return proxyName ? `支援団体の代理の登録(${proxyName})` : '支援団体の代理の登録'
  if (channel === 'LENS') return 'LENS'
  return 'アプリ'
}

function countryLabel(country: string | null): string | null {
  if (!country || country === 'JP') return null
  try {
    return new Intl.DisplayNames(['ja'], { type: 'region' }).of(country) ?? country
  } catch {
    return country
  }
}

// 相談の番号とリンクを並べる
function caseLines(cases: readonly OpsCaseRef[], origin: string): string[] {
  const shown = cases.slice(0, UNMATCHED_LIST_MAX)
  const rest = cases.length - shown.length
  return [...shown.map((c) => `${c.displayId} ${adminCaseUrl(origin, c.caseId)}`), ...(rest > 0 ? [`ほか ${rest} 件`] : [])]
}

export function formatOpsEvent(event: OpsEvent, origin: string): string {
  switch (event.kind) {
    case 'NEW_CASE': {
      const marks = [event.urgent ? '緊急' : null, event.sensitive ? '機微' : null, event.minor ? '18歳未満' : null].filter(Boolean).join('・')
      const subject = event.subjectName ? `${SUBJECT_LABEL[event.subjectType]}「${shortTitle(event.subjectName)}」` : SUBJECT_LABEL[event.subjectType]
      const hidden = event.sensitive || event.minor
      const picked = pickedLabels(event.subjectType, event.indicators)
      const about = [`入口: ${entryLabel(event.entryChannel, event.entryCode, event.proxyName)}`]
      if (event.locale && event.locale !== 'ja') about.push(`言語: ${LOCALE_LABEL[event.locale] ?? event.locale}`)
      const country = countryLabel(event.country)
      if (country) about.push(`国: ${country}`)
      return [
        `新しい相談 ${event.displayId}(${subject})${marks ? ` ${marks}` : ''}`,
        `分野: ${areaLabels(event.subjectType, event.indicators).join(' / ')}`,
        hidden ? '指標(AI): 機微な相談なので載せません(リンク先で見てください)' : `指標(AI): ${picked.length > 0 ? picked.join(' / ') : 'なし'}`,
        ...(event.aiUnavailable ? ['AI で分類できなかったので、機微として扱っています。毎日自動で分類し直しますが、分類できたあとも、機微としての扱いは変わりません'] : []),
        about.join(' ・ '),
        adminCaseUrl(origin, event.caseId),
      ].join('\n')
    }
    case 'CASE_RAISED': {
      const raised = [event.urgent ? '緊急' : null, event.sensitive ? '機微' : null].filter(Boolean).join('・')
      return [
        `相談者の書き足しで判定が上がった相談 ${event.displayId}`,
        `上がった判定: ${raised}`,
        ...(event.sensitive && event.aiUnavailable ? ['書き足しを AI で分類できなかったので、機微として扱っています。毎日自動で分類し直しますが、分類できたあとも、機微としての扱いは変わりません'] : []),
        adminCaseUrl(origin, event.caseId),
      ].join('\n')
    }
    case 'OUTCOME_WORDS': {
      const marks = [event.urgent ? '緊急' : null, event.sensitive ? '機微' : null].filter(Boolean).join('・')
      return [
        `相談 ${event.displayId} で、解決のあとに相談者が書いた文に、命や暴力にかかわる言葉がありました。内容を確かめて、機微に上げるかを決めてください`,
        `いまの判定: ${marks || '緊急でも機微でもない'}(自動では変えていません)`,
        ...(event.saved ? [] : ['相談者が書いた文を保存できなかったため、相談の画面で読めないことがあります。読めないときは、もとの相談の内容から決めてください']),
        adminCaseUrl(origin, event.caseId),
      ].join('\n')
    }
    case 'REFERRAL_CONSENT':
      return [
        `つなぎ先に伝えてよいと選ばれた相談があります ${event.displayId}`,
        `伝える先: ${event.entryName}${event.entryPhone ? `(${event.entryPhone})` : ''}`,
        adminCaseUrl(origin, event.caseId),
      ].join('\n')
    case 'ORG_APPLICATION': {
      const where = [event.regionName, countryLabel(event.country)].filter(Boolean).join('・')
      return [
        `支援団体の申し込みが届きました ${event.organizationDisplayId}`,
        `${shortTitle(event.name)}(${ORG_KIND_JA[orgKind(event.orgType)]}${where ? `・${where}` : ''})`,
        adminVettingUrl(origin, event.organizationDisplayId),
      ].join('\n')
    }
    case 'UNMATCHED':
      return [`24時間申し出のない相談が ${event.cases.length} 件あります`, ...caseLines(event.cases, origin)].join('\n')
    case 'PROXY_ORG_CLOSED':
      return [`申し出を選べる人がいない相談が ${event.cases.length} 件あります。代理で登録した支援団体が閉じたためです。相談の画面で内容を見て、どう進めるかを決めてください`, ...caseLines(event.cases, origin)].join('\n')
    case 'STOP_MAIL_FAILED':
      return [`契約を解除した団体が支援していた相談のうち、相談者にメールを送れなかったものが ${event.cases.length} 件あります。相談者が画面を開くまで、支援が終わったことは伝わりません。急ぐ相談がないか、相談の画面で確かめてください`, ...caseLines(event.cases, origin)].join('\n')
    case 'COORDINATOR_APPLICATION':
      return [
        `コーディネーターの申し込みが届きました ${event.organizationDisplayId}`,
        `${shortTitle(event.name)}(${COORDINATOR_KIND_JA[event.orgType]}${event.regionName ? `・${event.regionName}` : ''})`,
        adminCoordinatorsUrl(origin),
      ].join('\n')
    case 'COORDINATOR_RECRUIT':
      return [
        `コーディネーターから、未登録の団体への連絡を頼まれました ${event.displayId}`,
        `連絡する団体: ${event.entryName}${event.entryPhone ? `(${event.entryPhone})` : ''}`,
        `頼んだコーディネーター: ${shortTitle(event.coordinatorName)}`,
        '団体に伝えてよいのは、相談の社会課題と都道府県だけです',
        adminCoordinatorsUrl(origin),
      ].join('\n')
    case 'NEW_INQUIRY':
      return [
        `お問い合わせが届きました ${event.displayId}`,
        `種類: ${knownContactCategory(event.category) ?? '一覧にない種類'}(${event.member ? 'ログインした人から' : 'ログインしていない人から'}${event.unchecked ? '・ボットの確認なし' : ''})`,
        adminInquiriesUrl(origin),
      ].join('\n')
  }
}

// 知らせの種類ごとの行き先。相談のこと(新しい相談・書き足しで上がった判定・つなぎ先の同意・申し出のない相談)とお問い合わせは Discord の「新着sos」、
// 団体の申し込みは「サポーター申請」に流す。申し込み用の Webhook がなければ相談のほうに流す
export type OpsWebhookEnv = { DISCORD_OPS_WEBHOOK_URL?: string; DISCORD_OPS_APPLICATION_WEBHOOK_URL?: string }

export function opsWebhookFor(kind: OpsEvent['kind'], env: OpsWebhookEnv): string | null {
  const cases = env.DISCORD_OPS_WEBHOOK_URL?.trim() || null
  if (kind === 'ORG_APPLICATION' || kind === 'COORDINATOR_APPLICATION') return env.DISCORD_OPS_APPLICATION_WEBHOOK_URL?.trim() || cases
  return cases
}
