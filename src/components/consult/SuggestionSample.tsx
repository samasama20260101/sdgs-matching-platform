'use client'

// 提案の見本(/trial/suggestions)。1 件の見た目は、相談の画面と同じ SuggestionItem。
// 本物と違うのは、押すと開く形にしていることと、電話・サイト・「運営から伝えてもらう」がどこにもつながらないこと
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { AppHeader } from '@/components/app/AppShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Footer } from '@/components/app/Footer'
import { LineIcon } from '@/components/app/LineIcon'
import { Button, Frame, Screen } from '@/components/app/ui'
import { Link } from '@/i18n/navigation'
import { SuggestionItem } from './SuggestionItem'

// 見本の相談先。足すときは、ここに 1 行と、文言 consult.trial.suggestions.items.<key> を足す。
// 名前には 3 言語とも架空の印を付け、電話番号と URL は書かない(単体テストが見る)
const ITEMS: readonly { key: string; kind: 'ORGANIZATION' | 'PUBLIC'; hours: boolean }[] = [
  { key: 'housing', kind: 'ORGANIZATION', hours: false },
  { key: 'cityDesk', kind: 'PUBLIC', hours: true },
  { key: 'welfareCouncil', kind: 'PUBLIC', hours: true },
]

export function SuggestionSample() {
  const t = useTranslations('consult.trial.suggestions')
  const tReferrals = useTranslations('consult.referrals')
  // 電話などのボタンを押した相談先。その下に、つながらないことを出す
  const [pressed, setPressed] = useState<string | null>(null)

  return (
    <Screen>
      <AppHeader />
      <div role="note" className="app-full flex min-h-[44px] items-center justify-center bg-ink px-4 py-2 text-center text-body font-bold leading-[1.5] text-white">{t('banner')}</div>
      <main className="app-page">
        <div className="flex flex-col gap-4">
          <Link href="/trial" className="-mb-2 -ml-1 -mt-4 inline-flex min-h-[44px] items-center gap-1 self-start text-body text-night no-underline"><LineIcon name="back" size={20} />{t('back')}</Link>
          <p className="m-0 max-w-[92%] self-end rounded-tool bg-heat-1 px-4 py-2 text-body leading-[1.7]">{t('words')}</p>
          <Frame title={t('title')} level={1} list>
            <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
              {ITEMS.map(({ key, kind, hours }) => {
                const press = () => setPressed(key)
                // 「(架空)」の途中で折り返さない
                const [name, mark] = t(`items.${key}.name`).split(/(?=\()/)
                return (
                  <SuggestionItem
                    key={key}
                    foldable
                    kind={kind}
                    name={<>{name}<span className="whitespace-nowrap">{mark}</span></>}
                    facts={[t(`items.${key}.topic`)]}
                    reason={t(`items.${key}.reason`)}
                    hours={hours ? t(`items.${key}.hours`) : null}
                    call={press}
                    website={press}
                    share={<Button variant="quiet" onClick={press}>{tReferrals('okToShare')}</Button>}
                  >
                    {pressed === key && <p role="status" className="m-0 rounded-tool bg-kinari px-4 py-2 text-note leading-[1.7]">{t('notConnected')}</p>}
                  </SuggestionItem>
                )
              })}
            </ul>
          </Frame>
          <p className="m-0 text-note leading-[1.7] text-ink-soft">{t('note')}</p>
          <div className="flex flex-col">
            <ButtonLink href="/consult/new" variant="night">{t('start')}</ButtonLink>
            <ButtonLink href="/trial" variant="quiet" className="self-center">{t('tryWriting')}</ButtonLink>
          </div>
        </div>
      </main>
      <Footer />
    </Screen>
  )
}
