// 団体のページ(公開・ログイン不要)。サーバーで読み、載せる決まりと集計は src/lib/server/publicSupporters.ts の 1 か所だけ。
// 旧 URL(/supporters/{user_id})で来たときは、団体の URL に移す
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { AREA_SUBJECTS, parseAreaKey } from '@/lib/domain/supportAreas'
import { Link, redirect } from '@/i18n/navigation'
import { AppHeader } from '@/components/app/AppShell'
import { Footer } from '@/components/app/Footer'
import { SocialIcon } from '@/components/app/SocialIcon'
import { LineIcon } from '@/components/app/LineIcon'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Facts, Heading, Rows, Screen, SectionLabel, Tip } from '@/components/app/ui'
import { SupporterAvatar } from '@/components/supporters/SupporterAvatar'
import { isUuid } from '@/lib/api/validation'
import { SUPPORTER_BADGES, type BadgeKey } from '@/lib/constants/sdgs'
import { publicSocialLinks, type PublicSocialLink } from '@/lib/domain/publicSupporter'
import { findPublicSupporter, publicMemberNames, publicThanksWords } from '@/lib/server/publicSupporters'

export const dynamic = 'force-dynamic'

type PageProps = { params: Promise<{ locale: string; id: string }> }

const isBadgeKey = (key: string): key is BadgeKey => Object.hasOwn(SUPPORTER_BADGES, key)

// 地域や社会課題の名前を、面で塗らずに間隔だけで並べる
function Words({ items }: { items: string[] }) {
  return <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-body leading-[1.7]">{items.map((text) => <li key={text}>{text}</li>)}</ul>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params
  if (!isUuid(id)) return {}
  const supporter = await findPublicSupporter(id).catch(() => null)
  if (!supporter) return {}
  return { title: `${supporter.name} | 明日もsamasama`, description: supporter.bio?.slice(0, 120) ?? undefined }
}

