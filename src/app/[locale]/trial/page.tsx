'use client'

// 相談を書く流れを体験し、本番で AI に渡る文と表示例を端末内で見せる。
import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { AppHeader } from '@/components/app/AppShell'
import { Footer } from '@/components/app/Footer'
import { LineIcon } from '@/components/app/LineIcon'
import { Button, buttonClass, Card, Facts, Heading, Lead, Rows, Screen, TextArea, TextField } from '@/components/app/ui'
import { HeavyWordsNotice } from '@/components/consult/HeavyWordsNotice'
import { caseBodyForAi, DESCRIPTION_MAX, EXTRA_MAX } from '@/lib/domain/intake'
import { detectPiiSpans, PII_PLACEHOLDERS, type PiiCategory, type PiiSpan } from '@/lib/pii'
import { detectUrgency } from '@/lib/urgency'
import { ButtonLink } from '@/components/app/ButtonLink'

// 表示例に付ける大項目(住まい・地域 / 差別・不平等)
const MOCK_GOALS = [11, 10]

// 原文(色付き)またはマスク後(印に置き換え)を描く
function SpanText({ text, spans, masked }: { text: string; spans: PiiSpan[]; masked: boolean }) {
  const parts: ReactNode[] = []
  let cursor = 0
  spans.forEach((s, i) => {
    if (s.start > cursor) parts.push(<span key={`t${i}`}>{text.slice(cursor, s.start)}</span>)
    parts.push(
      <mark key={`m${i}`} className="rounded-[2px] bg-heat-2 px-1 text-ink">
        {masked ? PII_PLACEHOLDERS[s.cat] : text.slice(s.start, s.end)}
      </mark>,
    )
    cursor = s.end
  })
  if (cursor < text.length) parts.push(<span key="tail">{text.slice(cursor)}</span>)
  return <p className="m-0 whitespace-pre-wrap break-words text-lead leading-[1.9]">{parts}</p>
}

// 結果のまとまり。前のまとまりとは線で区切る
function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-8">
      <div className="flex flex-col gap-1">
        <Heading level={2}>{title}</Heading>
        {note && <span className="text-note leading-[1.7] text-mist">{note}</span>}
      </div>
      {children}
    </section>
  )
}

// 「本番ではこのあと」の 1 段。下に画面の表示例を置く
function NextStep({ number, title, description, exampleTag, children }: { number: number; title: string; description: string; exampleTag: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-4 py-6">
      <div className="flex items-baseline gap-4">
        <span className="w-6 shrink-0 text-title font-light leading-none tabular-nums text-night" aria-hidden>{number}</span>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-lead font-bold leading-[1.6]">{title}</span>
          <span className="text-body leading-[1.8] text-ink-soft">{description}</span>
        </div>
      </div>
      <Card className="flex flex-col gap-4 p-4">
        <span className="text-note text-mist">{exampleTag}</span>
        {children}
      </Card>
    </li>
  )
}

// 工夫の名前(専門の言葉)。説明の下に小さく添える
function GuardTerm({ children }: { children: ReactNode }) {
  return <span className="block text-note text-mist">{children}</span>
}

type Result = { body: string }

export default function TrialPage() {
  const t = useTranslations('consult.trial')
  const tWrite = useTranslations('consult.write')

  const [words, setWords] = useState('')
  const [since, setSince] = useState('')
  const [wish, setWish] = useState('')
  // 届けてみる時点の文を固定する。
  const [result, setResult] = useState<Result | null>(null)

  const urgent = detectUrgency([words, since, wish].join('\n'))
  const ready = words.trim().length > 0

  const top = () => window.scrollTo({ top: 0 })

  const fillSample = () => {
    setWords(t('sample.words'))
    setSince(t('sample.since'))
    setWish(t('sample.wish'))
  }

  const send = () => {
    if (!ready) return
    setResult({ body: caseBodyForAi({ description: words, since, wish }) })
    top()
  }

  const retry = () => {
    setResult(null)
    top()
  }

  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="flex flex-col gap-2">
          <span className="text-body text-mist">{t('badge')}</span>
          <Heading>{result ? t('resultTitle') : t('title')}</Heading>
          <Lead>{result ? t('resultLead') : t('subtitle')}</Lead>
        </div>
        <p className="m-0 rounded-tool bg-kinari p-4 text-body leading-[1.7]">{t('safe')}</p>

        {result ? (
          <ResultView result={result} onRetry={retry} />
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <Heading level={2}>{tWrite('wordsTitle')}</Heading>
              <div className="flex flex-col">
                <Button variant="quiet" className="self-start" onClick={fillSample}>{t('fillSample')}</Button>
                <span className="text-note leading-[1.7] text-mist">{t('sampleNote')}</span>
              </div>
            </div>
            {/* 要配慮個人情報は書かないでもらう(プライバシーポリシー) */}
            <div role="note" className="flex items-start gap-2 rounded-tool border-2 border-coral bg-coral-soft p-4 text-body leading-[1.7]">
              <LineIcon name="warn" size={20} className="mt-1 shrink-0 text-coral" />
              <div className="flex flex-col gap-1">
                <span className="font-bold text-coral-ink">{t('sensitiveTitle')}</span>
                <span>{t('sensitiveBody')}</span>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <TextArea label={tWrite('words')} value={words} maxLength={DESCRIPTION_MAX} onChange={(e) => setWords(e.target.value)} />
              <span className="self-end text-note text-mist">{tWrite('charCount', { count: words.length })}</span>
            </div>
            {urgent && <HeavyWordsNotice />}
            <TextField label={tWrite('since')} hint={tWrite('optional')} value={since} maxLength={EXTRA_MAX} onChange={(e) => setSince(e.target.value)} />
            <TextField label={tWrite('wish')} hint={tWrite('optional')} value={wish} maxLength={EXTRA_MAX} onChange={(e) => setWish(e.target.value)} />
            <Button variant="night" disabled={!ready} onClick={send}>{!ready ? t('needsWords') : t('submit')}</Button>
          </>
        )}
      </main>
      <Footer />
    </Screen>
  )

}

