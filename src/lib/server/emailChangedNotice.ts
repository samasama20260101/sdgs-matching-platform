import 'server-only'

// ログインのメールアドレスが変わったことを、今までのアドレスに知らせる(心当たりのない人が気づけるように)。
// 管理 API(updateUserById)で変えたときは Auth が知らせを送らないので、アプリから送る。本人が変える経路と運営が変える経路の両方で使う。
// 守るための知らせなので、メールのお知らせをオフにしている人にも送る。送れたかを返し、送れなくても投げない(変更は済んでいる)
import { buildEmailChangedEmail } from '@/lib/server/noticeEmail'
import { openMailer } from '@/lib/server/notifyUser'

export async function notifyEmailChanged(previous: string, locale: string): Promise<boolean> {
  try {
    const mailer = await openMailer()
    if (mailer && (await mailer.send(previous, buildEmailChangedEmail(locale, mailer.origin)))) return true
  } catch (e) {
    console.error('[emailChangedNotice]', e instanceof Error ? e.name : 'unknown')
  }
  console.error('[emailChangedNotice] 今までのアドレスに知らせを送れませんでした')
  return false
}
