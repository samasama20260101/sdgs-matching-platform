'use client'

// 社会貢献の記録の証明(A4)。画面では縮めて見本にし、印刷ではこの紙だけを出す(PrintSheet)。
// 載せる中身は src/lib/domain/contributionRecord.ts で決める。名前は画面の中だけで使い、どこにも送らない・残さない
import { useLocale, useTranslations } from 'next-intl'
import { recordUrl } from '@/lib/client/contributions'
import { recordIssuer, recordLabelKey, type CertificateRecord } from '@/lib/domain/contributionRecord'
import { formatNewsDate } from '@/lib/news/format'
import { PrintSheet } from './PrintSheet'

export function CertificateSheet({ record, name, showOrganizations, issuedAt, token }: { record: CertificateRecord; name: string; showOrganizations: boolean; issuedAt: string; token: string | null }) {
  const t = useTranslations('support.record')
  const tCertificate = useTranslations('support.certificate')
  const tContrib = useTranslations('support.contrib')
  const tSdgs = useTranslations('sdgs')
  const locale = useLocale()

  const month = (value: string) => new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${value}-01T00:00:00Z`))
  const members = record.organizations.reduce((n, o) => n + o.count, 0)
  const parts = [
    ...(record.individual > 0 ? [{ label: tContrib('asIndividual'), count: record.individual }] : []),
    ...(showOrganizations ? record.organizations.map((o) => ({ label: o.name ? tContrib('asMemberOf', { name: o.name }) : tCertificate('asMember'), count: o.count }))
      : members > 0 ? [{ label: tCertificate('asMember'), count: members }] : []),
  ]
  const issuer = recordIssuer(locale)
  // 手伝いだけの人(#242)には、相談の数・その数え方を載せない。手伝いが 0 回の人には、手伝いのことを何も載せない
  const helpOnly = record.resolvedCases === 0 && record.helped > 0
  return (
    <PrintSheet note={tCertificate('issuedOn', { date: formatNewsDate(issuedAt, locale) })}>
      <h2>{tCertificate('sheetTitle')}</h2>
      <div className="certificate-name"><span>{tCertificate('sheetName')}</span><strong>{name}</strong></div>
      <p>{tCertificate(helpOnly ? 'introHelped' : record.helped > 0 ? 'introBoth' : 'intro')}</p>
      <table>
        <tbody>
          {!helpOnly && <tr className="certificate-total"><th scope="row">{t('resolved')}</th><td>{t('cases', { count: record.resolvedCases })}</td></tr>}
          {parts.map((p, i) => <tr key={i} className="certificate-part"><th scope="row">{p.label}</th><td>{t('cases', { count: p.count })}</td></tr>)}
          {!(helpOnly && record.thanks === 0) && <tr className="certificate-total"><th scope="row">{tCertificate('thanks')}</th><td>{t('times', { count: record.thanks })}</td></tr>}
          {record.helped > 0 && <tr className="certificate-total"><th scope="row">{t('helped')}</th><td>{t('times', { count: record.helped })}</td></tr>}
          <tr className="certificate-total"><th scope="row">{tCertificate('period')}</th><td>{record.from === record.to ? month(record.from) : tCertificate('fromTo', { from: month(record.from), to: month(record.to) })}</td></tr>
        </tbody>
      </table>
      {record.indicators.length > 0 && (
        <section>
          <h3>{t('indicators')}</h3>
          <table>
            <tbody>
              {record.indicators.map(({ code, count }) => {
                const key = recordLabelKey(code)
                return <tr key={code}><td className="certificate-code">{code}</td><td className="certificate-label">{key && tSdgs(key)}</td><td>{t('cases', { count })}</td></tr>
              })}
            </tbody>
          </table>
        </section>
      )}
      {/* 発行者だけが次の紙に出ないように、断り書きと一緒に送る */}
      <div className="certificate-foot">
        <section>
          <h3>{tCertificate('about')}</h3>
          <ul>
            <li>{tCertificate('asOfIssue')}</li>
            <li>{tCertificate('nameNote')}</li>
            {!helpOnly && <li>{t('howCounted')}</li>}
            {record.helped > 0 && <li>{t('helpedCounted')}</li>}
            {!helpOnly && <li>{t('indicatorNote')}</li>}
            {!helpOnly && <li>{t('ownMethod', { issuer })}</li>}
            {token && <li>{tCertificate('checkOnline')} {recordUrl(token, locale)}</li>}
          </ul>
        </section>
        <div className="certificate-issuer"><span>{tCertificate('issuer')}</span><strong>{issuer}</strong></div>
      </div>
    </PrintSheet>
  )
}
