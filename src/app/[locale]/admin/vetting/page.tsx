'use client'

// 運営｜審査。申し込み → 面談の調整中 → 承認(2段階に分けない、11/5)。面談のチェックリストは運営が決める項目を書き込む。
// 会社・地域として相談するために登録した団体は審査に並べず「相談のための団体」に分ける(#131)。止める・止めるのを解くだけ
// 申し込みで前もって載せている団体(掲載台帳の行)を選んだ支援団体は、承認でその行と結ぶ(#140)。面談で本人の団体かを確かめる
import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList, AdminTabs, Details, Inset } from '@/components/admin/parts'
import { Button, Chip, cx, Lead, Rows, SectionLabel, TextArea } from '@/components/app/ui'
import { SUPPORTER_CHECKS, choiceKey, isSelfCheck, noteKey, parseCheckKey } from '@/lib/domain/supporterChecks'
import { isVettedPurpose } from '@/lib/domain/orgVetting'
import { DIRECTORY_ENTRY_KEY } from '@/lib/domain/directoryClaim'
import { parseAreaKey, type AreaSubject } from '@/lib/domain/supportAreas'
import { ORG_KIND_JA, orgKind } from '@/lib/domain/orgKind'

const STATUSES = [['APPLIED', '申し込み'], ['INTERVIEW', '面談の調整中'], ['APPROVED', '承認済み'], ['REJECTED', '見送り'], ['SUSPENDED', '停止'], ['NOT_APPLIED', '審査が不要な団体']] as const
type Status = (typeof STATUSES)[number][0]
// 11/12 より前の申し込みにあった項目(今の申し込みの画面にはない)
const LEGACY_LABELS: Record<string, string> = { activities: 'どんな活動をしていますか(旧項目)', targets: '支えられる困りごと・相手(旧項目)', areas: '活動している地域(旧項目)' }

// 申し込みの6つの点(面談で確かめる点)の自己採点と一言
function SelfCheckAnswers({ application }: { application: Record<string, string> }) {
  const t = useTranslations('support.join')
  if (!SUPPORTER_CHECKS.some((c) => application[choiceKey(c)] || application[noteKey(c)])) return null
  return (
    <Inset title="申し込み時の自己評価">
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {SUPPORTER_CHECKS.map((c, i) => {
          const choice = application[choiceKey(c)]
          const note = application[noteKey(c)]
          return (
            <li key={c} className="flex flex-col gap-1">
              <span className="text-note text-mist">{i + 1}. {t(`checks.${c}.statement`)}</span>
              <span className={cx('text-body', choice === 'discuss' && 'font-bold text-coral-ink')}>{isSelfCheck(choice) ? t(`selfCheck.${choice}`) : '(未回答)'}</span>
              {note && <span className="whitespace-pre-wrap text-body text-ink-soft">{note}</span>}
            </li>
          )
        })}
      </ol>
    </Inset>
  )
}

type DirectoryEntry =
  | { id: string; name: string; prefectureName: string | null; website: string | null; corporateNumber: string | null; state: 'LINKABLE' | 'LINKED' | 'TAKEN' }
  | { id: string; state: 'GONE' }
type Org = {
  id: string; display_id: string; name: string; org_type: string; vetting_status: string; vetting_note: string | null; applied_at: string | null; application: Record<string, string>
  contact_email: string | null; prefecture: string | null; population: number | null; photo_url: string | null
  public_names: { membershipId: string; name: string }[]
  issue_areas: string[] | null
  service_areas: { nationwide: boolean; regionNames: string[] } | null
  directory_entry: DirectoryEntry | null
}

const LINK_MESSAGES: Record<string, string> = {
  LINKED: '掲載台帳の行と紐づけました',
  TAKEN: '掲載台帳の行は、ほかの支援団体と紐づけ済みのため、紐づけできませんでした',
  GONE: '掲載台帳の行が見つからないため、紐づけできませんでした',
  FAILED: '掲載台帳の行と紐づけできませんでした。「掲載台帳の行と紐づける」をもう一度押してください',
}

