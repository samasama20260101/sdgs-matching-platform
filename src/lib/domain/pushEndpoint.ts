// 通知の宛先の URL。端末が送ってくる値なので、そのまま使うと、サーバーに好きな所へ POST させられる(SSRF)。
// ブラウザの会社の通知のサーバーだけを受け付ける。登録するときと送るときの両方で見る
const HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^(?:[a-z0-9-]+\.)+push\.services\.mozilla\.com$/,
  /^(?:[a-z0-9-]+\.)+push\.apple\.com$/,
  /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/,
]
const MAX_LENGTH = 2048

export function isPushEndpoint(value: string): boolean {
  if (value.length > MAX_LENGTH || !URL.canParse(value)) return false
  const url = new URL(value)
  // ブラウザが返す宛先は、正規の形をしている。書き方の違う URL(大文字・:443・タブ・全角など)は、読み方がずれるもとになるので受けない
  if (url.href !== value) return false
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash && HOSTS.some((host) => host.test(url.hostname))
}
