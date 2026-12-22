'use client'

// 相談のホーム(盤 13)・申し出を選ぶ(盤 14)・一緒に進める(盤 15)・解決の確定とありがとう。
// 一番上の紺の面に、いま知りたいこと(届いた申し出の数か、相談の題)と進み具合を出す(#219)。
// 画面は相談の「いま」を映す。決めるのは本人で、大きな行動は1画面に1つ(設計原則 1・2)
import { Suspense, use, useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { THANKS_WORDS, type ThanksWord } from '@/lib/domain/offers'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { Button, Card, Chip, chipOff, chipOn, cx, ErrorNote, Facts, Heading, Lamps, Lead, NightBand, SectionLabel, Spinner, Tip } from '@/components/app/ui'
import { LineIcon } from '@/components/app/LineIcon'
import { Thread } from '@/components/thread/Thread'
import { Referrals } from '@/components/consult/Referrals'
import type { ConsulteeCaseView, ConsulteeOffer } from '@/lib/server/consulteeView'
import { caseTitle } from '@/lib/domain/intake'
import { addendumDate } from '@/lib/domain/caseAddenda'
import { useIndicatorLabel } from '@/lib/client/indicatorLabel'

type Payload = { case: ConsulteeCaseView; canDecide: boolean }

function Steps({ c }: { c: ConsulteeCaseView }) {
  const t = useTranslations('consult.case')
  const pending = c.offers.some((o) => o.status === 'PENDING')
  const stage = c.status === 'RESOLVED' ? 4 : c.status === 'MATCHED' ? 3 : pending ? 2 : 1
  const labels = ['written', 'delivered', 'offers', 'together', 'resolved'] as const
  return <Lamps onNight count={labels.length} lit={stage + 1} current={stage} labels={labels.map((key) => t(`steps.${key}`))} label={t('stepsLabel')} />
}

// 届いた申し出の 1 件。写真のある団体は写真を大きく出し、ない団体は名前から始める(#219)
function OfferCard({ offer, canChoose, full, onAct }: { offer: ConsulteeOffer; canChoose: boolean; full: boolean; onAct: (action: 'accept' | 'decline') => Promise<void> }) {
  const t = useTranslations('consult.offers')
  const [busy, setBusy] = useState(false)
  const act = async (a: 'accept' | 'decline') => {
    setBusy(true)
    try { await onAct(a) } finally { setBusy(false) }
  }
  const individual = offer.kind === 'INDIVIDUAL'
  const facts = [offer.approved && t('interviewed'), offer.phoneVerified && t('phoneVerified'), offer.remoteOk && t('remote')].filter(Boolean)
  const who = individual ? t('individualShort', { name: offer.name }) : offer.name
  return (
    <article className="flex flex-col gap-4 border-t border-line pt-6 first:border-t-0 first:pt-0">
      {/* eslint-disable-next-line @next/next/no-img-element -- Workers では next/image の最適化を使わない。写真は 512px の正方形 */}
      {offer.photoUrl && <img src={offer.photoUrl} alt="" loading="lazy" decoding="async" className="aspect-video w-full rounded-tool bg-heat-1 object-cover" />}
      <div className="flex flex-col gap-1">
        <Heading level={2}>{individual ? t('individualName', { name: offer.name }) : offer.name}</Heading>
        {facts.length > 0 && (
          <span className="flex items-start gap-1 text-t12 text-leaf-ink">
            <LineIcon name="check" size={16} className="mt-0.5 shrink-0" />
            <span className="flex flex-wrap gap-x-4">{facts.map((f) => <span key={String(f)}>{f}</span>)}</span>
          </span>
        )}
      </div>
      {offer.invitedByName && <p className="m-0 text-t14 text-ink-soft">{t('invitedBy', { name: offer.invitedByName })}</p>}
      <p className="m-0 whitespace-pre-wrap text-t16 leading-[1.8]">{offer.message}</p>
      {canChoose && (
        <div className="flex flex-col">
          <Button disabled={busy || full} onClick={() => void act('accept')}>{offer.invitedByName ? t('agreeInvite', { name: who }) : t('choose', { name: who })}</Button>
          <Button variant="quiet" disabled={busy} onClick={() => void act('decline')} className="self-center">{t('pass')}</Button>
        </div>
      )}
    </article>
  )
}

function ResolvePanel({ caseId, onDone }: { caseId: string; onDone: () => Promise<void> }) {
  const t = useTranslations('consult.resolve')
  const [words, setWords] = useState<ThanksWord[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (action: 'confirmResolved' | 'notYet') => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/cases/${caseId}/actions`, { method: 'POST', json: { action, thanks: action === 'confirmResolved' ? words : undefined } })
      await onDone()
    } catch {
      setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="flex flex-col gap-4 p-6">
      <Heading level={2}>{t('title')}</Heading>
      <Lead>{t('thanks')}</Lead>
      <ThanksWords words={words} onChange={setWords} />
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-col">
        <Button disabled={busy} onClick={() => void act('confirmResolved')}>{t('confirm')}</Button>
        <Button variant="quiet" disabled={busy} onClick={() => void act('notYet')} className="self-center">{t('notYet')}</Button>
      </div>
    </Card>
  )
}

// 解決のあと、まだありがとうを贈っていないときに出す(確定のときに選ばなかった人のため)
function ThanksPanel({ caseId, onDone }: { caseId: string; onDone: () => Promise<void> }) {
  const t = useTranslations('consult.resolve')
  const [words, setWords] = useState<ThanksWord[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/cases/${caseId}/actions`, { method: 'POST', json: { action: 'thanks', thanks: words } })
      await onDone()
    } catch {
      setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="flex flex-col gap-4 p-6">
      <Heading level={2}>{t('thanksLaterTitle')}</Heading>
      <Lead>{t('thanksLaterLead')}</Lead>
      <ThanksWords words={words} onChange={setWords} />
      <ErrorNote>{error}</ErrorNote>
      <Button variant="night" disabled={busy || words.length === 0} onClick={() => void send()}>{t('thanksSend')}</Button>
    </Card>
  )
}

