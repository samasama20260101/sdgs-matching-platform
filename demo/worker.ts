// 見本版(#219)の Worker の入口。OpenNext が作ったアプリを包み、次の 3 つだけを足す。
//   1. 画面の先頭で demo/client.ts を読み込ませる(ブラウザの通信を見本に差し替える)
//   2. サーバーで描く画面(支援団体・お知らせ)が読む DB の答えを、見本のデータで返す
//   3. /api/* と運営の画面を閉じる。検索に載せず、この Worker のほかとは通信させない(CSP。アナリティクスも止まる)
// この Worker は秘密の値も DB・メール・AI の接続も持たない(wrangler.demo.jsonc)
// @ts-expect-error -- `.open-next/worker.js` は `opennextjs-cloudflare build` が作る(型はない)
import handler from '../.open-next/worker.js'
import { DEMO_ORIGIN } from './config'
import { newsPosts, ORGS, photoPath, photoSvg, PREFECTURES, hoursAgo } from './data'

// ---- サーバー側の DB(PostgREST)の見本 ----
const THANKS = ['very_satisfied', 'quick_response', 'sincere_support', 'problem_solved', 'grateful_partner']
function rows(path: string, q: URLSearchParams): Record<string, unknown>[] {
  const eq = (key: string) => q.get(key)?.replace(/^eq\./, '')
  const inside = (key: string) => q.get(key)?.match(/^in\.\((.*)\)$/)?.[1].split(',').map((v) => v.replace(/^"|"$/g, ''))
  const limit = Number(q.get('limit') ?? 1000)
  switch (path) {
    case '/news_posts': return newsPosts().filter((n) => (!eq('id') || n.id === eq('id')) && (!eq('category') || n.category === eq('category'))).slice(0, limit)
    case '/organizations': {
      const ids = inside('id')
      return ORGS.filter((o) => !ids || ids.includes(o.id)).slice(0, limit).map((o) => ({
        id: o.id, name: o.name, supporter_type: null, org_type: o.orgType, bio: o.bio, photo_path: o.photo ? photoPath(o.id) : null, social_links: o.photo ? { website: 'https://example.com' } : null, created_at: hoursAgo(o.joined * 24),
        application: null, prefecture: null, region_country: 'JP', vetting_status: 'APPROVED', status: 'ACTIVE', issue_areas: o.issueAreas,
      }))
    }
    case '/rpc/public_supporter_counts': return ORGS.map((o) => ({ organization_id: o.id, resolved_cases: o.resolved, thanks: o.thanks }))
    case '/supporter_service_areas': return ORGS.flatMap((o): Record<string, unknown>[] => o.nationwide ? [{ organization_id: o.id, region_code: null, is_nationwide: true, country: 'JP' }] : o.regions.map((r) => ({ organization_id: o.id, region_code: r, is_nationwide: false, country: 'JP' })))
    case '/regions': return PREFECTURES
    case '/supporter_badges': {
      const o = ORGS.find((x) => x.id === eq('supporter_organization_id'))
      return Array.from({ length: o?.thanks ?? 0 }, (_, i) => ({ badge_key: THANKS[(i * i) % THANKS.length] }))
    }
    default: return []
  }
}

const realFetch = globalThis.fetch
const demoHost = new URL(DEMO_ORIGIN).host
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.host !== demoHost) return realFetch(input, init)
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const list = rows(url.pathname.replace(/^\/rest\/v1/, ''), url.searchParams)
  const one = headers.get('accept')?.includes('vnd.pgrst.object')
  return new Response(JSON.stringify(one ? list[0] ?? null : list), { status: one && !list[0] ? 406 : 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const inject = { element: (head: Element) => { head.prepend('<script src="/demo.js"></script>', { html: true }) } }

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${DEMO_ORIGIN}`,
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ')

const demoWorker = {
  async fetch(request: Request, env: Record<string, unknown>, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: '見本版では使えません' }), { status: 404, headers: { 'content-type': 'application/json' } })
    if (url.pathname.startsWith('/storage/v1/')) {
      const id = url.pathname.split('/').at(-2) ?? ''
      return new Response(photoSvg(id), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600' } })
    }
    // Google・LINE のボタンを押したとき。相手のサイトへは行かず、ログインした形で戻す
    if (url.pathname === '/auth/v1/authorize') {
      const back = new URL(url.searchParams.get('redirect_to') ?? '/home', url.origin)
      const to = new URL(back.pathname + back.search, url.origin)
      to.searchParams.set('demo_login', '1')
      return Response.redirect(to.toString(), 302)
    }
    // 運営の画面は見本のデータを持たない
    if (/^\/(?:(?:ja|en|es)\/)?admin(?:\/|$)/.test(url.pathname)) return Response.redirect(`${url.origin}/`, 302)
    // ブラウザの言語が英語でも、見本版は日本語で開く(言語は画面の地球儀のボタンで替えられる)
    const headers = new Headers(request.headers)
    headers.set('accept-language', 'ja')
    const response: Response = await handler.fetch(new Request(request, { headers }), env, ctx)
    const page = response.headers.get('content-type')?.includes('text/html') ? new HTMLRewriter().on('head', inject).transform(response) : new Response(response.body, response)
    page.headers.set('X-Robots-Tag', 'noindex, nofollow')
    page.headers.set('Content-Security-Policy', CSP)
    return page
  },
}

export default demoWorker
