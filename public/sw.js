// スマホへの通知(Web Push)を受け取り、押されたら画面を開く。登録するのは、本人が「マイページ」で通知をオンにしたときだけ(src/lib/client/webPush.ts)。
// 画面の読み込みには関わらない(fetch を受けず、何も保存しない)。古い画面が残って出る、ということを起こさないため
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

// 通知をオンにした画面を、読み直さなくても受け持つ。受け持っていない画面は、下の navigate で移せない
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  const { title, body, path } = read(event.data)
  // 文はどれも同じなので、いくつも並べず、新しい 1 つに置き換える(renotify: 置き換えたときも鳴らす)
  event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', tag: 'notice', renotify: true, data: { path } }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = urlOf(event.notification.data?.path)
  event.waitUntil((async () => {
    // 行き先は、いつも開く。同じ画面をもう開いているかは、client.url では分からない(最初に開いたときの URL のままで、アプリの中で移っても変わらない)
    const [left] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // iPhone のホーム画面のアプリは画面が 1 つで、裏に残っていると、openWindow は前に出すだけで null を返す(iOS 27.2 で確かめた)。残っている画面を移す。
    // アイコンから開き直したあとの iPhone では、押したことがここに届かず、前の画面のまま前に出ることがある(実機で確かめた。直せていない)
    if (!(await self.clients.openWindow(url))) await left?.navigate(url)
  })())
})
