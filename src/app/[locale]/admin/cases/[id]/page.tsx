'use client'

// 運営｜相談の中身。運営への知らせ(Discord)のリンクから開く。指標を決めるのは「指標の仕分け」。
// ここで直せるのは機微の扱いだけ(AI で分類できず機微にした相談などを、運営が確かめて外す・機微にする。#133)
import { use, useCallback, useState, type ReactNode } from 'react'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { AdminShell } from '@/components/admin/AdminShell'
import { Details, Inset } from '@/components/admin/parts'
import { jstTime as jst } from '@/lib/domain/jstDate'
import { Button, Chip, ErrorNote, Facts, Heading, Lead, Rows, SectionLabel, Spinner } from '@/components/app/ui'

type AdminCase = {
  id: string
  displayId: string
  consulteeWithdrawnAt: string | null
  title: string
  status: string
  subjectType: 'PERSON' | 'COMPANY' | 'COMMUNITY' | 'NATION'
  subjectName: string | null
  urgent: boolean
  isMinor: boolean
  isSensitive: boolean
  sensitiveReasons: string[]
  areas: string[]
  // 分類に使う指標を選んだのは AI(#133 から)か本人(v2 の初め)か
  indicatorsBy: 'AI' | 'SELF'
  indicators: { code: string; text: string; source: string; status: string; confidence: number | null; reason: string | null }[]
  // 届けるときの AI の分類の記録。分類できなかった相談は null。addenda は書き足し(#193)を何回分合わせて分類し直したか(0 = 届けたときの分類)
  classification: { urgent: boolean; sensitive: boolean; model: string | null; generatedAt: string | null; addenda: number } | null
  description: string
  // 届けたあとに相談者が書き足したもの(#193、古い順)
  addenda: { id: string; body: string; createdAt: string }[]
  since: string | null
  wish: string | null
  entryChannel: string
  entryCode: string | null
  proxyName: string | null
  proxyDisplayName: string | null
  locale: string | null
  country: string | null
  regionName: string | null
  city: string | null
  createdAt: string
  escalatedAt: string | null
  supporterResolvedAt: string | null
  resolvedAt: string | null
}
type Payload = {
  case: AdminCase
  offers: { id: string; kind: string; name: string; status: string; acceptedOrder: number | null; createdAt: string }[]
  referrals: { status: string; consentedAt: string | null; name: string; phone: string | null; website: string | null }[]
  suggestions: { rank: number; reason: string | null; method: string; name: string; phone: string | null; website: string | null }[]
}

const STATUS: Record<string, string> = { OPEN: '申し出を待っている', MATCHED: '一緒に進めている', RESOLVED: '解決', CLOSED: '終了', CANCELLED: '取り消し' }
const SUBJECT: Record<string, string> = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域', NATION: '国' }
const REASON: Record<string, string> = { WORDS: '相談に書かれた言葉', MINOR: '18歳未満', INDICATOR: '指標の印', AI: 'AI の判定', AI_UNAVAILABLE: 'AI で分類できなかった', ADMIN: '運営が機微にした', ADMIN_CLEARED: '運営が外した' }
const SOURCE: Record<string, string> = { SELF: '相談者', AI: 'AI', ADMIN: '運営' }
const INDICATOR_STATUS: Record<string, string> = { PROPOSED: '候補', CONFIRMED: '確定', REJECTED: '外した' }
const OFFER_STATUS: Record<string, string> = { PENDING: '返事待ち', INVITED: '招待', ACCEPTED: '選ばれた', DECLINED: '見送り', WITHDRAWN: '取り下げ', EXPIRED: '期限切れ' }
const REFERRAL_STATUS: Record<string, string> = { CONSENTED: '伝えてよい(まだ伝えていない)', CONTACTED: '伝えた', DONE: '済み', WITHDRAWN: '取り下げ' }
const LOCALE: Record<string, string> = { ja: '日本語', en: '英語', es: 'スペイン語' }

function entryText(c: AdminCase) {
  if (c.entryChannel === 'SHOP_CODE') return `相談所のコード${c.entryCode ? `(${c.entryCode})` : ''}`
  if (c.entryChannel === 'PROXY') return `支援団体の代理の登録(${c.proxyName ?? '—'}${c.proxyDisplayName ? `・呼び名 ${c.proxyDisplayName}` : ''})`
  return c.entryChannel === 'LENS' ? 'LENS' : 'アプリ'
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex flex-col gap-4"><SectionLabel>{title}</SectionLabel>{children}</section>
}

