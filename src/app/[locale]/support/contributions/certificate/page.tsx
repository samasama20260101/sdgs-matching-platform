'use client'

// 社会貢献の記録を、証明として書き出す(支え手向け利用規約 第6条7項、プライバシーポリシー 第9条2項)。
// A4 の見本を出し、端末の印刷の画面で、紙か PDF にする。書き出したものはサーバーに残らない。
// 名前は、この画面の中だけで使う(サーバーに送らず、端末にも残さない)。支援団体のメンバーの本名は、運営も持っていないため本人が入れる
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { fetchContributions, fetchRecordState } from '@/lib/client/contributions'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, CheckRow, ErrorNote, Heading, Lead, SectionLabel, Spinner, TextField } from '@/components/app/ui'
import { CertificateSheet } from '@/components/support/CertificateSheet'
import { BackLink } from '@/components/support/formParts'

const MAX_NAME = 60

function Certificate() {
  const t = useTranslations('support.certificate')
  const tContrib = useTranslations('support.contrib')
  const { data, error } = useLoad(fetchContributions)
  // 公開中なら、確かめられるページの URL を載せる。読めなかったときは載せない
  const publication = useLoad(fetchRecordState)
  const token = publication.data?.token ?? null
  const [name, setName] = useState('')
  const [showOrganizations, setShowOrganizations] = useState(false)
  const [issuedAt] = useState(() => new Date().toISOString())
  const record = data?.certificate
  const recruitmentsOpen = useReadyMe()?.recruitmentsOpen === true
  return (
    <>
      <div className="flex flex-col gap-2">
        <BackLink href="/support/contributions">{tContrib('title')}</BackLink>
        <Heading>{t('title')}</Heading>
        <Lead>{t('lead')}</Lead>
      </div>
      {!data || (!publication.data && !publication.error) ? (error ? <ErrorNote>{tContrib('loadFailed')}</ErrorNote> : <Spinner />) : !record ? <Lead>{t(recruitmentsOpen ? 'noRecordRecruit' : 'noRecord')}</Lead> : (
        <>
          <div className="flex flex-col gap-2">
            <TextField label={t('name')} value={name} maxLength={MAX_NAME} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            {!name.trim() && <p className="m-0 text-note leading-[1.7] text-coral">{t('nameNeeded')}</p>}
            <p className="m-0 text-note leading-[1.7] text-mist">{t('nameUse')}</p>
          </div>
          {record.organizations.length > 0 && <CheckRow checked={showOrganizations} onChange={setShowOrganizations}>{t('showOrganizations')}</CheckRow>}
          <section className="flex flex-col gap-2">
            <SectionLabel>{t('preview')}</SectionLabel>
            <CertificateSheet record={record} name={name.trim()} showOrganizations={showOrganizations} issuedAt={issuedAt} token={token} />
          </section>
          <div className="flex flex-col gap-2">
            <Button tone="support" variant="night" disabled={!name.trim()} onClick={() => window.print()}>{t('print')}</Button>
            <div className="flex flex-col gap-2 text-note leading-[1.7] text-mist">
              <div>
                <span>{t('pdfHow')}</span>
                <ul className="m-0 list-disc pl-5"><li>{t('pdfDesktop')}</li><li>{t('pdfIphone')}</li></ul>
              </div>
              <p className="m-0">{t('printBlocked')}</p>
              <p className="m-0">{t(token ? 'afterHandingOverPublished' : 'afterHandingOver')}</p>
            </div>
          </div>
        </>
      )}
    </>
  )
}

export default function CertificatePage() {
  return <RequireMe>{() => <AppFrame tone="support"><Certificate /></AppFrame>}</RequireMe>
}
