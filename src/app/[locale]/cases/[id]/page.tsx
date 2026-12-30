'use client'

// 相談のホーム(盤 13)・申し出を選ぶ(盤 14)・一緒に進める(盤 15)・解決の確定とありがとう。
// 一番上に相談の題と進み具合を出し、相談者が次にすることを黄色の枠で囲む(#219、2026-12-23 代表の意見で紺の面をやめた)。
// 画面は相談の「いま」を映す。決めるのは本人で、大きな行動は1画面に1つ(設計原則 1・2)
import { Suspense, use, useCallback, useId, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { facePhotoPath, usePrivateImages } from '@/lib/client/usePrivateImages'
import { Link } from '@/i18n/navigation'
import { THANKS_WORDS, type ThanksWord } from '@/lib/domain/offers'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { ButtonLink } from '@/components/app/ButtonLink'
import { ReissueHandover } from '@/components/support/ReissueHandover'
import { SupporterConsentPanel } from '@/components/support/SupporterConsent'
import { Button, Chip, chipOff, chipOn, cx, Disclosure, DoneNote, ErrorNote, Facts, Frame, Heading, Lamps, Lead, MoreMenu, Notified, Opened, SectionLabel, spacingOf, Spinner, TextArea, Tip } from '@/components/app/ui'
import { LineIcon } from '@/components/app/LineIcon'
import { Thread } from '@/components/thread/Thread'
import { AskedReferrals, Referrals } from '@/components/consult/Referrals'
import { FacePhoto } from '@/components/supporters/FacePhoto'
import type { ConsulteeCaseView, ConsulteeOffer } from '@/lib/server/consulteeView'
import { caseTitle } from '@/lib/domain/intake'
import { HeavyWordsNotice } from '@/components/consult/HeavyWordsNotice'
import { ADDENDUM_MAX_CHARS, addendumDate, isBlankText, outcomeNeedsCheck } from '@/lib/domain/caseAddenda'
import { CANCEL_NOTE_MAX_CHARS, CANCEL_REASONS, type CancelReason } from '@/lib/domain/cancelReason'
import { useIndicatorLabel } from '@/lib/client/indicatorLabel'

// viaProxy: 代理で登録した団体のメンバーとして開いた(本人がまだ引き継いでいない)
type Payload = { case: ConsulteeCaseView; canDecide: boolean; viaProxy: boolean }

function Steps({ c }: { c: ConsulteeCaseView }) {
  const t = useTranslations('consult.case')
  const pending = c.offers.some((o) => o.status === 'PENDING')
  const stage = c.status === 'RESOLVED' ? 4 : c.status === 'MATCHED' ? 3 : pending ? 2 : 1
  const labels = ['written', 'delivered', 'offers', 'together', 'resolved'] as const
  return <Lamps strong count={labels.length} lit={stage + 1} current={stage} labels={labels.map((key) => t(`steps.${key}`))} label={t('stepsLabel')} />
}

// 届いた申し出の 1 件。相手の言葉が選ぶ手がかりなので 2 行まで見せ、全文と「今回は見送る」は開いた先に置く(docs/ui_rules.md「画面の文の量」)
function OfferCard({ offer, face, canChoose, full, onAct }: { offer: ConsulteeOffer; face: string | undefined; canChoose: boolean; full: boolean; onAct: (action: 'accept' | 'decline') => Promise<void> }) {
  const t = useTranslations('consult.offers')
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState(false)
  const bodyId = useId()
  const act = async (a: 'accept' | 'decline') => {
    setBusy(true)
    try { await onAct(a) } finally { setBusy(false) }
  }
  const individual = offer.kind === 'INDIVIDUAL'
  const checked = [offer.approved && t('interviewed'), offer.phoneVerified && t('phoneVerified')].filter(Boolean)
  const who = individual ? t('individualShort', { name: offer.name }) : offer.name
  return (
    <article className="flex flex-col gap-2 py-4">
      <h3 className="m-0 font-heading text-head font-normal leading-[1.5]">
        <button type="button" aria-expanded={opened} aria-controls={bodyId} onClick={() => setOpened((v) => !v)} className="flex min-h-[44px] w-full items-center gap-3 text-left">
          {/* eslint-disable-next-line @next/next/no-img-element -- Workers では next/image の最適化を使わない。写真は 512px の正方形 */}
          {offer.photoUrl && <img src={offer.photoUrl} alt="" loading="lazy" decoding="async" className="h-14 w-14 shrink-0 rounded-tool bg-heat-1 object-cover" />}
          {/* 顔写真があるときの形は、支え手が載せる画面(/support/profile)の見本と同じ */}
          <FacePhoto src={face} size="lg" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-bold text-pretty">{individual ? t(face ? 'individualShort' : 'individualName', { name: offer.name }) : offer.name}</span>
            {face && <span className="text-note text-mist">{t('individualKind')}</span>}
            {checked.length > 0 && (
              <span className="flex items-start gap-1 text-note text-leaf-ink">
                <LineIcon name="check" size={16} className="mt-1 shrink-0" />
                <span className="flex flex-wrap gap-x-4">{checked.map((f) => <span key={String(f)} className="text-balance">{f}</span>)}</span>
              </span>
            )}
          </span>
          <LineIcon name="down" size={20} className={cx('shrink-0 text-mist', opened && 'rotate-180')} />
        </button>
      </h3>
      {offer.invitedByName && <p className="m-0 text-note text-ink-soft">{t('invitedBy', { name: offer.invitedByName, guest: who })}</p>}
      <div id={bodyId} className="flex flex-col gap-2">
        <p className={cx('m-0 text-lead leading-[1.7]', opened ? 'whitespace-pre-wrap' : 'line-clamp-2')}>{offer.message}</p>
        {offer.remoteOk && <Facts><span>{t('remote')}</span></Facts>}
      </div>
      {canChoose && (
        <div className="flex flex-col">
          <Button disabled={busy || full} aria-label={offer.invitedByName ? t('agreeInviteLabel', { name: who }) : t('chooseLabel', { name: who })} onClick={() => void act('accept')}>{offer.invitedByName ? t('agreeInvite') : t('choose')}</Button>
          {/* 招かれた団体は相談者が呼んだ相手ではないので、断る道をいつも見せる。もう選べないときも、できるのはこれだけなので見せる */}
          {(opened || full || offer.invitedByName) && <Button variant="quiet" disabled={busy} onClick={() => void act('decline')} className="self-center">{t('pass')}</Button>}
        </div>
      )}
    </article>
  )
}

// 保存できていない経過の下書き。failed: 解決は決まったが、経過の保存に失敗した
type OutcomeDraft = { text: string; failed: boolean }

// 講じた対策とその後の経過の欄。解決を確定するときと、解決のあとの両方で使う。
// 書かなくてもよいので、たたんでおく(「解決した」のボタンを、最初の 1 画面から押し出さない)
// stillNeedHelp: 命・暴力にかかわる言葉が書かれたときに出す、まだ困っている人への案内
function OutcomeField({ title, defaultOpen, stillNeedHelp, value, onChange, children }: { title: string; defaultOpen?: boolean; stillNeedHelp: string; value: string; onChange: (text: string) => void; children?: ReactNode }) {
  const t = useTranslations('consult.outcome')
  return (
    <div className="border-y border-line">
      <Disclosure title={title} defaultOpen={defaultOpen}>
        <TextArea compact style={{ fieldSizing: 'content' }} label={t('label')} placeholder={t('placeholder')} maxLength={ADDENDUM_MAX_CHARS} value={value} onChange={(e) => onChange(e.target.value)} />
        {outcomeNeedsCheck(value) && <HeavyWordsNotice body={stillNeedHelp} />}
        <p className="m-0 text-note leading-[1.8] text-mist">{t('note')}</p>
        {children}
      </Disclosure>
    </div>
  )
}

function ResolvePanel({ caseId, onDone }: { caseId: string; onDone: (unsaved: OutcomeDraft | null) => Promise<void> }) {
  const t = useTranslations('consult.resolve')
  const tOutcome = useTranslations('consult.outcome')
  const outcomeOpen = useReadyMe()?.caseOutcomeOpen === true
  const [outcome, setOutcome] = useState('')
  const [words, setWords] = useState<ThanksWord[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (action: 'confirmResolved' | 'notYet') => {
    setBusy(true)
    setError(null)
    try {
      const sent = await apiFetch<{ outcomeSaved?: boolean }>(`/api/cases/${caseId}/actions`, { method: 'POST', json: { action, ...(action === 'confirmResolved' && { thanks: words, ...(outcomeOpen && { outcome }) }) } })
      await onDone(sent.outcomeSaved === false ? { text: outcome, failed: true } : null)
    } catch (e) {
      // 返事が届かずに押し直したときなど、もう解決になっている。読み直し、書いた経過が保存されていなければ下書きとして残す
      if (action === 'confirmResolved' && e instanceof ApiError && e.status === 409) await onDone(!isBlankText(outcome) ? { text: outcome, failed: false } : null)
      else setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Frame kind="turn" title={t('title')}>
      <Lead>{t('thanks')}</Lead>
      <ThanksWords words={words} onChange={setWords} />
      {outcomeOpen && <OutcomeField title={tOutcome('writeOptional')} stillNeedHelp={tOutcome('stillNeedHelp')} value={outcome} onChange={setOutcome} />}
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-col">
        <Button disabled={busy} onClick={() => void act('confirmResolved')}>{t('confirm')}</Button>
        <Button variant="quiet" disabled={busy} onClick={() => void act('notYet')} className="self-center">{t('notYet')}</Button>
      </div>
    </Frame>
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
    <Frame kind="done" title={t('thanksLaterTitle')}>
      <Lead>{t('thanksLaterLead')}</Lead>
      <ThanksWords words={words} onChange={setWords} />
      <ErrorNote>{error}</ErrorNote>
      <Button variant="night" disabled={busy || words.length === 0} onClick={() => void send()}>{t('thanksSend')}</Button>
    </Frame>
  )
}

// 解決のあと、まだ経過を書いていないときに出す(確定のときに書かなかった人と、自動で解決になった相談のため)
function OutcomePanel({ caseId, draft, onDone }: { caseId: string; draft: OutcomeDraft | null; onDone: () => Promise<void> }) {
  const t = useTranslations('consult.outcome')
  const [text, setText] = useState(draft?.text ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(draft?.failed ? t('failedAfterResolve') : null)
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/cases/${caseId}/actions`, { method: 'POST', json: { action: 'outcome', outcome: text } })
      await onDone()
    } catch (e) {
      // もう書いてある(別の画面で書いたなど)。読み直して、書いてある経過を出す
      if (e instanceof ApiError && e.code === 'ALREADY') await onDone()
      else setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <OutcomeField title={t('write')} stillNeedHelp={t('askAgain')} defaultOpen={draft !== null} value={text} onChange={setText}>
      <ErrorNote>{error}</ErrorNote>
      <Button variant="night" disabled={busy || isBlankText(text)} onClick={() => void save()}>{t('save')}</Button>
    </OutcomeField>
  )
}

function ThanksWords({ words, onChange }: { words: ThanksWord[]; onChange: (next: ThanksWord[]) => void }) {
  const tBadge = useTranslations('sdgs.badge')
  return (
    <div className="flex flex-wrap gap-2">
      {THANKS_WORDS.map((w) => {
        const on = words.includes(w)
        return (
          <button key={w} type="button" aria-pressed={on} onClick={() => onChange(on ? words.filter((x) => x !== w) : [...words, w])} className={cx('min-h-[44px] rounded-tool px-4 text-body', on ? chipOn : chipOff)}>
            {tBadge(w)}
          </button>
        )
      })}
    </div>
  )
}

// 相談を取り消す(#241)。理由を 1 つ選んでもらう。文章は書かなくてもよい。初めはどれも選んでおかない(選び間違いを数えないため)
// matched: 支援中(支え手とやりとりしている)。申し出を待っているときと、説明とボタンの言葉を分ける
function CancelPanel({ caseId, matched, title, onBack, onDone }: { caseId: string; matched: boolean; title: string; onBack: () => void; onDone: () => Promise<void> }) {
  const t = useTranslations('consult.cancel')
  const [reason, setReason] = useState<CancelReason | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancel = async () => {
    if (!reason) {
      setError(t('reasonRequired'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/cases/${caseId}/actions`, { method: 'POST', json: { action: 'cancel', reason, note } })
      await onDone()
    } catch {
      setError(t(matched ? 'failedMatched' : 'failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Frame kind="alert" title={title}>
      <Lead>{t(matched ? 'leadMatched' : 'lead')}</Lead>
      <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
        <legend className={cx('p-0 text-body font-bold', spacingOf(t('reasonLabel')))}>{t('reasonLabel')}</legend>
        {CANCEL_REASONS.map((r) => (
          <label key={r} className="flex min-h-[48px] cursor-pointer items-center gap-4 text-body">
            <input type="radio" name="cancel-reason" checked={reason === r} onChange={() => { setReason(r); setError(null) }} className="m-0 h-5 w-5 shrink-0 accent-night" />
            {t(`reasons.${r}`)}
          </label>
        ))}
      </fieldset>
      <TextArea label={t('note')} compact maxLength={CANCEL_NOTE_MAX_CHARS} value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="m-0 text-note leading-[1.8] text-mist">{t('whoReads')}</p>
      <ErrorNote>{error}</ErrorNote>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
        <Button variant="danger" disabled={busy} onClick={() => void cancel()}>{t(matched ? 'submitMatched' : 'submit')}</Button>
        <Button variant="outline" disabled={busy} onClick={onBack}>{t('back')}</Button>
      </div>
    </Frame>
  )
}

// 代理の相談で、2段階認証がまだのとき(#229)。支える側の相談の画面と同じ案内を出す
function NeedsSecondCheck() {
  const t = useTranslations('support')
  return (
    <div className="flex flex-col items-start gap-2">
      <Lead>{t('case.lockedBody')}</Lead>
      <ButtonLink href="/me" variant="quiet" className="text-left">{t('find.lockedLink')}</ButtonLink>
    </div>
  )
}

type CaseLoad = { data: Payload | null; loadError: unknown; reload: () => Promise<void> }

function CaseInner({ id, data, loadError, reload }: { id: string } & CaseLoad) {
  const t = useTranslations('consult.case')
  const tThread = useTranslations('consult.thread')
  const tOffers = useTranslations('consult.offers')
  const tOutcome = useTranslations('consult.outcome')
  const tRow = useTranslations('app.talkRow')
  const locale = useLocale()
  const label = useIndicatorLabel()
  const params = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  // 見送った申し出(見送ると、その申し出が一覧から消える)
  const [passed, setPassed] = useState<string | null>(null)
  // 「その他の操作」で開いた枠
  const [opened, setOpened] = useState<'cancel' | 'reissue' | null>(null)
  const outcomeOpen = useReadyMe()?.caseOutcomeOpen === true
  const [outcomeDraft, setOutcomeDraft] = useState<OutcomeDraft | null>(null)
  // 相手の書いた言葉で終わっている(こちらが返す番)。やりとりの枠を黄色にする
  const [replyDue, setReplyDue] = useState(false)
  const loadMessage = loadError ? (loadError instanceof ApiError && loadError.status === 404 ? t('notFound') : t('loadFailed')) : null
  // 個人の支え手の顔写真(#178)。見てよいかは API が毎回確かめる
  const images = usePrivateImages((data?.case.offers ?? []).filter((o) => o.facePhoto).map((o) => facePhotoPath(id, o.id)))

  const actOnOffer = async (offer: ConsulteeOffer, action: 'accept' | 'decline') => {
    setError(null)
    setPassed(null)
    try {
      await apiFetch(`/api/cases/${id}/offers/${offer.id}`, { method: 'POST', json: { action } })
      if (action === 'decline') setPassed(tOffers('passed', { name: offer.kind === 'INDIVIDUAL' ? tOffers('individualShort', { name: offer.name }) : offer.name }))
      await reload()
    } catch (e) {
      setError(tOffers(e instanceof ApiError && e.code === 'MAX_REACHED' ? 'full' : e instanceof ApiError && e.code === 'SUPPORTER_UNAVAILABLE' ? 'unavailable' : 'failed'))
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
  // 選べる残りの数。まだ選んでいなければ上限、もう選べなければそのことを書く(ボタンが押せないわけ)
  const room = full ? tOffers('chosenAll', { max: c.maxSupporters }) : c.acceptedCount > 0 ? tOffers('left', { count: c.maxSupporters - c.acceptedCount }) : tOffers('upTo', { max: c.maxSupporters })
  // 申し出を選んでいるあいだは、ほかの操作を「…」にまとめる。申し出を待っているあいだは、知らせの設定が次にすることなので下に出す
  const notifyInMenu = c.status === 'OPEN' && choosing
  // 選ぶ申し出があるあいだは、提案をたたむ。緊急の相談は、いますぐかけられる電話の窓口が入ることがあるので、いつも開いて出す
  const foldReferrals = c.status === 'OPEN' && choosing && !c.urgent
  const canEnd = open && data.canDecide
  const endLabel = c.status === 'MATCHED' ? t('cancelMatched') : t('cancel')
  // 解決の報告に答える番。黄色の枠は 1 つの画面に 1 つなので、このときはやりとりの枠を黄色にしない
  const askingResolved = c.status === 'MATCHED' && c.supporterResolvedAt !== null && data.canDecide

  return (
    <>
      <div className="flex flex-col gap-4">
        <div className="-mb-2 flex items-center justify-between gap-4">
          <Link href="/home" className="-ml-1 inline-flex min-h-[44px] items-center gap-1 text-body text-night no-underline"><LineIcon name="back" size={20} />{t('home')}</Link>
          {(notifyInMenu || canEnd) && (
            <MoreMenu label={t('more')}>
              {notifyInMenu && <ButtonLink href="/me" variant="quiet">{t('notifyMe')}</ButtonLink>}
              {canEnd && data.viaProxy && <Button variant="quiet" onClick={() => setOpened('reissue')}>{t('reissue')}</Button>}
              {canEnd && <Button variant="quiet" onClick={() => setOpened('cancel')}>{endLabel}</Button>}
            </MoreMenu>
          )}
        </div>
        <div className="flex flex-col gap-1">
          {c.subjectName && <span className="text-body text-mist">{t('subjectOrg', { name: c.subjectName })}</span>}
          <Heading size={3} sentence>{title}</Heading>
        </div>
        <Steps c={c} />
      </div>

      {canEnd && data.viaProxy && opened === 'reissue' && (
        <Opened label={t('reissue')}>
          <Frame kind="alert" title={t('reissue')}><ReissueHandover path={`/api/cases/${c.id}/handover-code`} onClose={() => setOpened(null)} /></Frame>
        </Opened>
      )}

      {canEnd && opened === 'cancel' && (
        <Opened label={endLabel}>
          <CancelPanel
            caseId={c.id}
            matched={c.status === 'MATCHED'}
            title={endLabel}
            onBack={() => setOpened(null)}
            onDone={async () => {
              setOpened(null)
              setPassed(null)
              await reload()
            }}
          />
        </Opened>
      )}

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
      {c.stoppedSupporter && <p className="m-0 rounded-tool border-2 border-line bg-paper p-4 text-body leading-[1.8]">{tThread('system.supporterStoppedAlone', { name: c.stoppedSupporter })}</p>}
      {c.status === 'OPEN' && waiting.length === 0 && !justSent && <Lead>{t('nextOpen')}</Lead>}
      {askingResolved && <ResolvePanel caseId={c.id} onDone={async (unsaved) => { setOutcomeDraft(unsaved); await reload() }} />}
      {c.status === 'RESOLVED' && (
        <p className="m-0 flex items-start gap-2 rounded-tool border-2 border-leaf bg-leaf-soft p-4 text-leaf-ink">
          <LineIcon name="check" size={20} className="mt-1 shrink-0" />
          <span className="flex flex-col gap-1"><span className="text-lead font-bold">{t('resolved')}</span>{c.thanked && <span className="text-body">{t('thanksSent')}</span>}</span>
        </p>
      )}
      {/* 取り消したこと。支え手とやりとりしていた相談は、押したボタンと同じ「終える」で書く */}
      <Notified>
        {c.status === 'CANCELLED' && <p className="m-0 rounded-tool border-2 border-line-strong bg-paper p-4 text-lead font-bold">{chosen.length > 0 ? t('ended') : t('cancelled')}</p>}
      </Notified>
      {c.status === 'RESOLVED' && !c.thanked && data.canDecide && c.canThank && <ThanksPanel caseId={c.id} onDone={reload} />}
      {outcomeOpen && c.status === 'RESOLVED' && !c.outcome && data.canDecide && <OutcomePanel caseId={c.id} draft={outcomeDraft} onDone={reload} />}

      <DoneNote>{passed}</DoneNote>
      {choosing && (
        <Frame kind="turn" title={<span className="whitespace-nowrap">{tOffers('arrived', { count: waiting.length })}</span>} aside={<span className="flex items-center gap-2 text-note">{room}<Tip label={tOffers('tipLabel')}>{tOffers('tip')}</Tip></span>} list>
          {waiting.map((o) => <OfferCard key={o.id} offer={o} face={images.get(facePhotoPath(id, o.id))} canChoose={data.canDecide} full={full} onAct={(a) => actOnOffer(o, a)} />)}
        </Frame>
      )}

      {chosen.length > 0 && (
        <Frame kind={replyDue && !choosing && !askingResolved ? 'turn' : 'plain'} title={c.status === 'RESOLVED' ? t('togetherDone') : t('together')}>
          <Facts className="text-body">
            {chosen.map((o) => <span key={o.id} className="flex min-w-0 items-center gap-2 text-ink"><FacePhoto src={images.get(facePhotoPath(id, o.id))} size="md" />{o.withdrawn ? tRow('formerUser') : o.name}{o.acceptedOrder === 1 && <span className="text-note text-mist">{tOffers('lead')}</span>}</span>)}
          </Facts>
          {/* 相談の状態が変わったら(解決・取り消し)、やりとりを読み直して入力欄を閉じる */}
          <Thread key={c.status} caseId={c.id} onReplyDue={setReplyDue} />
        </Frame>
      )}

      {c.status === 'OPEN' && !foldReferrals && <Referrals caseId={c.id} canDecide={data.canDecide} asked={c.referrals} onAddendum={reload} />}

      <div className="divide-y divide-line border-y border-line">
        {foldReferrals && <Referrals caseId={c.id} canDecide={data.canDecide} asked={c.referrals} onAddendum={reload} folded />}
        {c.status === 'MATCHED' && <AskedReferrals asked={c.referrals} />}
        {/* 自分の文は、読み返したいときに開く */}
        <Disclosure title={t('whatYouWrote')}>
          {chips.length > 0 && <Facts>{chips.map((text) => <Chip key={text}>{text}</Chip>)}</Facts>}
          <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{c.description}</p>
          {/* 届けたあとの書き足し(#193、盤 K3)。元の文の下に古い順で */}
          {c.addenda.map((a) => (
            <div key={a.id} className="flex flex-col gap-1 border-t border-line pt-4">
              <span className="text-note text-mist">{t('addedOn', { date: addendumDate(a.createdAt, locale) })}</span>
              <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{a.body}</p>
            </div>
          ))}
        </Disclosure>
        {c.outcome && (
          <Disclosure title={tOutcome('title')} defaultOpen>
            <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{c.outcome.body}</p>
          </Disclosure>
        )}
      </div>

      {c.status === 'OPEN' && !choosing && <ButtonLink href="/me" variant="quiet" className="justify-self-start text-left">{t('notifyMe')}</ButtonLink>}
      <ErrorNote>{error ?? loadMessage}</ErrorNote>
    </>
  )
}

function CaseScreen({ id }: { id: string }) {
  const fetchCase = useCallback(() => apiFetch<Payload>(`/api/cases/${id}`), [id])
  const { data, error: loadError, reload } = useLoad(fetchCase)
  const code = loadError instanceof ApiError ? loadError.code : undefined
  // 代理の相談は、支える側と同じ関門を通る(#229)。同意がまだなら、支える側の画面と同じ同意の画面を出す
  if (code === 'SUPPORTER_CONSENT_REQUIRED') return <SupporterConsentPanel />
  return (
    <AppFrame>
      {code === 'MFA_REQUIRED' ? <NeedsSecondCheck /> : (
        <Suspense fallback={<Spinner />}>
          <CaseInner id={id} data={data} loadError={loadError} reload={reload} />
        </Suspense>
      )}
    </AppFrame>
  )
}

export default function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return (
    <RequireMe>
      {/* 支え手向け利用規約に同意したら、相談を読み直す */}
      {(me) => <CaseScreen key={String(me.supporterConsentUpToDate)} id={id} />}
    </RequireMe>
  )
}
