'use client'

// コーディネーターの画面(#212)の枠: どの団体で開くかを決め、題の帯(CoordinatorBar: 役割の説明(i)・3 つの切り替え・画面ごとの操作)を出す。
// 使えるのは有効な契約のある団体だけ(API も断る)。どの団体で開くかは ?face=org:<id>(メールのリンク)、なければ支える側で選んでいる立場
import { Suspense, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { AppFrame } from '@/components/app/AppShell'
import { LineIcon } from '@/components/app/LineIcon'
import { RequireMe } from '@/components/app/RequireMe'
import { cx, Heading, Lead, Spinner, Tip } from '@/components/app/ui'
import { useFace, type FaceOption } from '@/components/support/useFace'
import { useReadyMe } from '@/components/app/SessionProvider'
import { ButtonLink } from '@/components/app/ButtonLink'

export const COORDINATOR_PATH = '/support/coordinator'
const TABS = [
  { key: 'cases', path: '' },
  { key: 'data', path: '/stats' },
  { key: 'settings', path: '/settings' },
] as const
export type CoordinatorTab = (typeof TABS)[number]['key']

export function coordinatorHref(path: string, faceKey: string): string {
  return `${COORDINATOR_PATH}${path}?face=${encodeURIComponent(faceKey)}`
}

// 題の帯。tools: その画面の操作(チームの切り替え・CSV)。パソコンの幅では右端に置く
export function CoordinatorBar({ tab, face, tools }: { tab: CoordinatorTab; face: FaceOption; tools?: ReactNode }) {
  const t = useTranslations('support.coordinator')
  return (
    <div className="app-full flex flex-col border-b border-line bg-paper px-6 pt-4 max-[22.5rem]:px-4 desk:min-h-14 desk:flex-row desk:items-center desk:gap-8 desk:px-8 desk:pt-0">
      <div className="flex items-center gap-2">
        <Heading size={2}>{t('title')}</Heading>
        <Tip label={t('list.tipLabel')}>{face.orgType === 'MUNICIPALITY' ? t('list.tipMunicipality') : t('list.tipIntermediary')}</Tip>
      </div>
      <nav aria-label={t('tabsLabel')} className="desk:self-stretch">
        <ul className="m-0 flex list-none gap-6 p-0 desk:h-full">
          {TABS.map((x) => (
            <li key={x.key} className="flex">
              <Link href={coordinatorHref(x.path, face.key)} aria-current={x.key === tab ? 'page' : undefined}
                className={cx('flex min-h-[48px] items-center text-body no-underline', x.key === tab ? 'font-bold text-ink shadow-[inset_0_-2px_0_var(--color-night)]' : 'text-mist hover:text-ink')}>
                {t(`tab.${x.key}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {tools && <div className="flex flex-wrap items-center gap-4 border-t border-line py-3 max-desk:-mx-6 max-desk:px-6 max-[22.5rem]:-mx-4 max-[22.5rem]:px-4 desk:ml-auto desk:border-t-0 desk:py-2">{tools}</div>}
    </div>
  )
}

type Back = 'cases' | 'data' | 'settings'
const BACK_PATH: Record<Back, string> = { cases: '', data: '/stats', settings: '/settings' }

function Inner({ tab, back, title, full = false, children }: { tab?: CoordinatorTab; back?: Back; title?: string; full?: boolean; children: (face: FaceOption) => ReactNode }) {
  const t = useTranslations('support.coordinator')
  const asked = useSearchParams().get('face')
  const { options, current } = useFace()
  const applicationsOpen = useReadyMe()?.coordinatorApplicationsOpen === true
  const own = options.filter((o) => o.coordinator)
  const face = own.find((o) => o.key === asked) ?? own.find((o) => o.key === current?.key) ?? own[0] ?? null
  if (!face) {
    return (
      <>
        <Lead>{t('notAvailable')}</Lead>
        {applicationsOpen && <ButtonLink href="/support/join/coordinator" variant="quiet" className="self-start justify-self-start">{t('toApply')}</ButtonLink>}
      </>
    )
  }
  const backLink = back && (
    <Link href={coordinatorHref(BACK_PATH[back], face.key)} className="-ml-1 inline-flex min-h-[44px] items-center gap-1 justify-self-start text-body text-mist no-underline hover:text-ink">
      <LineIcon name="back" size={20} />{back === 'settings' ? t('contract.back') : back === 'data' ? t('tab.data') : t('case.back')}
    </Link>
  )
  // 団体を切り替えたら、前の団体の入力や選択を残さない(key)
  if (full) {
    return (
      <div key={face.key} className="app-full flex min-w-0 flex-col">
        {backLink && <div className="border-b border-line px-6 max-[22.5rem]:px-4 desk:px-8">{backLink}</div>}
        {children(face)}
      </div>
    )
  }
  return (
    <>
      {tab && <CoordinatorBar tab={tab} face={face} />}
      {backLink}
      {title && <Heading>{title}</Heading>}
      <div key={face.key} className="flex flex-col gap-6">{children(face)}</div>
    </>
  )
}

// tab: 題の帯を出す画面 / back: 前の画面へ戻るリンクを出す画面 / full: 画面の端まで使い、題の帯も自分で出す画面(相談・集計・相談の中身)
export function CoordinatorPage(props: { tab?: CoordinatorTab; back?: Back; title?: string; full?: boolean; children: (face: FaceOption) => ReactNode }) {
  return (
    <RequireMe>
      {() => (
        <AppFrame tone="support" desk={props.full}>
          <Suspense fallback={<Spinner />}><Inner {...props} /></Suspense>
        </AppFrame>
      )}
    </RequireMe>
  )
}
