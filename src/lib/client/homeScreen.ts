'use client'

// ホーム画面のアイコンから、アプリとして開いているか。iOS 26 からは、manifest の display が browser でも、ホーム画面に追加したサイトは既定でこう開く。
// 端末の中の保存(ログインの控えなど)は Safari と分かれているので、ログインはこの窓の中で終える必要がある(ほかのアプリや Safari に移ると、戻ってこられない)

// iPhone・iPad(この印は iOS だけにある)
export const isIosHomeScreenApp = (): boolean => (navigator as { standalone?: boolean }).standalone === true

export const isHomeScreenApp = (): boolean => isIosHomeScreenApp() || window.matchMedia('(display-mode: standalone)').matches
