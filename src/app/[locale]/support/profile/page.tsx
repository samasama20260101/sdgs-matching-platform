'use client'

// 個人の支え手が、登録したあとで得意なこと・地域を選び直し、顔写真を載せる画面。
// 得意なことと地域は「合う相談」の表示と通知(支え手向け利用規約 第1条10項)に使い、両方がそろわないと合う相談が決まらないので、どちらも空では保存できない。
// 本名・規約への同意は、登録の画面(/support/join)でだけ扱う
import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { RegionFields } from '@/components/app/ProfileFields'
import { RequireMe } from '@/components/app/RequireMe'
import { Button, ErrorNote, FieldName, Heading, Lead, SectionLabel, Spinner, Tip } from '@/components/app/ui'
import { AreaPicker } from '@/components/support/AreaPicker'
import { FacePhotoEditor } from '@/components/support/FacePhotoEditor'
import { BackLink, FormSection } from '@/components/support/formParts'
import { UnderAge } from '@/components/support/UnderAge'
import { canSupportAtAge } from '@/lib/domain/age'
import { areaSubjectsForFace } from '@/lib/domain/supportAreas'

type Saved = { skill_areas: string[]; region_country: string; region_code: string | null }

function AreasForm({ saved }: { saved: Saved }) {
  const t = useTranslations('support.profile')
  const tJoin = useTranslations('support.join')
  const [skills, setSkills] = useState<string[]>(saved.skill_areas)
  const [region, setRegion] = useState({ country: saved.region_country, regionCode: saved.region_code ?? '', municipalityCode: '' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setNotice(null)
    setError(null)
    setBusy(true)
    try {
      await apiFetch('/api/support/profile', { method: 'PATCH', json: { skillAreas: skills, country: region.country, regionCode: region.regionCode || null } })
      setNotice(t('saved'))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      setError(t(code === 'AREAS_REQUIRED' ? 'skillsRequired' : code === 'REGION_REQUIRED' ? 'regionRequired' : 'failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <Lead>{t('lead')}</Lead>
      <div className="flex flex-col gap-2">
        <span className="inline-flex items-center gap-2"><FieldName>{tJoin('skills')}</FieldName><Tip label={tJoin('skills')}>{tJoin('skillsNote')}</Tip></span>
        <AreaPicker subjects={areaSubjectsForFace('INDIVIDUAL')} value={skills} onChange={(next) => { setSkills(next); setNotice(null) }} />
      </div>
      <RegionFields value={region} onChange={(next) => { setRegion(next); setNotice(null) }} countryLabel={t('country')} regionOnly />
      <div className="flex flex-col gap-2">
        {notice && <span role="status" className="text-body text-leaf-ink">{notice}</span>}
        <ErrorNote>{error}</ErrorNote>
        <Button disabled={busy} onClick={() => void save()}>{t('save')}</Button>
      </div>
    </div>
  )
}

function Areas() {
  const t = useTranslations('support.profile')
  const fetcher = useCallback(() => apiFetch<{ profile: Saved | null }>('/api/support/profile'), [])
  const { data, error } = useLoad(fetcher)
  if (data?.profile) return <AreasForm saved={data.profile} />
  return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
}

export default function SupporterProfilePage() {
  const t = useTranslations('support.profile')
  const tPhoto = useTranslations('support.photo')
  const tHome = useTranslations('support.home')
  const tJoin = useTranslations('support.join')
  return (
    <RequireMe>
      {(me) => {
        const individual = me.faces.individual
        const oldEnough = canSupportAtAge(me.person.age)
        const canEdit = oldEnough && individual?.status === 'ACTIVE'
        return (
          <AppFrame tone="support">
            <div className="flex flex-col gap-2">
              <BackLink href="/support">{tJoin('toSupportHome')}</BackLink>
              {/* 語の途中でなく、「・」のあとで折り返す */}
              <Heading><span className="break-keep">{t('title')}</span></Heading>
            </div>
            {!oldEnough && <UnderAge />}
            {individual ? (
              <>
                {canEdit && <Areas />}
                <FormSection line={canEdit}>
                  <div className="flex items-center gap-2">
                    <SectionLabel>{tPhoto('title')}</SectionLabel>
                    <Tip label={tPhoto('tipLabel')}>{tPhoto('tip')}</Tip>
                  </div>
                  <FacePhotoEditor name={individual.realName} canPost={canEdit} recruitmentsOpen={me.recruitmentsOpen} />
                </FormSection>
              </>
            ) : (
              <>
                <ErrorNote>{t('notRegistered')}</ErrorNote>
                <ButtonLink href="/support/join">{tHome('join')}</ButtonLink>
              </>
            )}
          </AppFrame>
        )
      }}
    </RequireMe>
  )
}
