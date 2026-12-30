'use client'

// 相談に合いそうな支援団体(#138、盤 13 の置き換え)。届けた相談の内容から 3 つまで選んだものを出す。
// 運営が伝えてよいかは本人が選ぶ。緊急と判定した相談では、AI が選んだ全国の電話窓口が入ることがある。
// 0 件のとき(#193、キャンバスの決定案 K1〜K3。2026-12-09 岡本さん): 見つからなかったことと、書き足すと見つかりやすくなることを出し、
// 相談を決められる人には「書き足す」を出す(その場で欄が開く)。その下に分野を問わない窓口を 1 つ(提案ではないので「運営から伝えてもらう」は出さない)。
// 「運営から伝えてもらう」は、押すと何を伝えるかを出し、もう一度選んでもらう(同意の画面から、選ぶときに移した。押すまで何も伝えない)。
// folded: 選ぶ申し出が届いているとき。たたんで名前と件数だけを出す(docs/ui_rules.md「画面の文の量」)。
// 書き足したら、作り直すあいだは「探しています」を出して読み直す
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useSubmission } from '@/lib/client/submission'
import { useLoad } from '@/lib/client/useLoad'
import { Button, Chip, cx, Disclosure, ErrorNote, Frame, Lead, Opened, Rows, SectionLabel, TextArea, Tip } from '@/components/app/ui'
import { LineIcon } from '@/components/app/LineIcon'
import { addendumDate } from '@/lib/domain/caseAddenda'
import { telHref } from '@/lib/domain/tel'
import type { ConsulteeReferral } from '@/lib/server/consulteeView'
import { SuggestionItem } from './SuggestionItem'

type Suggestion = {
  id: string
  kind: string
  name: string
  reason: string | null
  channels: string[]
  phone: string | null
  website: string | null
  hours: string | null
  unregistered: boolean
  canShare: boolean
  // 全国の団体、または相談者と違う都道府県の団体(name はその都道府県)。同じ都道府県なら null
  area: { kind: 'NATIONWIDE' } | { kind: 'OTHER_PREFECTURE'; name: string | null } | null
  attribution: string | null
  sourceUrl: string
}

// 分野を問わない窓口。説明は窓口の種類ごとの文言(referrals.general.<主体>.<種類>)
type GeneralWindow = Suggestion & { descriptionKey: string }

// 会社(#207)。支援団体ではないので、理由・電話・「運営から伝えてもらう」は持たない
type Company = { id: string; name: string; website: string; area: { kind: 'NATIONWIDE' } | { kind: 'PREFECTURE'; name: string | null } }

type Data = {
  pending: boolean
  suggestions: Suggestion[]
  // 会社を出すときだけ付く。registryDate は、会社名の照合に使った国税庁のデータの日付
  companies?: Company[]
  registryDate?: string
  // 提案が 0 件のときだけ。出せる窓口が無ければ null
  general: GeneralWindow | null
  // 提案が 0 件のときだけ。allowed は今この人が書き足せるか(相談を決められる人で、回数が残っている)
  addendum: { allowed: boolean; maxChars: number } | null
}

// 届けた直後・書き足した直後は提案を作っている途中なので、少しずつ間を空けて読み直す
const POLL_MS = 4_000
const POLL_MAX = 12

// 会社名と所在地の照合に使ったデータの出典(公共データ利用規約 1.0)
const REGISTRY_URL = 'https://www.houjin-bangou.nta.go.jp/'

// 頼んだ団体の、いまの状態。運営が伝えていれば、その日
function AskedState({ toldAt }: { toldAt: string | null }) {
  const t = useTranslations('consult.referrals')
  const locale = useLocale()
  return toldAt ? t('toldOn', { date: addendumDate(toldAt, locale) }) : t('agreed')
}

// たたんだままでも、運営が伝えたことが分かる印
function ToldMark({ asked }: { asked: ConsulteeReferral[] }) {
  const t = useTranslations('consult.referrals')
  const count = asked.filter((r) => r.toldAt).length
  return count > 0 ? <Chip color="leaf">{t('toldCount', { count })}</Chip> : null
}

// 支援中の相談では、提案を出さないので、運営に頼んだ団体と、伝えたかどうかだけを出す
export function AskedReferrals({ asked }: { asked: ConsulteeReferral[] }) {
  const t = useTranslations('consult.referrals')
  if (asked.length === 0) return null
  return (
    <Disclosure title={t('askedTitle')} mark={<ToldMark asked={asked} />}>
      <Rows>
        {asked.map((r) => (
          <li key={r.entryId} className="flex flex-col gap-1 py-4">
            <span className="text-body font-bold leading-[1.6]">{r.name}</span>
            <span className={cx('text-body', r.toldAt ? 'text-leaf-ink' : 'text-mist')}><AskedState toldAt={r.toldAt} /></span>
          </li>
        ))}
      </Rows>
    </Disclosure>
  )
}

