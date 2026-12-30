// iPhone のホーム画面のアプリで、通知を押して前に出たのかを、画面の側で見分ける(押したことが public/sw.js に届かないことがある)。
// 控え(public/sw.js が書く)。at: 通知を出した時刻 / tapped: 画面が 1 つも残っていないときに押された時刻
export type NoticeNote = { url: string; at?: number; tapped?: number }

// 押してから画面が立ち上がるまで
const TAPPED_FOR_MS = 60_000

// 移る先。移らないときは null。listed: 最後に出した通知が、端末の一覧に残っているか。hiddenAt: 画面が裏に回った時刻(立ち上がったばかりなら null)
export function tappedNoticeUrl(note: NoticeNote | null, now: number, hiddenAt: number | null, listed: boolean): string | null {
  if (!note) return null
  if (note.tapped !== undefined) return now - note.tapped < TAPPED_FOR_MS ? note.url : null
  // 裏にいるあいだに届いた通知が、もう残っていない = 押された(押さずにアイコンから開いたときは残っている)
  return note.at !== undefined && hiddenAt !== null && note.at > hiddenAt && !listed ? note.url : null
}
