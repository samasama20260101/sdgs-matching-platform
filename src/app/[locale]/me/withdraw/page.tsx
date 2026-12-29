'use client'

// 退会(利用規約 第7条)。消えるものと残るものを見せ、ただ 1 人の管理の人には次の管理の人を選んでもらう。
// ほかにメンバーがいない支援団体や会社・地域は、退会と一緒に登録を閉じる。
// LINE がつながっている人は、LINE に入り直して権限を取り消してから退会する(#181、LINE ログイン開発ガイドラインの必須事項)。
// LINE に入れない人だけは、取り消さずに退会できる(LINE のアプリの「連動アプリ」から外せると案内する)
import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link, useRouter } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { startLineReauth } from '@/lib/client/lineLogin'
import { useLoad } from '@/lib/client/useLoad'
import { markWithdrawn } from '@/lib/client/withdrawnNotice'
import { LINE_PROVIDER } from '@/lib/domain/lineLogin'
import { withoutSuccessor, type Successors, type WithdrawOrganization } from '@/lib/domain/withdraw'
import { AppFrame } from '@/components/app/AppShell'
import { LineIcon } from '@/components/app/LineIcon'
import { RequireMe } from '@/components/app/RequireMe'
import { useSession } from '@/components/app/SessionProvider'
import { Button, choiceOff, choiceOn, cx, Disclosure, ErrorNote, Frame, Heading, Lead, Screen, Spinner, Tip } from '@/components/app/ui'

// eraseAll = 今の規約に同意していない人。相談の内容も社会貢献の記録もすべて消えるので、選んでもらわない
type Preview = { openCases: number; consultations: number; organizations: WithdrawOrganization[]; eraseAll: boolean }

function Items({ items }: { items: string[] }) {
  return (
    <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
      {items.map((text) => <li key={text} className="py-3 text-body leading-[1.7] text-pretty [word-break:auto-phrase]">{text}</li>)}
    </ul>
  )
}

function CheckRow({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: string }) {
  return (
    <label className="flex min-h-[56px] cursor-pointer items-center gap-4 rounded-tool border border-field px-4 py-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0 accent-night" />
      <span className="text-body text-balance [word-break:auto-phrase]">{children}</span>
    </label>
  )
}

function Organization({ org, eraseContents, chosen, onChoose }: { org: WithdrawOrganization; eraseContents: boolean; chosen: string | undefined; onChoose: (membershipId: string) => void }) {
  const t = useTranslations('app.withdraw')
  if (org.members.length === 0) {
    return <Frame kind="alert" title={t('closeTitle', { name: org.name })}><Lead>{org.supporter ? t('closeSupport', { name: org.name }) : t(eraseContents ? 'closeConsultErase' : 'closeConsult', { name: org.name })}</Lead></Frame>
  }
  const title = t('successorTitle', { name: org.name })
  return (
    <Frame kind={chosen ? 'plain' : 'turn'} title={title}>
      <Lead>{t('successorLead')}</Lead>
      <div role="radiogroup" aria-label={title} className="flex flex-col gap-2">
        {org.members.map((m) => (
          <button key={m.membershipId} type="button" role="radio" aria-checked={chosen === m.membershipId} onClick={() => onChoose(m.membershipId)}
            className={cx('min-h-[48px] rounded-tool px-4 py-2 text-left text-body', chosen === m.membershipId ? choiceOn : choiceOff)}>{m.name}</button>
        ))}
      </div>
    </Frame>
  )
}

