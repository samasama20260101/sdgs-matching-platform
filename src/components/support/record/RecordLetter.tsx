// 解決に関わった相談 1 件の紙。届いたときの手紙(RecordArrival)と、1 件を開いたところ(LetterPage・LetterPanel)で使う。
// 何を伏せるかは API が決めていて、ここには届かない(src/lib/domain/lights.ts)。「ありがとう」がないことは書かない
import type { ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { formatNewsDate } from '@/lib/news/format'
import { recordLabelKey } from '@/lib/domain/contributionRecord'
import type { Light } from '@/lib/domain/lights'
import { stampLines } from '@/lib/domain/stampDate'
import { Link } from '@/i18n/navigation'
import { Drop } from '@/components/app/Mark'
import { cx, RowArrow } from '@/components/app/ui'

function Stamp({ at, lit }: { at: string | null; lit: boolean }) {
  const lines = stampLines(at, useLocale())
  return (
    <span aria-hidden className="relative h-[72px] w-[60px] shrink-0 self-end">
      <span className={cx('absolute inset-0 flex items-center justify-center border-4 border-dotted border-white', lit ? 'bg-leaf-soft' : 'bg-kinari-deep')}><Drop height={40} lit={lit} /></span>
      {lines && (
        <span className="absolute right-9 top-5 flex h-[60px] w-[60px] -rotate-10 flex-col items-center justify-center rounded-full border-[1.5px] border-night text-note leading-[1.3] tabular-nums text-night in-data-[text-size=large]:h-[68px] in-data-[text-size=large]:w-[68px]">
          <span>{lines[0]}</span><span className="whitespace-nowrap">{lines[1]}</span>
        </span>
      )}
    </span>
  )
}

// 「ありがとう」の手紙の上の部分。word: 焦点を移す先(次の手紙に替えたとき)
export function ThanksFace({ light, as: Tag = 'p', wordRef }: { light: Pick<Light, 'at' | 'words'>; as?: 'p' | 'h1' | 'h2'; wordRef?: React.Ref<HTMLParagraphElement & HTMLHeadingElement> }) {
  const t = useTranslations('support.contrib.arrival')
  const tBadge = useTranslations('sdgs.badge')
  return (
    <>
      <Stamp at={light.at} lit />
      <p className="m-0 -mt-7 mr-[100px] text-body in-data-[text-size=large]:mr-[116px] leading-[1.6] text-mist">{t('from')}</p>
      <Tag ref={wordRef} tabIndex={-1} className="m-0 mt-3 text-hero font-bold leading-[1.3] whitespace-nowrap outline-none">{t('thanks')}</Tag>
      {light.words.length > 0 && (
        <div className="mt-5 flex flex-col gap-2">
          {light.words.map((word) => <p key={word} className="m-0 text-head leading-[1.6] text-pretty [word-break:auto-phrase]">{tBadge(word)}</p>)}
        </div>
      )}
    </>
  )
}

export function useProblemLabel(): (code: string) => string {
  const t = useTranslations('sdgs')
  return (code) => {
    const key = recordLabelKey(code)
    return key ? t(key) : code
  }
}

const TEXT = 'm-0 text-pretty [word-break:auto-phrase]'

export function LetterCard({ light, title: Title, close }: { light: Light; title: 'h1' | 'h2'; close?: ReactNode }) {
  const t = useTranslations('support.contrib')
  const locale = useLocale()
  const label = useProblemLabel()
  const on = light.at && t('resolvedOn', { date: formatNewsDate(light.at, locale) })
  const problems = light.codes.length > 0 ? light.codes.map(label) : [t('plain')]
  const known = light.codes.length > 0
  return (
    <div className="relative flex flex-col rounded-[4px] bg-paper p-6 text-ink">
      {close}
      {light.thanked && !light.withheld ? (
        <>
          <ThanksFace light={light} as={Title} />
          <div className="mt-8 flex flex-col gap-1 border-t border-dashed border-line-strong pt-4">
            {known && <p className="m-0 text-body text-mist">{t('solved')}</p>}
            {problems.map((p) => <p key={p} className={cx(TEXT, 'text-lead font-bold leading-[1.7]')}>{p}</p>)}
            <p className="m-0 text-body text-mist">{on}</p>
          </div>
        </>
      ) : (
        <>
          <Stamp at={light.at} lit={false} />
          {known && <p className="m-0 mt-4 text-body text-mist">{t('solved')}</p>}
          <Title className={cx(TEXT, 'mb-2 text-head font-bold leading-[1.6]', known ? 'mt-1' : 'mt-4')}>{problems.map((p) => <span key={p} className="block">{p}</span>)}</Title>
          {on && <p className="m-0 text-body text-mist">{on}</p>}
        </>
      )}
    </div>
  )
}

// 「この困りごとの世界の状況を見る」。困りごとが 2 つ以上の相談では、どれの状況かを添える
export function WorldLinks({ light, className }: { light: Light; className?: string }) {
  const t = useTranslations('support.contrib')
  const label = useProblemLabel()
  if (light.codes.length === 0) return null
  return (
    <ul className={cx('m-0 flex list-none flex-col divide-y divide-night-line border-y border-night-line p-0', className)}>
      {light.codes.map((code) => (
        <li key={code}>
          <Link href={`/support/contributions/${code}`} className="flex min-h-[56px] items-center justify-between gap-3 py-2 text-body text-white no-underline hover:underline">
            <span className="flex min-w-0 flex-col">
              <span>{t('toWorld')}</span>
              {light.codes.length > 1 && <span className="text-note text-on-night">{label(code)}</span>}
            </span>
            <RowArrow />
          </Link>
        </li>
      ))}
    </ul>
  )
}
