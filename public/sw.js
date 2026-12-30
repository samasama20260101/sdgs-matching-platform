// スマホへの通知(Web Push)を受け取り、押されたら画面を開く。登録するのは、本人が「マイページ」で通知をオンにしたときだけ(src/lib/client/webPush.ts)。
// 画面の読み込みには関わらない(fetch を受けず、画面を保存しない)。古い画面が残って出る、ということを起こさないため
const FALLBACK = { title: '明日もsamasama', body: '新しい通知があります', path: '/' }

// 届いた中身を読めなくても、必ず 1 つ出す(出さない通知が続くと、iPhone が通知の許可を取り消すことがある)
function read(data) {
  try {
    const { title, body, path } = data.json()
    return typeof title === 'string' && title && typeof body === 'string' && body ? { title, body, path } : FALLBACK
  } catch {
    return FALLBACK
  }
}

// 開くのは、このアプリの中の画面だけ
function urlOf(path) {
  const home = new URL('/', self.location.origin)
  if (typeof path !== 'string' || !path.startsWith('/')) return home.href
  try {
    const url = new URL(path, home)
    return url.origin === home.origin ? url.href : home.href
  } catch {
    return home.href
  }
}

// 最後に出した通知の控え。iPhone では、押したことがここに届かないことがあり、そのときは画面の側(src/lib/client/tappedNotice.ts)がこれを見て移る。
// Cache でなく IndexedDB に置く。iPhone ではここと画面が別々に動いていて、Cache だと、開いたままの画面から新しい控えが見えない(実機で確かめた)。
// note が null なら消す。残せなくても、通知は出す
const keep = (note) => new Promise((resolve, reject) => {
  const opening = indexedDB.open('notice', 1)
  opening.onupgradeneeded = () => opening.result.createObjectStore('last')
  opening.onerror = () => reject(opening.error)
  opening.onsuccess = () => {
    const db = opening.result
    const work = db.transaction('last', 'readwrite')
    work.objectStore('last').put(note, 'last')
    work.oncomplete = () => { db.close(); resolve() }
    work.onabort = () => { db.close(); reject(work.error) }
  }
}).catch((e) => console.warn('[push] keep:', e))

// 通知をオンにした画面を、読み直さなくても受け持つ。受け持っていない画面は、下の navigate で移せない
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  const { title, body, path } = read(event.data)
  const at = Date.now()
  // 文はどれも同じなので、いくつも並べず、新しい 1 つに置き換える(renotify: 置き換えたときも鳴らす)
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, { body, icon: '/icon-192.png', tag: 'notice', renotify: true, data: { path, at } }),
    keep({ url: urlOf(path), at }),
  ]))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = urlOf(event.notification.data?.path)
  event.waitUntil((async () => {
    // 行き先は、いつも開く。同じ画面をもう開いているかは、client.url では分からない(最初に開いたときの URL のままで、アプリの中で移っても変わらない)
    const [left] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // iPhone のホーム画面のアプリは画面が 1 つで、裏に残っていると、openWindow は前に出すだけで null を返す(iOS 27.2 で確かめた)。残っている画面を移す。
    // 画面が 1 つも残っていないと、行き先でなく最初の画面が開くことがあるので、控えに残して画面の側に任せる
    const noted = keep(left ? null : { url, tapped: Date.now() })
    if (!(await self.clients.openWindow(url))) await left?.navigate(url)
    await noted
  })())
})