function Withdraw({ lineLinked, onWithdrawn }: { lineLinked: boolean; onWithdrawn: () => Promise<void> }) {
  const t = useTranslations('app.withdraw')
  const tMe = useTranslations('app.me')
  const fetcher = useCallback(() => apiFetch<Preview>('/api/me/withdraw'), [])
  const { data, error: loadError } = useLoad(fetcher)
  const [successors, setSuccessors] = useState<Successors>({})
  const [eraseChosen, setEraseChosen] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [noLine, setNoLine] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (loadError) return <Lead>{t('loadFailed')}</Lead>
  if (!data) return <Spinner />

  // 「相談の内容も消す」を選べるか
  const canChoose = !data.eraseAll && data.consultations > 0
  const eraseContents = data.eraseAll || eraseChosen
  const missing = withoutSuccessor(data.organizations, successors).length > 0
  const ready = !missing && confirmed && !busy
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch {
      setBusy(false)
      setError(t('failed'))
    }
  }
  const withdraw = (skipLine: boolean) => run(async () => {
    await apiFetch('/api/me/withdraw', { method: 'POST', json: { confirm: true, eraseContents, skipLine, successors } })
    await onWithdrawn()
  })
  // 残るもの。題だけを並べ、だれが読めるかなどの細かいことは、行ごとに開いて読む
  const stays = [
    ...(eraseContents || data.consultations === 0 ? [] : (['staysCases'] as const)),
    ...(data.eraseAll ? [] : (['staysRecords'] as const)),
    ...(['staysSummary', 'staysSupporterMessages', 'staysOrganizationCases'] as const),
  ]
  const submitText = missing ? t('needSuccessor') : !confirmed ? t('needConfirm') : lineLinked ? tMe('withdrawWithLine') : t('submit')

  return (
    <>
      <div className="flex flex-col gap-2">
        <Heading>{t('title')}</Heading>
        <Lead>{t('lead')}</Lead>
      </div>
      {data.openCases > 0 && (
        <p className="m-0 flex items-start gap-2 text-body leading-[1.7] text-pretty">
          <LineIcon name="warn" size={20} className="mt-1 shrink-0 text-coral" />{t('openCases', { count: data.openCases })}
        </p>
      )}
      {canChoose && (
        <Frame title={t('choiceTitle', { count: data.consultations })}>
          <Lead>{t('choiceLead')}</Lead>
          <CheckRow checked={eraseChosen} onChange={setEraseChosen}>{t('choice')}</CheckRow>
          <span className="text-note leading-[1.7] text-mist">{t('choiceNote')}</span>
        </Frame>
      )}
      <Frame title={t('gone')} list><Items items={[t('goneAccount'), t(eraseContents ? 'goneCases' : 'goneMessages'), t(data.eraseAll ? 'goneSupporterAndRecords' : 'goneSupporter')]} /></Frame>
      <Frame title={t('stays')} aside={<Tip label={t('staysTipLabel')}>{t('staysTip')}</Tip>} list>
        {stays.map((key) => (
          <Disclosure key={key} title={t(`${key}.title`)}>
            <Lead>{t(`${key}.body`)}{canChoose && (key === 'staysSummary' || key === 'staysOrganizationCases') && <> {t('staysEither')}</>}</Lead>
          </Disclosure>
        ))}
      </Frame>
      {data.organizations.map((org) => (
        <Organization key={org.id} org={org} eraseContents={eraseContents} chosen={successors[org.id]} onChoose={(id) => setSuccessors((s) => ({ ...s, [org.id]: id }))} />
      ))}
      <div className="flex flex-col gap-4">
        <CheckRow checked={confirmed} onChange={setConfirmed}>{t('confirm')}</CheckRow>
        {lineLinked && <Lead>{tMe('withdrawLineNote')}</Lead>}
        <Button variant="danger" disabled={!ready} onClick={() => void (lineLinked ? run(() => startLineReauth({ action: 'withdraw', eraseContents, successors })) : withdraw(false))}>{submitText}</Button>
        {lineLinked && !noLine && <Button variant="quiet" className="self-start" onClick={() => setNoLine(true)}>{tMe('withdrawNoLine')}</Button>}
        {lineLinked && noLine && (
          <div className="flex flex-col gap-4 border-t border-line pt-4">
            <Lead>{tMe('withdrawNoLineBody')}</Lead>
            <Button variant="danger" disabled={!ready} onClick={() => void withdraw(true)}>{tMe('withdrawNoLineYes')}</Button>
          </div>
        )}
        <ErrorNote>{error}</ErrorNote>
        <Link href="/me" className="inline-flex min-h-[44px] items-center self-center text-body text-night underline underline-offset-4">{t('back')}</Link>
      </div>
    </>
  )
}

export default function WithdrawPage() {
  const { signOut } = useSession()
  const router = useRouter()
  // 退会が済んだ。このあとログアウトするので、RequireMe(ログインの画面へ送る)の外に出てから、トップへ移って知らせる
  const [withdrawn, setWithdrawn] = useState(false)
  const leave = async () => {
    setWithdrawn(true)
    await signOut()
    markWithdrawn()
    router.replace('/')
  }
  if (withdrawn) return <Screen><Spinner /></Screen>
  return (
    <RequireMe>
      {(me) => <AppFrame><Withdraw lineLinked={me.loginMethods.includes(LINE_PROVIDER)} onWithdrawn={leave} /></AppFrame>}
    </RequireMe>
  )
}