// 申し込みで選んだ掲載台帳の行。承認すると、行の名前と活動地域をこの申し込みの内容に合わせる(法人番号は行に無いときだけ足す)。
// 出典の列と、出典から調べた電話・住所・相談の受け方は残す。結んだ行は相談に合う支援団体の提案に出なくなる
function DirectoryEntryBox({ entry, approved, onUnlink, onLink }: { entry: DirectoryEntry; approved: boolean; onUnlink: () => void; onLink: () => void }) {
  if (entry.state === 'GONE') {
    return (
      <Inset title="掲載台帳の行">
        <Lead>申込者が選んだ行を、掲載台帳で確認できません。行が削除されたか、民間の団体ではない行が選ばれています。「選択を解除する」を押してください。行を選んでいなくても、団体の承認はできます。</Lead>
        <Button variant="outline" className="self-start" onClick={onUnlink}>選択を解除する</Button>
      </Inset>
    )
  }
  const status = entry.state === 'LINKED' ? '紐づけ済み'
    : entry.state === 'TAKEN' ? 'ほかの支援団体と紐づけ済み(紐づけできません)'
      : approved ? 'まだ紐づけていません' : '承認すると紐づけます'
  return (
    <Inset title="掲載台帳の行">
      <Lead>掲載台帳に前から載っていた団体の中から、申込者が選んだものです。面談で、申込者がこの団体の人かを確認してください。</Lead>
      <Details rows={[
        ['団体', entry.name],
        ['地域', entry.prefectureName],
        ['法人番号', entry.corporateNumber],
        ['サイト', entry.website && <a href={entry.website} target="_blank" rel="noopener noreferrer" className="break-all text-night">{entry.website}</a>],
        ['状態', <span key="state" className={cx(entry.state === 'TAKEN' && 'font-bold text-coral')}>{status}</span>],
      ]} />
      {entry.state !== 'LINKED' && (
        <>
          <span className="text-note leading-[1.8] text-mist">承認すると、掲載台帳のこの行の名前と活動地域が、申し込みの内容に変わります。出典・電話・住所・相談の受け方は残ります。この行は、相談者への提案に表示されなくなります。承認した団体は、自分で相談を見て申し出られるようになります。</span>
          <div className="flex flex-wrap gap-2">
            {approved && entry.state === 'LINKABLE' && <Button variant="outline" onClick={onLink}>掲載台帳の行と紐づける</Button>}
            <Button variant="quiet" onClick={onUnlink}>選択を解除する</Button>
          </div>
        </>
      )}
    </Inset>
  )
}

// 取り組む社会課題(#211)を「個人 4 教育・地域 4 教育」の形で並べる
const SUBJECT_JA: Record<AreaSubject, string> = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域' }
function issueAreaText(keys: readonly string[], label: (subject: AreaSubject, goal: number) => string): string {
  return keys.flatMap((k) => { const a = parseAreaKey(k); return a ? [`${SUBJECT_JA[a.subject]} ${a.goal} ${label(a.subject, a.goal)}`] : [] }).join('・')
}