// 書いた内容と伏せた例、本番での守り方と表示例を見せる。
function ResultView({ result, onRetry }: { result: Result; onRetry: () => void }) {
  const t = useTranslations('consult.trial')
  const tOffers = useTranslations('consult.offers')
  const tSdgs = useTranslations('sdgs')
  const spans = detectPiiSpans(result.body)
  const counts = new Map<PiiCategory, number>()
  spans.forEach((s) => counts.set(s.cat, (counts.get(s.cat) ?? 0) + 1))
  return (
    <>
      <Part title={t('beforeTitle')} note={t('beforeNote')}>
        <SpanText text={result.body} spans={spans} masked={false} />
        <div className="flex flex-col gap-1">
          <span className="text-body font-bold leading-[1.7]">{t('readerTitle')}</span>
          <span className="text-body leading-[1.7] text-ink-soft">{t('readerBody')}</span>
        </div>
      </Part>

      <Part title={t('afterTitle')} note={t('afterNote')}>
        <SpanText text={result.body} spans={spans} masked />
        <Facts>
          <span className="text-ink">{spans.length > 0 ? t('foundCount', { count: spans.length }) : t('foundNone')}</span>
          {[...counts.entries()].map(([cat, n]) => <span key={cat}>{t(`categories.${cat}`)} × {n}</span>)}
        </Facts>
        <span className="text-note leading-[1.7] text-mist">{t('aiNote')}</span>
        <div role="note" className="flex items-start gap-2 text-body leading-[1.7]">
          <LineIcon name="warn" size={20} className="mt-0.5 shrink-0 text-coral" />
          <div className="flex flex-col gap-1">
            <span className="font-bold text-coral">{t('limitTitle')}</span>
            <span>{t('limitBody')}</span>
          </div>
        </div>
      </Part>

      <Part title={t('guardTitle')}>
        <p className="m-0 text-body leading-[1.7]">{t('guardLead')}<GuardTerm>{t('guardLeadTerm')}</GuardTerm></p>
        <Rows className="border-b-0">
          {(['guard1', 'guard2', 'guard3', 'guard4'] as const).map((key) => (
            <li key={key} className="flex items-start gap-2 py-4 text-body leading-[1.7]">
              <LineIcon name="check" size={20} className="mt-0.5 shrink-0 text-leaf-ink" />
              <span>{t(key)}<GuardTerm>{t(`${key}Term`)}</GuardTerm></span>
            </li>
          ))}
        </Rows>
      </Part>

      <Part title={t('nextTitle')} note={t('nextLead')}>
        <ol className="m-0 flex list-none flex-col divide-y divide-line border-t border-line p-0">
          <NextStep number={1} title={t('next1Title')} description={t('next1')} exampleTag={t('exampleTag')}>
            <div className="flex flex-col gap-1">
              <span className="text-body font-bold leading-[1.6]">{t('mockCaseTitle')}</span>
              <Facts>{MOCK_GOALS.map((goal) => <span key={goal}>{goal} {tSdgs(`category.${goal}`)}</span>)}</Facts>
            </div>
          </NextStep>

          <NextStep number={2} title={t('next2Title')} description={t('next2')} exampleTag={t('exampleTag')}>
            <div className="flex flex-col gap-1">
              <span className="text-lead font-bold leading-[1.6]">{t('mockOrgName')}</span>
              <span className="flex items-center gap-1 text-note text-leaf-ink"><LineIcon name="check" size={16} className="shrink-0" />{tOffers('interviewed')}</span>
            </div>
            <p className="m-0 text-body leading-[1.8]">{t('mockOfferMessage')}</p>
            {/* 申し出を選ぶ画面(cases/[id])と同じ並び。押せないので、紺の主ボタンにはしない */}
            <div className="flex flex-col" aria-hidden>
              <span className={buttonClass('outline', 'pointer-events-none py-2 text-center')}>{tOffers('choose', { name: t('mockOrgName') })}</span>
              <span className={buttonClass('quiet', 'pointer-events-none')}>{tOffers('pass')}</span>
            </div>
          </NextStep>

          <NextStep number={3} title={t('next3Title')} description={t('next3')} exampleTag={t('exampleTag')}>
            <div className="flex flex-col gap-2 text-body leading-[1.7]">
              <p className="m-0 max-w-[85%] self-start rounded-tool border border-line bg-paper px-4 py-2">{t('mockChatSupporter')}</p>
              <p className="m-0 max-w-[85%] self-end rounded-tool bg-heat-1 px-4 py-2">{t('mockChatUser')}</p>
            </div>
          </NextStep>
        </ol>
      </Part>

      <div className="grid gap-6 border-t border-line pt-8 sm:grid-cols-2 sm:gap-4">
        <div className="flex flex-col gap-2">
          <span className="text-note text-mist">{t('ctaConsultTitle')}</span>
          <ButtonLink href="/consult/new" variant="night">{t('ctaConsult')}</ButtonLink>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-note text-mist">{t('ctaSupportTitle')}</span>
          <ButtonLink href="/support/join" variant="outline">{t('ctaSupport')}</ButtonLink>
        </div>
      </div>
      <Button variant="quiet" onClick={onRetry} className="justify-self-center">{t('retry')}</Button>
    </>
  )
}
