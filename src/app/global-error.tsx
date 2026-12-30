'use client'

// いちばん外の枠(app/[locale]/layout.tsx)で誤りが出たとき。文言を読む仕組みも動いていないので、文はここに持ち、言語は URL で決める。
// 文は messages/<言語>/common.json の trouble と同じにする(scripts/tests/troubleScreens.test.ts が見る)
import { useSyncExternalStore } from 'react'
import { ErrorScreen, type ErrorText } from '@/components/app/ErrorScreen'
import { defaultLocale, isAppLocale, withLocalePath, type AppLocale } from '@/i18n/routing'
import './globals.css'

export const GLOBAL_ERROR_TEXT: Record<AppLocale, ErrorText> = {
  ja: { title: 'ページを表示できませんでした', lead: '少し待ってから、もう一度お試しください。', retry: 'もう一度試す', toTop: '「明日もsamasama」のトップへ' },
  en: { title: "We couldn't show this page", lead: 'Please wait a moment and try again.', retry: 'Try again', toTop: 'Go to the Ashita mo samasama home page' },
  es: { title: 'No pudimos mostrar esta página', lead: 'Espera un momento y vuelve a intentarlo.', retry: 'Intentar de nuevo', toTop: 'Ir a la página principal de Ashita mo samasama' },
}

const never = () => () => undefined
const localeOfUrl = (): AppLocale => {
  const first = window.location.pathname.split('/')[1]
  return isAppLocale(first) ? first : defaultLocale
}

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  const locale = useSyncExternalStore(never, localeOfUrl, () => defaultLocale)
  const text = GLOBAL_ERROR_TEXT[locale]
  return (
    <html lang={locale}>
      <body className="antialiased font-body">
        <title>{`${text.title} | 明日もsamasama`}</title>
        <ErrorScreen text={text} top={withLocalePath(locale, '') || '/'} onRetry={retry} />
      </body>
    </html>
  )
}