function OrgCard({ org, onChanged, onNotice, focused }: { org: Org; onChanged: () => Promise<void>; onNotice: (message: string | null) => void; focused: boolean }) {
  // 前に書いたメモから始める(空から始めると、状態を変えたときに空の文で上書きしてしまう)
  const [note, setNote] = useState(org.vetting_note ?? '')
  const [error, setError] = useState<string | null>(null)
  const set = async (body: Record<string, unknown>) => {
    setError(null)
    onNotice(null)
    try {
      const result = await apiFetch<{ ok: boolean; directoryLink?: string | null }>(`/api/admin/orgs/${org.id}`, { method: 'PATCH', json: body })
      // 承認すると札が今の一覧から外れるので、結んだ結果は画面の上に出す
      if (result.directoryLink) onNotice(`${org.name}: ${LINK_MESSAGES[result.directoryLink] ?? result.directoryLink}`)
      await onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : '変更できませんでした')
    }
  }
  const removePhoto = async () => {
    setError(null)
    onNotice(null)
    try {
      await apiFetch(`/api/admin/orgs/${org.id}/photo`, { method: 'DELETE' })
      onNotice(`${org.name}: 写真を削除しました`)
      await onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : '写真を削除できませんでした')
    }
  }
  const removePublicName = async ({ membershipId, name }: { membershipId: string; name: string }) => {
    setError(null)
    onNotice(null)
    try {
      await apiFetch(`/api/admin/orgs/${org.id}/public-names/${membershipId}`, { method: 'DELETE' })
      onNotice(`${org.name}: 「${name}」を公開ページから削除しました`)
      await onChanged()
    } catch {
      setError('名前を削除できませんでした。もう一度お試しください。')
    }
  }
  const t = useTranslations('support.join')
  const tSdgs = useTranslations('sdgs')
  const appLabel = (k: string) => LEGACY_LABELS[k] ?? (t.has(`application.${k}`) ? t(`application.${k}`) : k)
  const supporter = isVettedPurpose(org.application)
  const purpose = supporter ? '支援団体の申し込み' : org.application?.purpose === 'COORDINATOR' ? 'コーディネーターの契約だけの団体' : '相談者の会社・地域'
  const actions = supporter ? (
    <div className="flex flex-col gap-2">
      {org.vetting_status !== 'APPROVED' && <Button variant="night" onClick={() => void set({ vettingStatus: 'APPROVED', note })}>承認する(一覧に載る)</Button>}
      {org.vetting_status === 'APPLIED' && <Button variant="outline" onClick={() => void set({ vettingStatus: 'INTERVIEW', note })}>面談の調整中にする</Button>}
      {org.vetting_status !== 'REJECTED' && org.vetting_status !== 'APPROVED' && <Button variant="danger" onClick={() => void set({ vettingStatus: 'REJECTED', note })}>見送る</Button>}
      {org.vetting_status === 'APPROVED' && <Button variant="danger" onClick={() => void set({ vettingStatus: 'SUSPENDED', note })}>停止する</Button>}
      <span className="text-note leading-[1.8] text-mist">
        {org.vetting_status === 'APPROVED'
          ? '停止すると、公開の一覧に載らなくなり、この団体として支援できなくなります。支援中の相談も開けなくなります。「停止」の一覧でもう一度承認すると、元に戻せます。'
          : org.vetting_status === 'APPLIED' || org.vetting_status === 'INTERVIEW' ? '見送ると、公開の一覧に載りません。あとから承認することもできます。' : '承認すると、公開の一覧に載り、支援できるようになります。'}
      </span>
    </div>
  ) : (
    <>
      <span className="text-note leading-[1.8] text-mist">相談者の会社・地域は審査しません。支援する側になるには、この会社・地域の管理者が支援団体として申し込みます。停止すると、この会社・地域として相談できなくなります。</span>
      {org.vetting_status === 'SUSPENDED'
        ? <Button variant="outline" onClick={() => void set({ vettingStatus: 'NOT_APPLIED', note })}>停止を解除する</Button>
        : <Button variant="danger" onClick={() => void set({ vettingStatus: 'SUSPENDED', note })}>停止する</Button>}
    </>
  )
  return (
    <AdminItem
      id={org.display_id}
      focused={focused}
      title={org.name}
      facts={<><Chip>{ORG_KIND_JA[orgKind(org.org_type)]}</Chip><span>{purpose}</span><span>{org.display_id}</span></>}
      error={error}
      side={<><TextArea label="面談のメモ" value={note} onChange={(e) => setNote(e.target.value)} />{note !== (org.vetting_note ?? '') && <Button variant="outline" onClick={() => void set({ note })}>メモを保存する</Button>}{actions}</>}
    >
      <Details rows={[
        ['連絡先', org.contact_email],
        ['地域', org.prefecture],
        ['活動地域', org.service_areas && (org.service_areas.nationwide ? '全国' : org.service_areas.regionNames.join('・'))],
        ['取り組む社会課題', supporter && (issueAreaText(org.issue_areas ?? [], (s, g) => tSdgs(`area.${s}.${g}`)) || '(未選択)')],
        ['対象の人数', org.population && `${org.population.toLocaleString('ja')}人`],
        ...Object.entries(org.application ?? {}).filter(([k]) => k !== 'purpose' && k !== DIRECTORY_ENTRY_KEY && !parseCheckKey(k)).map(([k, v]) => [appLabel(k), v] as const),
      ]} />
      <SelfCheckAnswers application={org.application ?? {}} />
      {supporter && org.directory_entry && (
        <DirectoryEntryBox
          entry={org.directory_entry}
          approved={org.vetting_status === 'APPROVED'}
          onUnlink={() => void set({ directoryEntry: 'UNLINK' })}
          onLink={() => void set({ directoryEntry: 'LINK' })}
        />
      )}
      {org.photo_url && (
        <div className="flex flex-wrap items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- 団体が載せた写真(#178)。合わないときは外す */}
          <img src={org.photo_url} alt="" className="h-16 w-16 shrink-0 rounded-tool border border-line object-cover" />
          <span className="flex min-w-[200px] flex-1 flex-col gap-1">
            <SectionLabel>団体が載せた写真</SectionLabel>
            <span className="text-note text-mist">公開の一覧・団体のページ・相談者のホーム・申し出に表示されます。</span>
          </span>
          <Button variant="danger" onClick={() => void removePhoto()}>写真を削除する</Button>
        </div>
      )}
      {org.public_names.length > 0 && (
        <div className="flex flex-col gap-2">
          <SectionLabel>公開ページに載っているメンバーの名前</SectionLabel>
          <Rows>
            {org.public_names.map((m) => (
              <li key={m.membershipId} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
                <span className="min-w-0 wrap-anywhere text-body">{m.name}</span>
                <Button variant="quiet" aria-label={`${m.name}: 名前を削除する`} onClick={() => void removePublicName(m)}>名前を削除する</Button>
              </li>
            ))}
          </Rows>
        </div>
      )}
    </AdminItem>
  )
}