export default async function SupporterPage({ params }: PageProps) {
  const { locale, id } = await params
  if (!isUuid(id)) notFound()
  const supporter = await findPublicSupporter(id)
  if (!supporter) notFound()
  if (supporter.id !== id) redirect({ href: `/supporters/${supporter.id}`, locale })

  // 1 行で読む(まとめて読むと、画面の文の量の検査 scripts/textBudget.ts がこの画面の文を数えられない)
  const t = await getTranslations({ locale, namespace: 'app.supporters.detail' })
  const [tType, tBadge, tArea, words, memberNames] = await Promise.all([
    getTranslations({ locale, namespace: 'common.supporterType' }),
    getTranslations({ locale, namespace: 'sdgs.badge' }),
    getTranslations({ locale, namespace: 'sdgs.area' }),
    publicThanksWords(supporter.id),
    publicMemberNames([supporter.id]),
  ])
  const thanks = Object.entries(words).filter(([key]) => isBadgeKey(key)).sort((a, b) => b[1] - a[1])
  const members = memberNames.get(supporter.id) ?? []
  const thanksTotal = thanks.reduce((n, [, c]) => n + c, 0)
  const areaNames = supporter.areas.map((a) => (locale === 'ja' ? a.name_local : a.name_en))
  // 取り組む社会課題(#211)。相談者の種類ごとの大項目の名前で出す
  const issueAreas = supporter.issueAreas.flatMap((k) => { const a = parseAreaKey(k); return a ? [{ key: k, goal: a.goal, label: tArea(`${a.subject}.${a.goal}`), subject: a.subject }] : [] })
  const links = publicSocialLinks(supporter.socialLinks)
  const since = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'Asia/Tokyo' }).format(new Date(supporter.createdAt))
  const linkLabel = (l: PublicSocialLink) => {
    if (l.kind === 'website') return t('website')
    if (l.kind === 'other') return l.label
    if (l.kind === 'line' && !l.href) return t('line', { id: l.label })
    return { x: 'X', instagram: 'Instagram', facebook: 'Facebook', line: 'LINE' }[l.kind]
  }
  const linkIcon = (l: PublicSocialLink) => {
    if (l.kind === 'website') return <LineIcon name="language" size={24} />
    if (l.kind === 'other') return l.label === 'YouTube' ? <SocialIcon name="youtube" /> : <LineIcon name="link" size={24} />
    return <SocialIcon name={l.kind} />
  }

  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="flex flex-col gap-2">
          <Link href="/supporters" className="-ml-1 inline-flex min-h-[44px] items-center gap-1 self-start text-body text-night no-underline"><LineIcon name="back" size={20} />{t('backToList')}</Link>
          <div className="flex items-center gap-4">
            <SupporterAvatar name={supporter.name} photoUrl={supporter.photoUrl} size="lg" />
            <div className="flex min-w-0 flex-col gap-1">
              <Heading size={2} className="wrap-anywhere">{supporter.name}</Heading>
              <Facts>
                <span>{tType(supporter.supporterType)}</span>
                <span>{t('since', { date: since })}</span>
              </Facts>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <ButtonLink href="/consult/new">{t('ctaConsult')}</ButtonLink>
          <p className="m-0 text-note leading-[1.6] text-pretty text-mist">{t('offerNote')}</p>
        </div>

        {(supporter.bio || links.length > 0) && (
          <div className="flex flex-col gap-4">
            {supporter.bio && (
              <section className="flex flex-col gap-2">
                <SectionLabel>{t('bioTitle')}</SectionLabel>
                <p className="m-0 whitespace-pre-wrap wrap-anywhere text-lead leading-[1.8]">{supporter.bio}</p>
              </section>
            )}
            {links.length > 0 && (
              <ul className="m-0 flex list-none flex-wrap gap-4 p-0">
                {links.map((l, i) => {
                  const content = <>{linkIcon(l)}<span className="max-w-full wrap-anywhere text-note">{linkLabel(l)}</span></>
                  const box = 'flex min-h-[44px] min-w-[64px] flex-col items-center gap-1 text-center text-ink no-underline'
                  return (
                    <li key={i} className="min-w-0 max-w-[140px]">
                      {l.href ? <a href={l.href} target="_blank" rel="noopener noreferrer" className={box}>{content}</a> : <span className={box}>{content}</span>}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}

        {/* 本人が公開用に入力した名前だけを出す(src/lib/domain/publicMemberName.ts) */}
        {members.length > 0 && (
          <section className="flex flex-col gap-2">
            <SectionLabel>{t('membersTitle')}</SectionLabel>
            <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-body leading-[1.7]">{members.map((m) => <li key={m.membershipId} className="min-w-0 wrap-anywhere">{m.name}</li>)}</ul>
          </section>
        )}

        {/* 幅は名前の長さに合わせて分ける(等分だと、文字「大きい」のスペイン語で隣に重なる) */}
        <dl className="m-0 grid grid-cols-[repeat(3,auto)] gap-4 border-y border-line py-4">
          {[
            { label: t('statResolved'), value: String(supporter.resolvedCount) },
            { label: t('statThanks'), value: String(thanksTotal) },
            { label: t('statAreas'), value: supporter.nationwide ? t('areasNationwide') : String(areaNames.length) },
          ].map((s) => (
            <div key={s.label} className="flex flex-col gap-1">
              <dd className="m-0 text-title font-light leading-[1.4] tabular-nums">{s.value}</dd>
              <dt className="text-note text-mist">{s.label}</dt>
            </div>
          ))}
        </dl>

        {(supporter.nationwide || areaNames.length > 0) && (
          <section className="flex flex-col gap-2">
            <SectionLabel>{t('areasTitle')}</SectionLabel>
            <Words items={supporter.nationwide ? [t('areasNationwide')] : areaNames} />
          </section>
        )}

        {issueAreas.length > 0 && (
          <section className="flex flex-col gap-4">
            <SectionLabel>{t('issueAreasTitle')}</SectionLabel>
            {AREA_SUBJECTS.filter((sub) => issueAreas.some((a) => a.subject === sub)).map((sub) => (
              <div key={sub} className="flex flex-col gap-1">
                <span className="text-note text-mist">{t(`issueAreasFor.${sub}`)}</span>
                <Words items={issueAreas.filter((a) => a.subject === sub).map((a) => `${a.goal} ${a.label}`)} />
              </div>
            ))}
          </section>
        )}

        {thanks.length > 0 && (
          <section className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <SectionLabel>{t('thanksTitle')}</SectionLabel>
              <Tip label={t('thanksTitle')}>{t('thanksLead')}</Tip>
            </div>
            <Rows className="border-b-0">
              {thanks.map(([key, count]) => (
                <li key={key} className="flex items-center justify-between gap-4 py-4 text-body">
                  <span>{tBadge(key)}</span>
                  <span className="shrink-0 text-note text-mist">{t('thanksCount', { count })}</span>
                </li>
              ))}
            </Rows>
          </section>
        )}
      </main>
      <Footer />
    </Screen>
  )
}
