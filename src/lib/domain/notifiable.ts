// 知らせを送ってよい人か(メールとスマホへの通知)。退会した人と、運営が利用を止めた人には送らない。
// ログインのコード(Auth が送る)・アドレスの変更のコードと知らせは、本人を守るためのものなので、ここを通さない
export const mayBeNotified = (u: { withdrawn_at: string | null; is_suspended: boolean | null }): boolean => !u.withdrawn_at && !u.is_suspended