// 運営への知らせ(Discord)のリンクは /admin/vetting#ORG-0001。札が画面に出たあとで、その団体の札まで送って枠で示す。
// 運営の画面はログインと2段階認証が済んでから中身を出すので、札を並べるこの部品の中で行う
function OrgList({ organizations, onChanged, onNotice }: { organizations: Org[]; onChanged: () => Promise<void>; onNotice: (message: string | null) => void }) {
  const [focus, setFocus] = useState<string | null>(null)
  useEffect(() => {
    const hash = decodeURIComponent(window.location.hash.slice(1))
    if (!hash) return
    const el = document.getElementById(hash)
    if (!el) return
    el.scrollIntoView({ block: 'start' })
    const timer = window.setTimeout(() => setFocus(hash), 0)
    return () => window.clearTimeout(timer)
  }, [organizations])
  return <AdminList>{organizations.map((o) => <OrgCard key={o.id} org={o} onChanged={onChanged} onNotice={onNotice} focused={focus === o.display_id} />)}</AdminList>
}

export default function VettingPage() {
  const [status, setStatus] = useState<Status>('APPLIED')
  const fetchOrgs = useCallback(() => apiFetch<{ organizations: Org[]; counts: Record<string, number> }>(`/api/admin/orgs?status=${status}`).catch(() => null), [status])
  const { data, reload } = useLoad(fetchOrgs)
  const [notice, setNotice] = useState<string | null>(null)
  return (
    <AdminShell
      title="審査"
      fresh={data}
      tip="申し込みが届いたら面談をします。承認すると、公開の一覧に載ります。承認した支援団体は、機微な相談と18歳未満の相談も受けられます(内容を見られるのは、2段階認証を済ませたメンバーだけです)。会社・地域として相談するために登録した団体は審査せず、「審査が不要な団体」に表示します。"
    >
      <AdminTabs label="審査の状態" options={STATUSES.map(([key, text]) => ({ key, text, count: data?.counts?.[key] }))} value={status} onChange={setStatus} />
      {notice && <p role="status" className="m-0 rounded-tool bg-leaf-soft px-4 py-3 text-body text-leaf-ink">{notice}</p>}
      {data?.organizations.length === 0 && <Lead>ありません。</Lead>}
      {data && data.organizations.length > 0 && <OrgList organizations={data.organizations} onChanged={reload} onNotice={setNotice} />}
    </AdminShell>
  )
}