// 名前と、補足の事実を並べた 1 行
function Line({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <li className="flex flex-col gap-1 py-3"><span className="text-body">{title}</span><Facts>{children}</Facts></li>
}

// 機微の扱いを運営が直す。外すと、面談済みの支援団体のメンバーなら2つ目の確認なしで中身を読め、会社・地域の相談は個人の支え手にも出る
function SensitivityPanel({ c, onDone }: { c: AdminCase; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = async (sensitive: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/admin/cases/${c.id}`, { method: 'PATCH', json: { sensitive } })
      await onDone()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'CONFLICT' ? 'ほかの操作と重なりました。読み直してから、もう一度選んでください。' : '直せませんでした。')
    } finally {
      setBusy(false)
    }
  }
  const unavailable = c.sensitiveReasons.includes('AI_UNAVAILABLE')
  return (
    <Inset title="機微の扱い">
      <span className="text-body">
        いまは{c.isSensitive ? '機微として扱っています' : '機微として扱っていません'}
        {c.sensitiveReasons.length > 0 ? `(理由: ${c.sensitiveReasons.map((r) => REASON[r] ?? r).join('・')})` : ''}。
      </span>
      {unavailable && (
        <Lead>相談が届いたときに AI で分類できなかったので、念のため機微にしました。本文を読んで、命・暴力・性・虐待・依存・偏見を受けやすい病気にかかわらなければ外してください。毎日自動で分類し直しますが、機微は自動では外れません。</Lead>
      )}
      <span className="text-note leading-[1.8] text-mist">
        機微な相談の中身が見えるのは、承認済みの支援団体と、契約中のコーディネーターのメンバーのうち、認証アプリでの確認を済ませた人だけです。個人の支え手には出ません。
        {c.isMinor
          ? '18歳未満の相談は、機微を外しても、見える人は変わりません。'
          : `機微を外すと、これらの団体のメンバー全員が読めるようになります。${c.subjectType === 'PERSON' ? '' : '会社・地域の相談なので、個人の支え手にも出ます。'}外したあとで、機微に戻すこともできます。`}
      </span>
      <ErrorNote>{error}</ErrorNote>
      <Button variant="outline" disabled={busy} onClick={() => void set(!c.isSensitive)}>{c.isSensitive ? '機微を外す' : '機微として扱う'}</Button>
    </Inset>
  )
}

function Inner({ id }: { id: string }) {
  const fetchCase = useCallback(() => apiFetch<Payload>(`/api/admin/cases/${id}`), [id])
  const { data, error, reload } = useLoad(fetchCase)
  if (error) return <Lead>{error instanceof ApiError && error.status === 404 ? '相談が見つかりません。' : '読み込めませんでした。'}</Lead>
  if (!data) return <Spinner />
  const c = data.case
  // 相談者が退会した相談は、中身を消してあるので、中身に付く説明と操作を出さない(#224)
  const gone = c.consulteeWithdrawnAt
  const country = c.country && c.country !== 'JP' ? new Intl.DisplayNames(['ja'], { type: 'region' }).of(c.country) ?? c.country : null
  return (
    <div className="grid gap-8 desk:grid-cols-[minmax(0,1fr)_340px] desk:gap-10">
      <div className="flex min-w-0 flex-col gap-8">
        <div className="flex flex-col gap-2">
          <Heading level={2} sentence>{gone ? '相談者が退会した相談' : c.title}</Heading>
          <Facts>
            <span>{c.displayId}</span>
            <span>{jst(c.createdAt)} に届いた</span>
            <Chip color="night">{STATUS[c.status] ?? c.status}</Chip>
            {c.urgent && <Chip color="coral">緊急</Chip>}
            {c.isSensitive && <Chip color="coral">機微</Chip>}
            {c.isMinor && <Chip color="coral">18歳未満</Chip>}
          </Facts>
        </div>

        {gone && (
          <Section title="書いた内容">
            <Lead>{jst(gone)} に相談者が退会したので、題・本文・やりとり・地域と、申し出の言葉を消しました。</Lead>
          </Section>
        )}
        {!gone && <Section title="書いた内容">
          <p className="m-0 max-w-[720px] whitespace-pre-wrap text-lead leading-[1.8]">{c.description}</p>
          <Details rows={[['いつから', c.since], ['どうしたいか', c.wish]]} />
          {/* 提案が 0 件だったときに相談者が書き足したもの(#193)。古い順 */}
          {c.addenda.map((a) => (
            <div key={a.id} className="flex max-w-[720px] flex-col gap-1 border-t border-line pt-4">
              <span className="text-note text-mist">{jst(a.createdAt)} に書き足し</span>
              <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{a.body}</p>
            </div>
          ))}
        </Section>}

        <Section title={`申し出 ${data.offers.length}件`}>
          {data.offers.length === 0 ? <Lead>まだありません。</Lead> : (
            <Rows>
              {data.offers.map((o) => (
                <Line key={o.id} title={o.name}>
                  <Chip color={o.status === 'ACCEPTED' ? 'leaf' : 'steel'}>{OFFER_STATUS[o.status] ?? o.status}{o.acceptedOrder === 1 ? '(中心)' : ''}</Chip>
                  <span>{o.kind === 'ORGANIZATION' ? '支援団体' : '個人の支え手'}</span>
                  <span>{jst(o.createdAt)}</span>
                </Line>
              ))}
            </Rows>
          )}
        </Section>

        {!gone && <Section title="相談者に提案した支援団体">
          {data.suggestions.length === 0 ? <Lead>まだありません(届けた直後に作ります。合う団体がないときも出ません)。</Lead> : (
            <Rows>
              {data.suggestions.map((s) => (
                <Line key={s.rank} title={`${s.rank}. ${s.name}`}>
                  <span>{s.method === 'AI' ? 'AI が選んだ' : 'あらかじめ決めた条件で選んだ'}</span>
                  {s.phone && <span>電話 {s.phone}</span>}
                  {s.reason && <span className="tracking-normal">{s.reason}</span>}
                </Line>
              ))}
            </Rows>
          )}
        </Section>}

        <Section title="相談者が「運営から伝えてもらう」を選んだ団体">
          {data.referrals.length > 0 && !gone && <Lead>運営からこの団体に連絡し、相談者の呼び名と相談の内容を伝えてください。相談者の連絡先は伝えないでください。</Lead>}
          {data.referrals.length === 0 ? <Lead>ありません。</Lead> : (
            <Rows>
              {data.referrals.map((r, i) => (
                <Line key={i} title={r.name}>
                  <Chip color={r.status === 'CONSENTED' ? 'tomoshibi' : 'steel'}>{REFERRAL_STATUS[r.status] ?? r.status}</Chip>
                  <span>{jst(r.consentedAt)}</span>
                  {r.phone && <span>電話 {r.phone}</span>}
                  {r.website && <a href={r.website} target="_blank" rel="noopener noreferrer" className="text-night">サイト</a>}
                </Line>
              ))}
            </Rows>
          )}
        </Section>
      </div>

      <div className="flex min-w-0 flex-col gap-8">
        {!gone && <SensitivityPanel c={c} onDone={reload} />}
        <Section title="相談の情報">
          <Details rows={[
            ['だれの相談か', `${SUBJECT[c.subjectType]}${c.subjectName ? `「${c.subjectName}」` : ''}`],
            ['分野', c.areas.join(' / ')],
            ['地域', [country, c.regionName, c.city].filter(Boolean).join(' ') || '—'],
            ['言語', (c.locale && LOCALE[c.locale]) ?? c.locale ?? '—'],
            ['入口', entryText(c)],
            ['24時間申し出なし', c.escalatedAt && jst(c.escalatedAt)],
            ['解決の報告', c.supporterResolvedAt && jst(c.supporterResolvedAt)],
            ['解決', c.resolvedAt && jst(c.resolvedAt)],
          ]} />
        </Section>
        <Section title="指標(分類)">
          {!gone && <span className="text-note leading-[1.8] text-mist">
            {c.indicatorsBy === 'AI'
              ? c.classification
                ? `${c.classification.addenda > 0 ? `相談者の書き足し(${c.classification.addenda} 回目)を合わせて AI が選び直しました` : '相談が届いたときに AI が選びました'}(${c.classification.model ?? 'モデル不明'}・${jst(c.classification.generatedAt)})。AI の判定: ${c.classification.urgent ? '緊急' : '緊急でない'}・${c.classification.sensitive ? '機微' : '機微でない'}。`
                : '相談が届いたときに AI で分類できませんでした。毎日午前2時に、自動で分類し直します。'
              : '相談者が選んだもの(相談フォームに困りごとを選ぶ欄があった頃の相談)と、AI の候補です。'}
          </span>}
          {c.indicators.length === 0 ? <Lead>ありません(分野は「SDGsの隣のお困りごと」)。</Lead> : (
            <Rows>
              {c.indicators.map((i) => (
                <Line key={`${i.source}${i.code}`} title={`${i.code} ${i.text}`}>
                  <Chip color={i.status === 'CONFIRMED' ? 'leaf' : 'steel'}>{INDICATOR_STATUS[i.status] ?? i.status}</Chip>
                  <span>{SOURCE[i.source] ?? i.source}</span>
                  {i.source === 'AI' && i.reason && <span className="tracking-normal">{i.reason}</span>}
                </Line>
              ))}
            </Rows>
          )}
          <Link href="/admin/indicators" className="inline-flex min-h-[44px] items-center self-start text-body text-night underline underline-offset-4">指標の仕分けを開く</Link>
        </Section>
      </div>
    </div>
  )
}

export default function AdminCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return (
    <AdminShell title="相談">
      <Inner id={id} />
    </AdminShell>
  )
}
