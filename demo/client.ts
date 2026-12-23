// 見本版(#219)でブラウザに最初に読み込ませるもの。アプリより先に動き、/api/* と Supabase への通信を見本の答えに差し替える。
// 右下の「見本メニュー」で、見る立場を切り替える。ここから外へは何も送らない
import { SESSION_KEY } from './config'
import { ADMIN_CASE_ID } from './admin'
import { ME, uuid } from './data'
import { handleApi, initialState, SCENES, type DemoState, type Scene } from './state'

const STATE_KEY = 'samasama-demo.state'
const SEEN_KEY = 'samasama-demo.seen'
const START: Record<Scene, string> = { entry: '/', first: '/home', consult: '/home', support: '/support', coordinator: '/support/coordinator', supporterTerms: '/support', terms: '/home', admin: '/admin' }
const MENU: { scene: Scene; title: string; note: string }[] = [
  { scene: 'entry', title: '最初の画面', note: 'ログインする前。相談を書いて届けるところまで' },
  { scene: 'first', title: '相談する人(はじめて)', note: 'まだ相談がないときのホーム' },
  { scene: 'consult', title: '相談する人(申し出が届いた)', note: '支援団体を選んで、やりとりする' },
  { scene: 'support', title: '支援団体', note: '相談をさがして、支援を申し出る' },
  { scene: 'coordinator', title: 'コーディネーター', note: '申し出のない相談を、団体につなぐ。集計も見る' },
]
// 規約の改定で変わる画面(2026-12-24 の読み合わせで見てもらう案)
const TERMS_MENU: { scene: Scene; to?: string; title: string; note: string }[] = [
  { scene: 'terms', title: '規約が変わったあとの同意', note: '続けて使う前に出る画面。はじめて登録するときも、同じものを出す' },
  { scene: 'supporterTerms', title: '支え手向け利用規約への同意', note: '支える側を続けて使う前に出る画面。成人の申告も一緒にもらう' },
  { scene: 'consult', to: `/cases/${uuid(25)}`, title: 'やりとりの訳', note: '違う言語のやりとり。「訳を見る」を押すと、同意を聞く' },
  { scene: 'consult', to: '/me', title: '訳を止める設定', note: '「わたし」の画面で、いつでも止められる' },
  { scene: 'support', to: '/me/withdraw', title: '退会', note: '次の管理者を選ぶ。ほかにメンバーがいない団体は閉じる' },
  { scene: 'entry', to: '/trial', title: '体験ページの注意', note: '書かないでほしい情報の例' },
]
// 運営の画面(#219)。ふだんの立場とは別に並べる
const ADMIN_MENU: { scene: Scene; to: string; title: string; note: string }[] = [
  { scene: 'admin', to: '/admin', title: '運営のホーム', note: '待っている件数と、道具の一覧' },
  { scene: 'admin', to: '/admin/vetting', title: '審査', note: '支援団体の申し込みを見て、承認する' },
  { scene: 'admin', to: '/admin/coordinators', title: 'コーディネーターの契約', note: '契約の確認、請求と入金、団体への連絡' },
  { scene: 'admin', to: `/admin/cases/${ADMIN_CASE_ID}`, title: '相談 1 件', note: '運営だけが読める、相談の中身' },
]
const isScene = (v: string | null): v is Scene => SCENES.some((s) => s === v)

// ---- 状態 ----
function read(): DemoState {
  try {
    const saved = sessionStorage.getItem(STATE_KEY)
    if (saved) return JSON.parse(saved) as DemoState
  } catch {
    // 読めないときは最初から
  }
  return initialState('entry')
}
let state = read()
const save = () => { try { sessionStorage.setItem(STATE_KEY, JSON.stringify(state)) } catch { /* 覚えられなくても、開いているあいだは動く */ } }

