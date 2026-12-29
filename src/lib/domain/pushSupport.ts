// この端末で、スマホへの通知を使えるか。「マイページ」の行と説明の出し分けに使う
//   ready = 使える / needsHomeScreen = iPhone・iPad のブラウザの中(ホーム画面に追加すると使える)/ denied = 端末の設定で許可していない / unsupported = 使えない(行を出さない)
export type PushSupport = 'ready' | 'needsHomeScreen' | 'denied' | 'unsupported'

export function pushSupportOf(device: { hasApis: boolean; permission: string | null; userAgent: string; platform: string; touchPoints: number; standalone: boolean }): PushSupport {
  if (device.hasApis) return device.permission === 'denied' ? 'denied' : 'ready'
  // iPad の Safari は Mac と名乗るので、指で触れるかで見分ける
  const appleMobile = /iPhone|iPad|iPod/.test(device.userAgent) || (device.platform === 'MacIntel' && device.touchPoints > 1)
  return appleMobile && !device.standalone ? 'needsHomeScreen' : 'unsupported'
}