function ThanksWords({ words, onChange }: { words: ThanksWord[]; onChange: (next: ThanksWord[]) => void }) {
  const tBadge = useTranslations('sdgs.badge')
  return (
    <div className="flex flex-wrap gap-2">
      {THANKS_WORDS.map((w) => {
        const on = words.includes(w)
        return (
          <button key={w} type="button" aria-pressed={on} onClick={() => onChange(on ? words.filter((x) => x !== w) : [...words, w])} className={cx('min-h-[44px] rounded-tool px-4 text-t14', on ? chipOn : chipOff)}>
            {tBadge(w)}
          </button>
        )
      })}
    </div>
  )
}

function CaseInner({ id }: { id: string }) {
  const t = useTranslations('consult.case')
  const tOffers = useTranslations('consult.offers')
  const locale = useLocale()
  const label = useIndicatorLabel()
  const params = useSearchParams()
  const fetchCase = useCallback(() => apiFetch<Payload>(`/api/cases/${id}`), [id])
  const { data, error: loadError, reload } = useLoad(fetchCase)
  const [error, setError] = useState<string | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)
  const loadMessage = loadError ? (loadError instanceof ApiError && loadError.status === 404 ? t('notFound') : t('loadFailed')) : null

  const actOnOffer = async (offerId: string, action: 'accept' | 'decline') => {
    setError(null)
    try {
      await apiFetch(`/api/cases/${id}/offers/${offerId}`, { method: 'POST', json: { action } })
      await reload()
    } catch (e) {
      setError(tOffers(e instanceof ApiError && e.code === 'MAX_REACHED' ? 'full' : e instanceof ApiError && e.code === 'SUPPORTER_UNAVAILABLE' ? 'unavailable' : 'failed'))
    }
  }
  const cancel = async () => {
    try {
      await apiFetch(`/api/cases/${id}/actions`, { method: 'POST', json: { action: 'cancel' } })
      setCancelOpen(false)
      await reload()
    } catch {
      setError(t('cancelFailed'))
    }
  }

  if (!data && loadMessage) return <Lead>{loadMessage}</Lead>
  if (!data) return <Spinner />
  const c = data.case
  const open = c.status === 'OPEN' || c.status === 'MATCHED'
  const waiting = c.offers.filter((o) => o.status === 'PENDING')
  const chosen = c.offers.filter((o) => o.status === 'ACCEPTED')
  const full = c.acceptedCount >= c.maxSupporters
  const justSent = params.get('sent') === '1'
  // 本人が選んだもの(v2 の初めの相談だけ)と題は画面の言語で出す(保存してあるのは日本語)。AI が選んだ指標は相談者の画面に出さない
  const chips = c.indicators.map((code, i) => label(c.subjectType, code) ?? c.indicatorTexts[i] ?? code)
  const title = caseTitle({ locale, savedTitle: c.title, firstIndicatorLabel: c.indicators[0] ? label(c.subjectType, c.indicators[0]) : null, ownWords: c.description })

  const choosing = waiting.length > 0 && open

  return (
    <>
      <NightBand className="pt-2 desk:pt-4">
        <Link href="/home" className="-ml-1 inline-flex min-h-[44px] items-center gap-1 self-start text-t14 text-on-night no-underline"><LineIcon name="back" size={20} />{t('home')}</Link>
        <div className="flex flex-col gap-2">
          {c.subjectName && <span className="text-t14 text-on-night">{t('subjectOrg', { name: c.subjectName })}</span>}
          <Heading className="text-balance">{choosing ? tOffers('arrived', { count: waiting.length }) : title}</Heading>
          {choosing && <p className="m-0 text-t14 text-on-night text-balance">{title}</p>}
        </div>
        <Steps c={c} />
      </NightBand>

      {justSent && c.status === 'OPEN' && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <SectionLabel>{t('delivered')}</SectionLabel>
            <Tip label={t('deliveredTipLabel')}>{c.isMinor ? t('deliveredTipMinor') : t('deliveredTip')}</Tip>
          </div>
          <Lead>{t('deliveredLead')}</Lead>
        </div>
      )}

      {/* いまの段階で次にすること(画面の見直し 所見 6) */}
      {c.status === 'OPEN' && waiting.length === 0 && !justSent && <Lead>{t('nextOpen')}</Lead>}
      {c.status === 'MATCHED' && c.supporterResolvedAt && data.canDecide && <ResolvePanel caseId={c.id} onDone={reload} />}
      {c.status === 'RESOLVED' && <p className="m-0 flex items-center gap-2 text-t16 font-bold text-leaf-ink"><LineIcon name="check" size={20} />{t('resolved')}</p>}
      {c.status === 'RESOLVED' && !c.thanked && data.canDecide && chosen.length > 0 && <ThanksPanel caseId={c.id} onDone={reload} />}
      {c.status === 'RESOLVED' && c.thanked && <Lead>{t('thanksSent')}</Lead>}

      {choosing && (
        <section className="flex flex-col gap-6">
          <div className="flex items-center gap-2 text-t14 text-mist">
            {tOffers('upTo', { max: c.maxSupporters, count: c.acceptedCount })}
            <Tip label={tOffers('tipLabel')}>{tOffers('tip')}</Tip>
          </div>
          <div className="flex flex-col gap-6">
            {waiting.map((o) => <OfferCard key={o.id} offer={o} canChoose={data.canDecide} full={full} onAct={(a) => actOnOffer(o.id, a)} />)}
          </div>
        </section>
      )}

      {chosen.length > 0 && (
        <section className={cx('flex flex-col gap-4', choosing && 'border-t border-line pt-6')}>
          <SectionLabel>{c.status === 'RESOLVED' ? t('togetherDone') : t('together')}</SectionLabel>
          <Facts className="text-t14">
            {chosen.map((o) => <span key={o.id} className="text-ink">{o.name}{o.acceptedOrder === 1 && <span className="ml-2 text-t12 text-mist">{tOffers('lead')}</span>}</span>)}
          </Facts>
          {/* 相談の状態が変わったら(解決・取り消し)、やりとりを読み直して入力欄を閉じる */}
          <Thread key={c.status} caseId={c.id} />
        </section>
      )}

      {c.status === 'OPEN' && <Referrals caseId={c.id} canDecide={data.canDecide} consented={c.consentedReferralIds} onAddendum={reload} />}

      {/* 自分の文は、読み返したいときに開く */}
      <details className="group border-y border-line">
        <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 text-t14 [&::-webkit-details-marker]:hidden">
          {t('whatYouWrote')}<LineIcon name="down" size={20} className="shrink-0 group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-4 pb-6">
          {chips.length > 0 && <Facts>{chips.map((text) => <Chip key={text}>{text}</Chip>)}</Facts>}
          <p className="m-0 whitespace-pre-wrap text-t16 leading-[1.8]">{c.description}</p>
          {/* 届けたあとの書き足し(#193、盤 K3)。元の文の下に古い順で */}
          {c.addenda.map((a) => (
            <div key={a.id} className="flex flex-col gap-1 border-t border-line pt-4">
              <span className="text-t12 text-mist">{t('addedOn', { date: addendumDate(a.createdAt, locale) })}</span>
              <p className="m-0 whitespace-pre-wrap text-t16 leading-[1.8]">{a.body}</p>
            </div>
          ))}
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-x-6">
        {c.status === 'OPEN' && <Link href="/me" className="inline-flex min-h-[44px] items-center text-t14 text-night underline underline-offset-4">{t('notifyMe')}</Link>}
        {open && data.canDecide && !cancelOpen && <Button variant="quiet" onClick={() => setCancelOpen(true)}>{c.status === 'MATCHED' ? t('cancelMatched') : t('cancel')}</Button>}
      </div>
      {open && data.canDecide && cancelOpen && (
        <Card className="flex flex-col gap-4 p-6">
          <Lead>{t('cancelConfirm')}</Lead>
          <div className="flex gap-4">
            <Button variant="danger" onClick={() => void cancel()} className="flex-1">{t('cancelYes')}</Button>
            <Button variant="outline" onClick={() => setCancelOpen(false)} className="flex-1">{t('back')}</Button>
          </div>
        </Card>
      )}
      <ErrorNote>{error ?? loadMessage}</ErrorNote>
    </>
  )
}

export default function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return (
    <RequireMe>
      {() => (
        <AppFrame>
          <Suspense fallback={<Spinner />}>
            <CaseInner id={id} />
          </Suspense>
        </AppFrame>
      )}
    </RequireMe>
  )
}