// ---- ログインの見本 ----
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const user = () => ({ id: ME, aud: 'authenticated', role: 'authenticated', email: 'sample@example.com', phone: '', app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, identities: [], factors: [{ id: 'factor-1', factor_type: 'totp', status: 'verified', friendly_name: 'sample', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }], created_at: '2026-01-01T00:00:00Z' })
const session = () => {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: ME, exp, aal: 'aal2', amr: [{ method: 'totp', timestamp: 0 }] })}.c2FtcGxl`, refresh_token: 'sample', token_type: 'bearer', expires_in: 30 * 86400, expires_at: exp, user: user() }
}
function applySession() {
  try {
    if (state.signedIn) localStorage.setItem(SESSION_KEY, JSON.stringify(session()))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    // 端末に覚えられないときは、ログイン前の画面になる
  }
}

const json = (body: unknown, status = 200) => new Response(body === undefined ? '{}' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function handleAuth(method: string, path: string): Response {
  if (path === '/otp') { hint('見本版では、メールは届きません。好きな数字を 6 けた入れると進みます'); return json({}) }
  if (path === '/verify') { state.signedIn = true; save(); if (hintBox) hintBox.hidden = true; return json(session()) }
  if (path === '/token') return json(session())
  if (path === '/logout') { state.signedIn = false; save(); return new Response(null, { status: 204 }) }
  if (path === '/user') { if (method === 'PUT') hint('見本版では、コードは届きません。好きな数字を 6 けた入れると進みます'); return json(user()) }
  if (path === '/user/identities/authorize') return json({ url: `${location.origin}/me` })
  if (path.startsWith('/factors')) return json(path.endsWith('/verify') ? session() : { id: 'factor-1', type: 'totp', totp: { qr_code: '', secret: 'SAMPLE', uri: '' }, expires_at: 0 })
  return json({})
}

// ---- 通信の差し替え ----
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const request = input instanceof Request ? input : null
  const url = new URL(request?.url ?? String(input), location.href)
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
  if (url.pathname.startsWith('/auth/v1')) return handleAuth(method, url.pathname.slice('/auth/v1'.length))
  if (!url.pathname.startsWith('/api/')) return realFetch(input, init)
  const raw = init?.body ?? (request && method !== 'GET' ? await request.text() : null)
  let body: Record<string, unknown> = {}
  try { body = typeof raw === 'string' && raw ? (JSON.parse(raw) as Record<string, unknown>) : {} } catch { body = {} }
  // 動きの手ざわりが分かるように、少しだけ待つ
  await new Promise((r) => setTimeout(r, method === 'GET' ? 80 : 300))
  const res = handleApi(state, method, url, body)
  save()
  return res.csv === undefined ? json(res.body, res.status) : new Response(res.csv, { headers: { 'content-type': 'text/csv; charset=utf-8' } })
}

// ---- 見本メニュー(アプリの見た目と混ざらないように、別の箱に描く) ----
const CSS = `
:host{all:initial}
*{box-sizing:border-box;font-family:system-ui,'Hiragino Sans',sans-serif;letter-spacing:0}
.wrap{position:fixed;right:12px;bottom:72px;z-index:2147483000;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:calc(100vw - 24px)}
@media(min-width:1080px){.wrap{right:24px;bottom:24px}}
button{cursor:pointer;font-size:14px;line-height:1.5}
.open{min-height:40px;padding:0 16px;border-radius:20px;border:1px solid #fff;background:#081428;color:#fff;font-weight:600;box-shadow:0 4px 16px rgba(8,20,40,.3)}
.panel{width:320px;max-width:100%;max-height:70vh;overflow:auto;padding:16px;border-radius:12px;background:#fff;color:#081428;border:1px solid #AFC0D0;box-shadow:0 8px 32px rgba(8,20,40,.28)}
.panel p{margin:0 0 12px;font-size:12px;line-height:1.7;color:#4B5B6E}
.panel h2{margin:0 0 4px;font-size:14px;font-weight:600}
.item{display:block;width:100%;padding:10px 8px;border:0;border-top:1px solid #D5E0EA;background:none;text-align:left;color:inherit}
.item:hover{background:#F2F7FA}
.item b{display:block;font-weight:600}
.item span{font-size:12px;color:#4B5B6E}
.item[aria-current=true] b::after{content:' (いま)';font-weight:400;font-size:12px}
.foot{display:flex;justify-content:space-between;padding-top:12px;border-top:1px solid #D5E0EA}
.foot button{border:0;background:none;padding:6px 8px;color:#062F5B;text-decoration:underline}
.hint{padding:10px 16px;border-radius:12px;background:#081428;color:#fff;font-size:13px;line-height:1.6;box-shadow:0 4px 16px rgba(8,20,40,.3)}
/* はじめて開いたときだけ、まん中に大きく出す */
.first{inset:0;max-width:none;align-items:center;justify-content:center;padding:16px;background:rgba(8,20,40,.72)}
.first .panel{width:400px;max-height:100%;padding:24px}
.first .open,.first .foot{display:none}
[hidden]{display:none!important}`

let hintBox: HTMLElement | null = null
let hintTimer = 0
function hint(message: string) {
  if (!hintBox) return
  hintBox.textContent = message
  hintBox.hidden = false
  clearTimeout(hintTimer)
  hintTimer = window.setTimeout(() => { if (hintBox) hintBox.hidden = true }, 12_000)
}

// 立場を選び直す。状態を最初に戻して、その立場の入口を開く
function go(scene: Scene, to = START[scene]) {
  const locale = /^\/(en|es)(\/|$)/.exec(location.pathname)?.[1]
  try { localStorage.setItem(SEEN_KEY, '1') } catch { /* 次も選ぶ画面が出るだけ */ }
  state = initialState(scene)
  state.person.locale = locale ?? 'ja'
  save()
  applySession()
  try { localStorage.setItem('samasama.mode', scene === 'support' || scene === 'supporterTerms' || scene === 'coordinator' ? 'support' : 'consult') } catch { /* 覚えられなければ相談する側から始まる */ }
  location.assign(new URL(`${locale ? `/${locale}` : ''}${to}`, location.origin))
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

function mountMenu() {
  let seen = false
  try { seen = localStorage.getItem(SEEN_KEY) === '1' } catch { /* はじめてとして開く */ }
  const host = document.createElement('samasama-demo-menu')
  const root = host.attachShadow({ mode: 'open' })
  const items = MENU.map((m) => {
    const b = el('button', { type: 'button', className: 'item', onclick: () => go(m.scene) }, el('b', {}, m.title), el('span', {}, m.note))
    if (m.scene === state.scene && seen) b.setAttribute('aria-current', 'true')
    return b
  })
  const linkItem = (m: { scene: Scene; to?: string; title: string; note: string }) => el('button', { type: 'button', className: 'item', onclick: () => go(m.scene, m.to) }, el('b', {}, m.title), el('span', {}, m.note))
  const toggle = el('button', { type: 'button', className: 'open' }, '見本メニュー')
  const panel = el('section', { className: 'panel' },
    el('h2', {}, 'どの立場で見ますか'),
    el('p', {}, '見た目を確かめるための見本版です。人・団体・相談はすべて架空で、入力した内容はどこにも送られません。申し出やメッセージを送ると、20 秒ほどで見本の返事が届きます。立場は、あとから右下の「見本メニュー」で切り替えられます。'),
    ...items,
    el('h2', {}, '規約の改定で変わる画面(案)'),
    ...TERMS_MENU.map(linkItem),
    el('h2', {}, '運営の画面'),
    ...ADMIN_MENU.map(linkItem),
    el('div', { className: 'foot' },
      el('button', { type: 'button', onclick: () => go(state.scene) }, 'この立場を最初からやり直す'),
      el('button', { type: 'button', onclick: () => show(false) }, '閉じる')))
  const show = (open: boolean) => {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }
  toggle.onclick = () => show(panel.hidden)
  hintBox = el('div', { className: 'hint', hidden: true, role: 'status' })
  root.append(el('style', {}, CSS), el('div', { className: seen ? 'wrap' : 'wrap first' }, hintBox, panel, toggle))
  document.body.append(host)
  panel.hidden = seen
}

const params = new URLSearchParams(location.search)
const asked = params.get('scene')
// Google・LINE のボタンから戻ったとき(demo/worker.ts)
if (params.has('demo_login')) state.signedIn = true
save()
applySession()
// ?scene=support のような URL で、その立場から始められる
const askedPath = params.get('to')
if (isScene(asked)) go(asked, askedPath?.startsWith('/') && !askedPath.startsWith('//') ? askedPath : undefined)
else if (document.readyState === 'complete') mountMenu()
// React が画面を組み立て終わってから足す(先に足すと、サーバーの HTML との食い違いになる)
else window.addEventListener('load', () => setTimeout(mountMenu, 300))
