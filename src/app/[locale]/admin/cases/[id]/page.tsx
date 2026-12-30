'use client'

// 運営｜相談の中身。運営への知らせ(Discord)のリンクから開く。指標を決めるのは「指標の仕分け」。ここでは確定の取り消しだけができる。
// ここでは運営が相談を機微として扱うことができる。
import { use, useCallback, useState, type ReactNode } from 'react'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { ReissueHandover } from '@/components/support/ReissueHandover'
import { usePrivateImages } from '@/lib/client/usePrivateImages'
import { FacePhoto } from '@/components/supporters/FacePhoto'
import { COMPANY_STATE_TEXT } from '@/components/admin/companyState'
import { COMPANY_SERVICES, isCompanyServiceKey } from '@/lib/domain/companyServices'
import type { ShownCompany } from '@/lib/server/companyListings'
import { AdminShell } from '@/components/admin/AdminShell'
import { Details, Inset } from '@/components/admin/parts'
import { TELL_RULE, TELL_TIP } from '@/components/admin/tellCopy'
import { jstTime as jst } from '@/lib/domain/jstDate'
import { mayTell } from '@/lib/domain/tellReferral'
import type { CancelReason } from '@/lib/domain/cancelReason'
import { Button, Chip, ErrorNote, Facts, Heading, Lead, Rows, SectionLabel, Spinner, Tip } from '@/components/app/ui'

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
  // 解決のときか解決のあとに相談者が書いた、対策とその後の経過
  outcome: { body: string; createdAt: string } | null
  since: string | null
  wish: string | null
  entryChannel: string
  entryCode: string | null
  proxyName: string | null
  proxyDisplayName: string | null
  // 本人がまだ引き継いでいない、終わっていない代理の相談
  unhandedProxy: boolean
  // 相談者の呼び名。団体に伝える分がある相談でだけ返る
  consulteeName: string | null
  locale: string | null
  country: string | null
  regionName: string | null
  city: string | null
  createdAt: string
  escalatedAt: string | null
  supporterResolvedAt: string | null
  resolvedAt: string | null
  // 相談者が取り消した理由(#241)。理由を聞く前の版で取り消した相談と、退会で取り下げた相談は null
  cancelReason: CancelReason | null
  cancelNote: string | null
}
type Payload = {
  case: AdminCase
  // hidden: 待っているが、支え手がいまは支えられないか、この相談を開けないので、相談者には出していない
  offers: { id: string; kind: string; name: string; status: string; hidden: boolean; acceptedOrder: number | null; createdAt: string; photoUserId: string | null }[]
  referrals: { id: string; status: string; consentedAt: string | null; toldAt: string | null; toldBy: string | null; name: string; phone: string | null; website: string | null; unlisted?: boolean; phoneUnchecked?: boolean }[]
  suggestions: { rank: number; reason: string | null; method: string; name: string; phone: string | null; website: string | null }[]
  // 会社と関係のある相談にだけ付く(#207)。shown = 相談者の画面に実際に表示した会社
  companies?: { service: string | null; chosenAt: string | null; shown: ShownCompany[] }
}

const STATUS: Record<string, string> = { OPEN: '受付中', MATCHED: '支援中', RESOLVED: '解決', CLOSED: '終了', CANCELLED: '取り消し' }
const SUBJECT: Record<string, string> = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域', NATION: '国' }
const REASON: Record<string, string> = { WORDS: '相談に書かれた言葉', MINOR: '18歳未満', INDICATOR: '指標の区分', AI: 'AI の判定', AI_UNAVAILABLE: 'AI で分類できなかった', ADMIN: '運営が指定した', ADMIN_CLEARED: '運営が解除した' }
const SOURCE: Record<string, string> = { SELF: '相談者', AI: 'AI', ADMIN: '運営' }
const INDICATOR_STATUS: Record<string, string> = { PROPOSED: '候補', CONFIRMED: '確定', REJECTED: '除外' }
const OFFER_STATUS: Record<string, string> = { PENDING: '返事待ち', INVITED: '招待', ACCEPTED: '選ばれた', DECLINED: '見送り', WITHDRAWN: '取り下げ', EXPIRED: '期限切れ' }
const REFERRAL_STATUS: Record<string, string> = { CONSENTED: '未連絡', CONTACTED: '連絡済み', DONE: '対応済み', WITHDRAWN: '取り下げ' }
// 相談者の画面の選択肢(messages の consult.cancel.reasons)と同じ言葉
const CANCEL_REASON: Record<CancelReason, string> = { SOLVED_ELSEWHERE: 'ほかの所で解決した', NO_MATCH: '合う支え手が見つからなかった', NO_REPLY: '返事が来なかった', NOT_NOW: '今は相談をやめておきたい', OTHER: 'その他' }
const LOCALE: Record<string, string> = { ja: '日本語', en: '英語', es: 'スペイン語' }

