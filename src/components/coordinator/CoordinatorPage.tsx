'use client'

// コーディネーターの画面(#212)の枠: 団体の名前・役割の説明(i)・3 つの切り替え(相談・集計・設定)。
// パソコンの幅では横に広げる(12/22 代表の Staging の意見 ⑧)。
// 使えるのは有効な契約のある団体だけ(API も断る)。どの団体で開くかは ?face=org:<id>(メールのリンク)、なければ支える側で選んでいる立場
import { Suspense, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { Card, cx, Heading, Lead, Spinner, Tip } from '@/components/app/ui'
import { useFace, type FaceOption } from '@/components/support/useFace'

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

function Inner({ tab, back, title, children }: { tab?: CoordinatorTab; back?: 'cases' | 'settings'; title?: string; children: (face: FaceOption) => ReactNode }) {
  const t = useTranslations('support.coordinator')
  const asked = useSearchParams().get('face')
  const { options, current } = useFace()
  const own = options.filter((o) => o.coordinator)
  const face = own.find((o) => o.key === asked) ?? own.find((o) => o.key === current?.key) ?? own[0] ?? null
  if (!face) {
    return (
      <Card tone="support" className="flex flex-col gap-3 p-4">
        <Lead>{t('notAvailable')}</Lead>
        <Link href="/support/join/coordinator" className="text-t14 font-bold text-night">{t('toApply')}</Link>
      </Card>
    )
  }
  return (
    <>
      {back ? (
        <>
          <Link href={coordinatorHref(back === 'settings' ? '/settings' : '', face.key)} className="inline-flex min-h-[44px] items-center gap-1 self-start px-1 text-t13_5 font-bold text-night no-underline">
            <span aria-hidden>‹</span>{back === 'settings' ? t('contract.back') : t('case.back')}
          </Link>
          {title && <Heading level={2} className="px-1">{title}</Heading>}
        </>
      ) : (
        <div className="flex flex-col gap-3 desk:flex-row desk:items-end desk:justify-between">
          <div className="flex flex-col gap-0.5 px-1">
            <span className="text-t12_5 text-mist">{face.label}</span>
            <div className="flex items-center justify-between gap-3">
              <Heading level={2}>{t('title')}</Heading>
              <Tip label={t('list.tipLabel')}>{face.orgType === 'MUNICIPALITY' ? t('list.tipMunicipality') : t('list.tipIntermediary')}</Tip>
            </div>
          </div>
          <nav aria-label={t('tabsLabel')} className="grid w-full max-w-[528px] grid-cols-3 gap-1 rounded-tool bg-steel p-1 desk:max-w-[340px]">
            {TABS.map((x) => (
              <Link key={x.key} href={coordinatorHref(x.path, face.key)} aria-current={x.key === tab ? 'page' : undefined}
                className={cx('flex min-h-[44px] items-center justify-center rounded-tool text-t14 font-bold text-ink no-underline', x.key === tab && 'bg-paper shadow-sm')}>
                {t(`tab.${x.key}`)}
              </Link>
            ))}
          </nav>
        </div>
      )}
      {/* 団体を切り替えたら、前の団体の入力や選択を残さない */}
      <div key={face.key} className={cx('flex flex-col gap-3', back === 'settings' && 'desk:max-w-[720px]')}>{children(face)}</div>
    </>
  )
}

export function CoordinatorPage({ wide = false, ...rest }: { tab?: CoordinatorTab; back?: 'cases' | 'settings'; title?: string; wide?: boolean; children: (face: FaceOption) => ReactNode }) {
  return (
    <RequireMe>
      {() => (
        <AppFrame tone="support" wide={wide} desk>
          <Suspense fallback={<Spinner />}><Inner {...rest} /></Suspense>
        </AppFrame>
      )}
    </RequireMe>
  )
}