export function Referrals({ caseId, canDecide, asked, onAddendum, folded = false }: { caseId: string; canDecide: boolean; asked: ConsulteeReferral[]; onAddendum: () => Promise<void>; folded?: boolean }) {
  const t = useTranslations('consult.referrals')
  const locale = useLocale()
  const fetcher = useCallback(() => apiFetch<Data>(`/api/cases/${caseId}/referrals`), [caseId])
  const { data, reload } = useLoad(fetcher)
  const [polls, setPolls] = useState(0)
  const [agreed, setAgreed] = useState<Set<string>>(new Set(asked.map((r) => r.entryId)))
  const [busyId, setBusyId] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [shareError, setShareError] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const submitOnce = useSubmission()

  useEffect(() => {
    if (!data?.pending || polls >= POLL_MAX) return
    const timer = setTimeout(() => {
      setPolls((n) => n + 1)
      void reload()
    }, POLL_MS)
    return () => clearTimeout(timer)
  }, [data, polls, reload])

  const consent = async (entryId: string) => {
    setBusyId(entryId)
    setShareError(null)
    try {
      await apiFetch(`/api/cases/${caseId}/referrals`, { method: 'POST', json: { entryId } })
      setAgreed((s) => new Set([...s, entryId]))
      setAsking(null)
    } catch {
      setShareError(t('share.failed'))
    } finally {
      setBusyId(null)
    }
  }

  const sendAddendum = async () => {
    setSending(true)
    setSendError(null)
    try {
      await submitOnce((submissionId) => apiFetch(`/api/cases/${caseId}/addenda`, { method: 'POST', submissionId, json: { body: text } }))
      setWriting(false)
      setText('')
      setPolls(0)
      // 書いた内容の札に書き足しを出し、提案は作り直すあいだ「探しています」にする
      await Promise.all([reload(), onAddendum()])
    } catch {
      setSendError(t('add.failed'))
    } finally {
      setSending(false)
    }
  }

  if (!data) return null
  const sourcesOf = (entries: { id: string; attribution: string | null; sourceUrl: string }[]) => [...new Map(entries.map((e) => [e.attribution ?? e.sourceUrl, e])).values()]
  // 出典は札ごとに出さず、一覧の下に1回だけまとめる(PDL1.0・CC BY の表記の義務は一覧の単位で満たす)
  const sourceLine = (entries: { id: string; attribution: string | null; sourceUrl: string }[]) => (
    <p className="m-0 text-note leading-[1.6] text-mist">
      {sourcesOf(entries).map((e, i) => (
        <span key={e.id}>
          {i > 0 && ' ／ '}
          {/* 表記が「出典」で始まるものはそのまま出す */}
          {e.attribution?.startsWith('出典') ? '' : `${t('source')}: `}
          <a href={e.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-mist">{e.attribution ?? e.sourceUrl}</a>
        </span>
      ))}
    </p>
  )

  // たたむときは開いて読む行、そうでなければ枠に入れる
  // たたんだままでも、見つかったかどうかが分かる題にする(state)
  const place = (content: ReactNode, state: string, list = false) => folded ? (
    <Disclosure title={state} mark={<ToldMark asked={asked} />}>
      <Lead>{t('tip')}</Lead>
      {content}
    </Disclosure>
  ) : (
    <Frame title={t('title')} aside={<Tip label={t('tipLabel')}>{t('tip')}</Tip>} list={list}>{content}</Frame>
  )

  if (data.pending) {
    if (polls >= POLL_MAX) return null
    return place(<p className="m-0 text-body text-mist">{t('pending')}</p>, t('pending'))
  }

  // 1 件の見た目は SuggestionItem(体験ページの見本と同じ部品)
  const render = (e: Suggestion, reason: string | null) => (
    <SuggestionItem
      key={e.id}
      kind={e.kind}
      name={e.name}
      facts={[
        ...(e.area ? [e.area.kind === 'NATIONWIDE' ? t('area.nationwide') : e.area.name ? t('area.prefecture', { name: e.area.name }) : t('area.otherPrefecture')] : []),
        ...e.channels.slice(0, 3).map((ch) => t(`channels.${ch}`)),
      ]}
      reason={reason}
      hours={e.hours}
      call={telHref(e.phone)}
      website={e.website}
      share={canDecide && e.canShare && (
        agreed.has(e.id)
          ? <span className="inline-flex min-h-[44px] items-center gap-1 text-body text-leaf-ink"><LineIcon name="check" size={16} /><AskedState toldAt={asked.find((r) => r.entryId === e.id)?.toldAt ?? null} /></span>
          : asking !== e.id && <Button variant="quiet" onClick={() => { setShareError(null); setAsking(e.id) }}>{t('okToShare')}</Button>
      )}
    >
      {asking === e.id && (
        <Opened label={`${e.name} ${t('okToShare')}`} className="mb-2 flex flex-col gap-2 rounded-tool bg-kinari p-4">
          <Lead>{t('share.lead')}</Lead>
          <ErrorNote>{shareError}</ErrorNote>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busyId === e.id} className="flex-auto" onClick={() => void consent(e.id)}>{t('share.yes')}</Button>
            <Button variant="outline" disabled={busyId === e.id} className="flex-auto" onClick={() => setAsking(null)}>{t('share.no')}</Button>
          </div>
        </Opened>
      )}
    </SuggestionItem>
  )

  // 会社は支援団体・窓口のあとに、題を分けて出す(「支援団体」の中に混ぜない)。支援団体があるときの枠は、中の区切りに線が入るので、ここでは引かない
  const companies = data.companies && data.companies.length > 0 && (
    <section className={cx('flex flex-col gap-2 pt-4', (folded || data.suggestions.length === 0) && 'border-t border-line')}>
      <span className="flex items-center gap-2"><SectionLabel>{t('companies.label')}</SectionLabel><Tip label={t('companies.tipLabel')}>{t('companies.tip')}</Tip></span>
      <Rows>
        {data.companies.map((c) => (
          <SuggestionItem
            key={c.id}
            kind="COMPANY"
            name={c.name}
            facts={[t('companies.paid'), ...(c.area.kind === 'NATIONWIDE' ? [t('companies.nationwide')] : c.area.name ? [t('companies.prefecture', { name: c.area.name })] : [])]}
            reason={null}
            hours={null}
            call={null}
            website={c.website}
          />
        ))}
      </Rows>
      <p className="m-0 text-body leading-[1.8]">{t('companies.note')}</p>
      {data.registryDate && (
        <p className="m-0 text-note leading-[1.6] text-mist">
          <a href={REGISTRY_URL} target="_blank" rel="noopener noreferrer" className="text-mist">{t('companies.registry', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(data.registryDate)) })}</a>
        </p>
      )}
    </section>
  )

  if (data.suggestions.length === 0) {
    const canAdd = data.addendum?.allowed === true
    return place(
      <>
        {writing && canAdd ? (
          // 盤 K2: 札がその場で開く。追記だけで、届けたあとは直せない
          <div className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
            <TextArea
              label={t('add.label')}
              compact
              value={text}
              maxLength={data.addendum?.maxChars}
              placeholder={t('add.placeholder')}
              onChange={(ev) => setText(ev.target.value)}
            />
            <span className="text-note leading-[1.6] text-mist">{t('add.note')}</span>
            <ErrorNote>{sendError}</ErrorNote>
            <div className="flex gap-4">
              <Button disabled={sending || text.trim().length === 0} onClick={() => void sendAddendum()} className="flex-1">{t('add.submit')}</Button>
              <Button variant="outline" disabled={sending} onClick={() => { setWriting(false); setSendError(null) }}>{t('add.cancel')}</Button>
            </div>
          </div>
        ) : (
          // 盤 K1: 見つからなかったこと。書き足せる人にだけ、書き足す案内とボタンを出す
          <div className="flex flex-col items-start gap-4 rounded-tool bg-kinari p-4">
            <span className="text-body font-bold leading-[1.6]">{t('none.title')}</span>
            {canAdd && (
              <>
                <Lead>{t('none.hint')}</Lead>
                <Button onClick={() => setWriting(true)}>{t('none.add')}</Button>
              </>
            )}
          </div>
        )}
        {data.general && (
          <>
            <div className="mt-4"><SectionLabel>{t('general.label')}</SectionLabel></div>
            <Rows>{render(data.general, t(`general.${data.general.descriptionKey}`))}</Rows>
            {sourceLine([data.general])}
          </>
        )}
        {companies}
      </>,
      t('none.title'),
    )
  }

  return place(
    <>
      <ul className={cx('m-0 flex list-none flex-col divide-y divide-line p-0', folded && 'border-y border-line')}>{data.suggestions.map((e) => render(e, e.reason))}</ul>
      <div className={folded ? undefined : 'py-4'}>{sourceLine(data.suggestions)}</div>
      {companies && <div className={folded ? undefined : 'pb-4'}>{companies}</div>}
    </>,
    t('titleCount', { count: data.suggestions.length }),
    true,
  )
}