const serviceName = (key: string) => (isCompanyServiceKey(key) ? COMPANY_SERVICES[key] : key)

function entryText(c: AdminCase) {
  if (c.entryChannel === 'SHOP_CODE') return `相談所のコード${c.entryCode ? `(${c.entryCode})` : ''}`
  if (c.entryChannel === 'PROXY') return `支援団体の代理登録(${c.proxyName ?? '—'}${c.proxyDisplayName ? `・呼び名 ${c.proxyDisplayName}` : ''})`
  return c.entryChannel === 'LENS' ? 'LENS' : 'アプリ'
}

function Section({ title, tip, children }: { title: string; tip?: ReactNode; children: ReactNode }) {
  return <section className="flex flex-col gap-4"><div className="flex items-center gap-2"><SectionLabel>{title}</SectionLabel>{tip && <Tip label={`${title}について`}>{tip}</Tip>}</div>{children}</section>
}

// 名前と、補足の事実を並べた 1 行
function Line({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <li className="flex flex-col gap-1 py-3"><span className="text-body">{title}</span><Facts>{children}</Facts></li>
}

// 個人の支え手の顔写真(#178)。押したときだけ読む(見たことが記録に残る)。不適切な写真は削除できる
function SupporterFace({ userId, name }: { userId: string; name: string }) {
  const path = `/api/admin/supporters/${userId}/photo`
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const src = usePrivateImages(open ? [path] : []).get(path)
  const remove = async () => {
    try {
      await apiFetch(path, { method: 'DELETE' })
      setOpen(false)
      setMessage('顔写真を削除しました')
    } catch {
      setMessage('顔写真を削除できませんでした。もう一度お試しください。')
    }
  }
  if (message) return <span role="status">{message}</span>
  if (!open) return <Button variant="quiet" aria-label={`${name}: 顔写真を見る`} onClick={() => setOpen(true)}>顔写真を見る</Button>
  return <span className="flex items-center gap-4"><FacePhoto src={src} size="lg" /><Button variant="quiet" aria-label={`${name}: 顔写真を削除する`} onClick={() => void remove()}>顔写真を削除する</Button></span>
}

// 運営は相談を機微として扱うことができる。
function SensitivityPanel({ c, onDone }: { c: AdminCase; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/admin/cases/${c.id}`, { method: 'PATCH', json: { sensitive: true } })
      await onDone()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'CONFLICT' ? 'ほかの操作と重なりました。ページを再読み込みして、もう一度お試しください。' : '変更できませんでした。')
    } finally {
      setBusy(false)
    }
  }
  const unavailable = c.sensitiveReasons.includes('AI_UNAVAILABLE')
  return (
    <Inset title="機微の扱い">
      <span className="text-body">
        現在は{c.isSensitive ? '機微として扱っています' : '機微として扱っていません'}
        {c.sensitiveReasons.length > 0 ? `(理由: ${c.sensitiveReasons.map((r) => REASON[r] ?? r).join('・')})` : ''}。
      </span>
      {unavailable && c.isSensitive && (
        <Lead>相談が届いたときに AI で分類できなかったので、機微として扱っています。毎日自動で分類し直しますが、分類できたあとも、機微としての扱いは変わりません。</Lead>
      )}
      <span className="text-note leading-[1.8] text-mist">
        機微な相談の内容を運営のほかに見られるのは、承認済みの支援団体のメンバーと、契約中のコーディネーターのメンバーです。どちらも、2段階認証を済ませた人に限ります。個人の支え手には表示されません。
      </span>
      <ErrorNote>{error}</ErrorNote>
      {!c.isSensitive && <><span className="text-note text-mist">機微として扱うと、元に戻せません。</span><Button variant="outline" disabled={busy} onClick={() => void set()}>機微として扱う</Button></>}
    </Inset>
  )
}

// 代理で登録された相談の引き継ぎコードを、運営が発行する。登録した団体が止まった・契約が終わったなどで、本人が団体から受け取れないとき
function HandoverPanel({ caseId }: { caseId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Inset title="引き継ぎコード">
      <Lead>本人から問い合わせがあり、登録した団体からコードを受け取れないときに使います。発行する前に、相談の内容や呼び名を聞いて、本人であることを確認してください。</Lead>
      {open
        ? <ReissueHandover path={`/api/admin/cases/${caseId}/handover-code`} onClose={() => setOpen(false)} />
        : <Button variant="outline" onClick={() => setOpen(true)}>引き継ぎコードを発行する</Button>}
    </Inset>
  )
}

// 指標の確定を取り消す。取り消した指標は「指標の仕分け」の確かめ待ちに戻る
function UndoIndicator({ caseId, code, onDone }: { caseId: string; code: string; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const undo = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await apiFetch('/api/admin/indicators', { method: 'POST', json: { caseId, code, decision: 'UNDO' } })
      await onDone()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button variant="quiet" disabled={busy} aria-label={`${code} の確定を取り消す`} onClick={() => void undo()}>取り消す</Button>
      {failed && <span role="alert" className="text-coral-ink">取り消せませんでした。もう一度お試しください。</span>}
    </>
  )
}

// 団体に伝えたことを記録する・記録を取り消す。取り消すと「団体に伝える相談」の一覧に戻る
function ToldButton({ id, told, onDone }: { id: string; told: boolean; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const set = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await apiFetch(`/api/admin/referrals/${id}`, { method: 'PATCH', json: { told: !told } })
      await onDone()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button variant="quiet" disabled={busy} onClick={() => void set()}>{told ? '記録を取り消す' : '連絡済みにする'}</Button>
      {failed && <span role="alert" className="text-coral-ink">{told ? '取り消せませんでした。' : '記録できませんでした。'}ページを再読み込みしてください。</span>}
    </>
  )
}

// onTold: 伝えた記録が変わったとき(左の一覧の件数を数え直す)
function Inner({ id, onTold }: { id: string; onTold: () => void }) {
  const fetchCase = useCallback(() => apiFetch<Payload>(`/api/admin/cases/${id}`), [id])
  const { data, error, reload } = useLoad(fetchCase)
  if (error) return <Lead>{error instanceof ApiError && error.status === 404 ? '相談が見つかりません。' : '読み込めませんでした。'}</Lead>
  if (!data) return <Spinner />
  const c = data.case
  // 相談者が退会した相談。中身は読めるが、これからすること(機微の変更・つなぎ先への連絡・自動の分類)の説明と操作は出さない(#224)
  const gone = c.consulteeWithdrawnAt
  // 退会のときに題と本文も消した相談(本人が消すと選んだか、今の規約に同意していなかった)
  const erased = gone !== null && c.title === ''
  const telling = mayTell({ status: c.status, consultee_withdrawn_at: gone })
  const toTell = telling && data.referrals.some((r) => r.status === 'CONSENTED')
  const country = c.country && c.country !== 'JP' ? new Intl.DisplayNames(['ja'], { type: 'region' }).of(c.country) ?? c.country : null
  return (
    <div className="grid gap-8 desk:grid-cols-[minmax(0,1fr)_340px] desk:gap-10">
      <div className="flex min-w-0 flex-col gap-8">
        <div className="flex flex-col gap-2">
          <Heading level={2} sentence>{erased ? '相談者が退会した相談' : c.title}</Heading>
          <Facts>
            <span>{c.displayId}</span>
            <span>{jst(c.createdAt)} に受付</span>
            <Chip color="night">{STATUS[c.status] ?? c.status}</Chip>
            {c.urgent && <Chip color="coral">緊急</Chip>}
            {c.isSensitive && <Chip color="coral">機微</Chip>}
            {c.isMinor && <Chip color="coral">18歳未満</Chip>}
          </Facts>
        </div>

        <Section title="相談の内容">
          {gone && <Lead>相談者は {jst(gone)} に退会しました。{erased ? '相談の内容とやりとりは削除しました。' : 'やりとりは削除しました。残っている相談の内容は、運営だけが読めます。'}</Lead>}
          <p className="m-0 max-w-[720px] whitespace-pre-wrap text-lead leading-[1.8]">{c.description}</p>
          <Details rows={[['いつから', c.since], ['どうしたいか', c.wish]]} />
          {/* 提案が 0 件だったときに相談者が書き足したもの(#193)。古い順 */}
          {c.addenda.map((a) => (
            <div key={a.id} className="flex max-w-[720px] flex-col gap-1 border-t border-line pt-4">
              <span className="text-note text-mist">{jst(a.createdAt)} に追記</span>
              <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{a.body}</p>
            </div>
          ))}
          {c.outcome && (
            <div className="flex max-w-[720px] flex-col gap-1 border-t border-line pt-4">
              <span className="text-note text-mist">その後の経過({jst(c.outcome.createdAt)} に相談者が記入)</span>
              <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{c.outcome.body}</p>
            </div>
          )}
        </Section>

        {c.status === 'CANCELLED' && (c.cancelReason || !gone) && (
          <Section title="相談者が取り消した理由">
            <span className="text-body">{c.cancelReason ? CANCEL_REASON[c.cancelReason] : '記録がありません(理由を聞くようになる前に取り消した相談です)。'}</span>
            {c.cancelNote && <p className="m-0 max-w-[720px] whitespace-pre-wrap text-lead leading-[1.8]">{c.cancelNote}</p>}
            {c.cancelReason && <span className="text-note text-mist">読めるのは運営だけです。支え手には「相談が取り消されました」とだけ伝わっています。</span>}
          </Section>
        )}

        <Section title={`申し出 ${data.offers.length}件`}>
          {data.offers.length === 0 ? <Lead>まだありません。</Lead> : (
            <Rows>
              {data.offers.map((o) => (
                <Line key={o.id} title={o.name}>
                  <Chip color={o.status === 'ACCEPTED' ? 'leaf' : 'steel'}>{o.hidden ? '相談者には非表示' : OFFER_STATUS[o.status] ?? o.status}{o.status === 'ACCEPTED' && o.acceptedOrder === 1 ? '(主担当)' : ''}</Chip>
                  <span>{o.kind === 'ORGANIZATION' ? '支援団体' : '個人の支え手'}</span>
                  <span>{jst(o.createdAt)}</span>
                  {o.photoUserId && <SupporterFace key={o.photoUserId} userId={o.photoUserId} name={o.name} />}
                </Line>
              ))}
            </Rows>
          )}
        </Section>

        <Section title="相談者に提案した支援団体">
          {data.suggestions.length === 0 ? <Lead>{gone ? 'ありません。' : data.companies?.service ? '相談者の画面に表示した支援団体はありません。' : '提案はまだありません。受付の直後に作成します。合う団体がないときは、表示されないままです。'}</Lead> : (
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
        </Section>

        {data.companies && (
          <Section title="相談者の画面に表示した会社">
            {data.companies.service && <Details rows={[['AI が選んだサービス', serviceName(data.companies.service)], ['選んだ日時', jst(data.companies.chosenAt)]]} />}
            {data.companies.shown.length === 0 ? <Lead>表示した会社はありません。</Lead> : (
              <Rows>
                {data.companies.shown.map((x) => (
                  <Line key={x.id} title={x.name}>
                    <span>{serviceName(x.service)}</span>
                    <span>{jst(x.firstShownAt)} に初めて表示</span>
                    <a href={x.website} target="_blank" rel="noopener noreferrer nofollow" className="text-night">サイト</a>
                    {x.state !== 'SHOWN' && <Chip color="coral">現在は掲載していません({COMPANY_STATE_TEXT[x.state]})</Chip>}
                  </Line>
                ))}
              </Rows>
            )}
          </Section>
        )}

        <Section title="相談者が「運営から伝えてもらう」を選んだ団体" tip={toTell && TELL_TIP}>
          {toTell && <Lead>{TELL_RULE}</Lead>}
          {toTell && <Details rows={[['相談者の呼び名', c.proxyDisplayName ?? c.consulteeName ?? '—']]} />}
          {data.referrals.length === 0 ? <Lead>ありません。</Lead> : (
            <Rows>
              {data.referrals.map((r) => (
                <Line key={r.id} title={r.name}>
                  <Chip color={r.status === 'CONTACTED' ? 'leaf' : r.status === 'CONSENTED' && telling ? 'tomoshibi' : 'steel'}>{r.status === 'CONSENTED' && !telling ? '連絡の記録なし' : REFERRAL_STATUS[r.status] ?? r.status}</Chip>
                  <span>{jst(r.consentedAt)} に依頼</span>
                  {r.toldAt && <span>{jst(r.toldAt)} に記録{r.toldBy && `(${r.toldBy})`}</span>}
                  {r.phone && <span>電話 {r.phone}{r.phoneUnchecked && '(未確認)'}</span>}
                  {r.website && <a href={r.website} target="_blank" rel="noopener noreferrer" className="text-night">サイト</a>}
                  {r.unlisted && <Chip color="coral">掲載停止</Chip>}
                  {/* 電話したあとに相談が終わっていても、記録はできる。取り消せるのは、続いている相談だけ */}
                  {!gone && (r.status === 'CONSENTED' || (r.status === 'CONTACTED' && telling)) && <ToldButton key={r.status} id={r.id} told={r.status === 'CONTACTED'} onDone={async () => { await reload(); onTold() }} />}
                </Line>
              ))}
            </Rows>
          )}
        </Section>
      </div>

      <div className="flex min-w-0 flex-col gap-8">
        {!gone && <SensitivityPanel c={c} onDone={reload} />}
        {c.unhandedProxy && <HandoverPanel caseId={c.id} />}
        <Section title="相談の情報">
          <Details rows={[
            ['だれの相談か', `${SUBJECT[c.subjectType]}${c.subjectName ? `「${c.subjectName}」` : ''}`],
            ['分野', c.areas.join(' / ')],
            ['地域', [country, c.regionName, c.city].filter(Boolean).join(' ') || '—'],
            ['言語', (c.locale && LOCALE[c.locale]) ?? c.locale ?? '—'],
            ['受付経路', entryText(c)],
            ['24時間申し出なし', c.escalatedAt && jst(c.escalatedAt)],
            ['解決の報告', c.supporterResolvedAt && jst(c.supporterResolvedAt)],
            ['解決', c.resolvedAt && jst(c.resolvedAt)],
          ]} />
        </Section>
        <Section title="指標(分類)">
          {!erased && <span className="text-note leading-[1.8] text-mist">
            {c.indicatorsBy === 'AI'
              ? c.classification
                ? `${c.classification.addenda > 0 ? `相談者の追記(${c.classification.addenda} 回目)を合わせて AI が選び直しました` : '相談が届いたときに AI が選びました'}(${c.classification.model ?? 'モデル不明'}・${jst(c.classification.generatedAt)})。AI の判定: ${c.classification.urgent ? '緊急' : '緊急でない'}・${c.classification.sensitive ? '機微' : '機微でない'}。`
                : `相談が届いたときに AI で分類できませんでした。${gone ? '' : '毎日午前2時に、自動で分類し直します。'}`
              : '相談者が選んだもの(相談フォームに困りごとを選ぶ欄があった頃の相談)と、AI の候補です。'}
          </span>}
          {c.indicators.length === 0 ? <Lead>ありません(分野は「SDGsの隣のお困りごと」)。</Lead> : (
            <Rows>
              {c.indicators.map((i) => (
                <Line key={`${i.source}${i.code}`} title={`${i.code} ${i.text}`}>
                  <Chip color={i.status === 'CONFIRMED' ? 'leaf' : 'steel'}>{INDICATOR_STATUS[i.status] ?? i.status}</Chip>
                  <span>{SOURCE[i.source] ?? i.source}</span>
                  {i.source === 'AI' && i.reason && <span className="tracking-normal">{i.reason}</span>}
                  {i.status === 'CONFIRMED' && <UndoIndicator caseId={c.id} code={i.code} onDone={reload} />}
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
  const [told, setTold] = useState<object | null>(null)
  return (
    <AdminShell title="相談" fresh={told}>
      <Inner id={id} onTold={() => setTold({})} />
    </AdminShell>
  )
}
