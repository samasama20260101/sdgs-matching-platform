// 公開の団体一覧・団体ページ・お知らせの団体の札で使う決まり(純粋関数。セキュリティと dead-code のレビュー 11/5)。
// 支え手として載せる団体か。会社・地域として相談するために登録した団体(application.purpose = CONSULT)は載せない。
// v1 から移った団体は purpose を持たない(v1 の団体はすべて支え手)
export function isSupporterPurpose(application: unknown): boolean {
  if (!application || typeof application !== 'object') return true
  return (application as { purpose?: unknown }).purpose !== 'CONSULT'
}

// 公開の団体一覧に載り、共同支援に招ける団体か。運営が承認した・止めていない・支え手の団体だけ(#131。一覧と招く API で同じ決まりを使う)
export function isListedSupporter(org: { application: unknown; vetting_status: string; status: string }): boolean {
  return org.status === 'ACTIVE' && org.vetting_status === 'APPROVED' && isSupporterPurpose(org.application)
}

// 団体が登録した SNS などのリンク。http(s) の URL か、X・Instagram はアカウント名(@ 付きでもよい)だけを受ける。
// javascript: などを href に入れないため、組み立てに失敗したものは出さない。LINE の ID はリンクにせず文字で出す
export type PublicSocialLink = { kind: 'website' | 'x' | 'instagram' | 'facebook' | 'line' | 'other'; href: string | null; label: string }

function httpUrl(value: string): string | null {
  try {
    // 「example.org」のように https:// を付け忘れたものは補う
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(value)
    if (!hasScheme && !value.split('/')[0].includes('.')) return null
    const url = new URL(hasScheme ? value : `https://${value}`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

const HANDLE = /^@?([A-Za-z0-9_.]{1,30})$/

function account(value: string, base: string): { href: string; label: string } | null {
  if (/^https?:\/\//i.test(value)) {
    const href = httpUrl(value)
    return href ? { href, label: '' } : null
  }
  const m = HANDLE.exec(value)
  return m ? { href: `${base}${m[1]}`, label: `@${m[1]}` } : null
}

export function publicSocialLinks(raw: unknown): PublicSocialLink[] {
  if (!raw || typeof raw !== 'object') return []
  const v = raw as Record<string, unknown>
  const str = (k: string) => (typeof v[k] === 'string' ? (v[k] as string).trim() : '')
  const links: PublicSocialLink[] = []
  const website = str('website') && httpUrl(str('website'))
  if (website) links.push({ kind: 'website', href: website, label: '' })
  const x = str('twitter') && account(str('twitter'), 'https://x.com/')
  if (x) links.push({ kind: 'x', ...x })
  const ig = str('instagram') && account(str('instagram'), 'https://instagram.com/')
  if (ig) links.push({ kind: 'instagram', ...ig })
  const facebook = str('facebook') && httpUrl(str('facebook'))
  if (facebook) links.push({ kind: 'facebook', href: facebook, label: '' })
  const line = str('line')
  if (line) {
    const href = /^https?:\/\//i.test(line) ? httpUrl(line) : null
    if (href) links.push({ kind: 'line', href, label: '' })
    else if (line.length <= 40 && !line.includes(':')) links.push({ kind: 'line', href: null, label: line })
  }
  if (Array.isArray(v.others)) for (const value of v.others.slice(0, 3)) {
    if (typeof value !== 'string') continue
    const href = httpUrl(value.trim())
    if (href) links.push({ kind: 'other', href, label: socialHostLabel(href) })
  }
  return links
}

// その他の URL の名前。知られたサービスはその名前、それ以外はホスト名(www. は除く)
export function socialHostLabel(href: string): string {
  const host = new URL(href).hostname.toLowerCase().replace(/^www\./, '')
  const services: [string, string][] = [['youtube.com', 'YouTube'], ['youtu.be', 'YouTube'], ['tiktok.com', 'TikTok'], ['note.com', 'note'], ['threads.com', 'Threads'], ['threads.net', 'Threads'], ['ameblo.jp', 'アメーバブログ']]
  return services.find(([domain]) => onDomain(host, domain))?.[1] ?? host
}

function onDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

// 団体が登録する欄。サービスの欄は、そのサービスの URL だけを受ける(別のサイトがそのアイコンで公開ページに出ないように)
export const SOCIAL_FIELDS = ['website', 'twitter', 'instagram', 'facebook', 'line', 'others'] as const
const SERVICE_DOMAINS: Record<string, string[]> = {
  twitter: ['x.com', 'twitter.com'],
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  line: ['line.me', 'lin.ee'],
}

export function validateSocialLinks(raw: unknown): { value: Record<string, string | string[]> } | { code: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { code: 'SOCIAL_INVALID' }
  const input = raw as Record<string, unknown>
  const value: Record<string, string | string[]> = {}
  for (const key of SOCIAL_FIELDS) {
    const values = key === 'others' ? input[key] ?? [] : [input[key] ?? '']
    if (!Array.isArray(values) || (key === 'others' && values.length > 3)) return { code: `SOCIAL_${key.toUpperCase()}` }
    const cleaned: string[] = []
    for (const [index, item] of values.entries()) {
      const code = `SOCIAL_${key.toUpperCase()}${key === 'others' ? `_${index + 1}` : ''}`
      if (typeof item !== 'string' || item.length > 2048) return { code }
      const v = item.trim()
      if (!v) continue
      if ((key === 'twitter' || key === 'instagram') && HANDLE.test(v)) {
        cleaned.push(v)
        continue
      }
      const url = httpUrl(v)
      const domains = SERVICE_DOMAINS[key]
      if (!url || (domains && !domains.some((d) => onDomain(new URL(url).hostname.toLowerCase(), d)))) return { code }
      cleaned.push(url)
    }
    if (key === 'others') value[key] = cleaned
    else if (cleaned[0]) value[key] = cleaned[0]
  }
  return { value }
}

// 見ている人の地域で活動する団体(全国を含む)を先に並べる。並びはそれ以外は元のまま
export function regionFirst<T extends { nationwide: boolean; areas: { region_code: string }[] }>(list: T[], regionCode: string | null): { items: T[]; matched: Set<T> } {
  if (!regionCode) return { items: list, matched: new Set() }
  const matched = new Set(list.filter((s) => s.nationwide || s.areas.some((a) => a.region_code === regionCode)))
  return { items: [...list.filter((s) => matched.has(s)), ...list.filter((s) => !matched.has(s))], matched }
}
