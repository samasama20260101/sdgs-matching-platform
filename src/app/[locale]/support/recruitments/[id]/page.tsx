'use client'

// 支える｜手伝いの募集の詳細と応募(#242)。団体に渡すのは、本名と、本人がここで選んだ項目だけ(支え手向け利用規約 第5条2項)。
// 選ぶ欄は、はじめは全部外しておく。何が伝わるかは、項目の名前だけでなく値も見せる
import { use, useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, Chip, ErrorNote, Heading, SectionLabel, Spinner, TextArea, Tip } from '@/components/app/ui'
import { BackLink, Check } from '@/components/support/formParts'
import { RecruitmentFacts, useHomeRegionText, useSkillText } from '@/components/support/recruit'
import { APPLICATION_NOTE_MAX, type ApplicationStatus } from '@/lib/domain/recruitment'
import type { RecruitmentItem, RegionName } from '@/lib/server/recruitments'

type Share = { name: string; photo: boolean; skillAreas: string[]; region: { country: string; code: string | null; name: RegionName | null }; remoteOk: boolean }
type Detail = { recruitment: RecruitmentItem; match: boolean; application: { id: string; status: ApplicationStatus } | null; ownOrganization: boolean; phoneVerified: boolean; mailOff: boolean; share: Share }

const CODES = ['CLOSED', 'FULL', 'DECIDED', 'OWN_ORGANIZATION', 'PHONE_REQUIRED', 'RATE_LIMIT'] as const

type Result = 'APPLIED' | 'APPLIED_WITHOUT_MAIL' | 'REFUSED'

// mail: 「メール」の通知がオフの人に、結果をメールで受け取るかを聞く(ASK)。アドレスのない人には、見る場所だけを書く(NO_ADDRESS)
function ApplyForm({ id, share, organization, mail, onDone }: { id: string; share: Share; organization: string; mail: 'ON' | 'ASK' | 'NO_ADDRESS'; onDone: (result: Result) => Promise<void> }) {
  const t = useTranslations('support.recruit')
  const [regionText, skillText] = [useHomeRegionText(), useSkillText()]
  const [picked, setPicked] = useState({ shareSkills: false, shareRegion: false, shareRemote: false })
  const [note, setNote] = useState('')
  const [wantsMail, setWantsMail] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const apply = async () => {
    setBusy(true)
    setError(null)
    try {
      const { mailSaved } = await apiFetch<{ mailSaved: boolean }>(`/api/support/recruitments/${id}/application`, { method: 'POST', json: { ...picked, note, mail: wantsMail } })
      await onDone(mailSaved ? 'APPLIED' : 'APPLIED_WITHOUT_MAIL')
    } catch (e) {
      const code = CODES.find((c) => e instanceof ApiError && e.code === c)
      setError(code ? t(`errors.${code}`) : t('applyFailed'))
      // 締め切り・満員など、今の状態を読み直す
      if (e instanceof ApiError && e.status === 409) await onDone('REFUSED')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
      <div className="flex items-center gap-2">
        <SectionLabel>{t('share.title')}</SectionLabel>
        <Tip label={t('share.tipLabel')}>{t('share.tip')}</Tip>
      </div>
      <p className="m-0 wrap-anywhere text-body leading-[1.7]">{share.photo ? t('share.nameAndPhoto', { name: share.name, organization }) : t('share.name', { name: share.name, organization })}<br />{t('share.notShared')}</p>
      <div className="flex flex-col">
        {share.skillAreas.length > 0 && <Check checked={picked.shareSkills} onChange={(v) => setPicked({ ...picked, shareSkills: v })}>{t('pair', { name: t('shared.skills'), value: skillText(share.skillAreas) })}</Check>}
        <Check checked={picked.shareRegion} onChange={(v) => setPicked({ ...picked, shareRegion: v })}>{t('pair', { name: t('shared.region'), value: regionText(share.region) })}</Check>
        <Check checked={picked.shareRemote} onChange={(v) => setPicked({ ...picked, shareRemote: v })}>{t('pair', { name: t('shared.remote'), value: share.remoteOk ? t('shared.can') : t('shared.cannot') })}</Check>
      </div>
      <TextArea compact label={t('share.note')} value={note} maxLength={APPLICATION_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
      {mail !== 'ON' && (
        <div className="flex flex-col gap-1">
          {mail === 'ASK' && <Check checked={wantsMail} onChange={setWantsMail}>{t('share.mail')}</Check>}
          <span className="text-note leading-[1.7] text-mist">{mail === 'ASK' ? t('share.mailNote') : t('share.noAddress')}</span>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
      <Button disabled={busy} onClick={() => void apply()}>{t('apply')}</Button>
      <span className="text-note text-mist">{t('share.canWithdraw')}</span>
    </section>
  )
}

function Detail({ id }: { id: string }) {
  const t = useTranslations('support.recruit')
  const load = useCallback(() => apiFetch<Detail>(`/api/support/recruitments/${id}`), [id])
  const { data, error, reload } = useLoad(load)
  const [result, setResult] = useState<Result>('REFUSED')
  const hasAddress = Boolean(useReadyMe()?.email)
  if (!data) return error ? <ErrorNote>{error instanceof ApiError && error.status === 404 ? t('notFound') : t('loadFailed')}</ErrorNote> : <Spinner />
  const { recruitment: r, application } = data
  // 応募できない理由。取り下げた人は、募集中ならもう一度応募できる
  const blocked = r.phase !== 'OPEN' ? (r.phase === 'FULL' ? 'FULL' : 'CLOSED') : data.ownOrganization ? 'OWN_ORGANIZATION' : !data.phoneVerified ? 'PHONE_REQUIRED' : null
  return (
    <>
      <div className="flex flex-col gap-1">
        <Heading sentence size={2}>{r.title}</Heading>
        <Link href={`/supporters/${r.organizationId}`} className="flex min-h-[44px] items-center self-start text-body text-night underline underline-offset-4">{r.organizationName}</Link>
        {data.match && <Chip color="leaf">{t('match')}</Chip>}
      </div>
      <RecruitmentFacts r={r} />
      {result !== 'REFUSED' && <span role="status" className="text-body text-leaf-ink">{t('applied')}</span>}
      {result === 'APPLIED_WITHOUT_MAIL' && <ErrorNote>{t('mailNotSaved')}</ErrorNote>}
      {application && application.status !== 'WITHDRAWN' ? <ButtonLink href={`/support/applications/${application.id}`} variant="outline">{t('viewMine')}</ButtonLink>
        : blocked ? (
          <>
            <ErrorNote>{t(`errors.${blocked}`)}</ErrorNote>
            {blocked === 'PHONE_REQUIRED' && <ButtonLink href="/support/join">{t('verifyPhone')}</ButtonLink>}
          </>
        ) : <ApplyForm id={id} share={data.share} organization={r.organizationName} mail={!data.mailOff ? 'ON' : hasAddress ? 'ASK' : 'NO_ADDRESS'} onDone={async (done) => { await reload(); setResult(done) }} />}
    </>
  )
}

export default function RecruitmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const t = useTranslations('support.recruit')
  return <RequireMe>{() => <AppFrame tone="support"><BackLink href="/support/find?tab=recruitments">{t('title')}</BackLink><Detail id={id} /></AppFrame>}</RequireMe>
}
