'use client'

// 管理者: お知らせ管理(一覧・作成・編集・公開/取り下げ・削除・AI下書き・見え方の確認)。
// 設計: docs/news_section_design.md §2.2 / §3。管理ダッシュボードには足さず独立ページにする。
// 2026-10-21 レビュー(運営者・操作設計・安全の 3 観点)を反映: 状態ごとの操作ボタン、毎回の確認、
// 未保存の変更の保護、保存中・AI 作成中の切り替え禁止、本物と同じ見え方の確認。
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase/client'
import {
    NEWS_CATEGORIES, NEWS_CATEGORY_META, NEWS_TITLE_MAX, NEWS_BODY_MAX, NEWS_MATERIAL_MAX, NEWS_PAGE_TEXT_MAX, NEWS_SOURCE_URLS_MAX,
    type NewsCategory, type NewsPostAdmin, type NewsPostListItem, type NewsStatus,
} from '@/lib/constants/news'
import { NewsBodyView } from '@/components/news/NewsBodyView'
import { LinkCardView } from '@/components/news/LinkCardView'
import type { LinkPreview } from '@/lib/news/linkPreview'
import { SupporterTileView } from '@/components/news/SupporterTileView'
import { supporterIdFromUrl, supporterPageUrl, type SupporterTileData } from '@/lib/news/supporterTile'
import { formatNewsDate } from '@/lib/news/format'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminTabs, Inset } from '@/components/admin/parts'
import { NewsPublishPanel } from '@/components/admin/NewsPublishPanel'
import { ButtonAnchor } from '@/components/app/ButtonLink'
import { LineIcon } from '@/components/app/LineIcon'
import { Button, buttonClass, Card, Chip, cx, ErrorNote, Facts, FieldName, Heading, Rows, Segmented, SelectField, Spinner, TextArea, TextField, Tip } from '@/components/app/ui'
import { hasUnresolvedPlaceholder, parseNewsBody } from '@/lib/news/bodyBlocks'
import { hiddenNote } from '@/lib/news/draftMask'
import { isMailableNews } from '@/lib/domain/newsMail'

type FormState = {
    category: NewsCategory
    title: string
    body: string
    external_url: string
    published_at: string   // "YYYY-MM-DD" または空(空なら公開した日が入る)
}
// notes = 手で書く材料 / urls = 読み取るページ(参加団体・インタビュー)/ pageText = ページから読み取った内容(確認・修正できる)
type Materials = { notes: string; urls: string[]; pageText: string }
type ListFilter = 'ALL' | NewsStatus

// 日本時間の YYYY-MM-DD(sv-SE ロケールは ISO 形式で日付を出す)
const JST_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' })
const toDateInput = (iso: string | null) => (iso ? JST_DATE.format(new Date(iso)) : '')
const todayInput = () => JST_DATE.format(new Date())
const JST_TIME = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })
const emptyForm = (): FormState => ({
    category: 'NOTICE', title: '', body: '', external_url: '', published_at: '',
})
const emptyMaterials = (): Materials => ({ notes: '', urls: [''], pageText: '' })
// URL から下書きを作れる種別(材料がよそのページにあるもの)
const URL_SOURCE_CATEGORIES: NewsCategory[] = ['SUPPORTER_JOINED', 'INTERVIEW', 'TOPIC']
const formFromPost = (post: NewsPostAdmin): FormState => ({
    category: post.category,
    title: post.title,
    body: post.body,
    external_url: post.external_url ?? '',
    published_at: toDateInput(post.published_at),
})
const sameForm = (a: FormState, b: FormState) => JSON.stringify(a) === JSON.stringify(b)

const STATUS_LABEL: Record<NewsStatus, string> = { DRAFT: '下書き', PUBLISHED: '公開中' }
const LIST_FILTERS: readonly ListFilter[] = ['ALL', 'PUBLISHED', 'DRAFT']
const EDITOR_TABS = [{ key: 'write', text: '編集' }, { key: 'preview', text: 'プレビュー' }] as const
const DISCARD_MESSAGE = '保存していない変更があります。破棄して移動しますか?'

function hostnameOf(url: string) {
    try { return new URL(url).hostname } catch { return url }
}

// 入力欄の下に置く説明
function Note({ children }: { children: ReactNode }) {
    return <p className="m-0 text-note leading-[1.6] text-mist">{children}</p>
}

// 入力欄の名前の横に置く補足(TextArea は hint を持たないので、TextField の hint と同じ見た目で添える)
function LabelHint({ children }: { children: ReactNode }) {
    return <span className="ml-2 text-note font-normal tracking-normal text-mist">{children}</span>
}

// 管理画面のプレビュー用のリンクカード。リンク先の情報が取れたら公開ページと同じカード、取得中・失敗は仮の枠
type PreviewMap = Record<string, LinkPreview | { tile: SupporterTileData } | 'loading' | 'error'>
function PreviewLinkCard({ url, previews }: { url: string; previews: PreviewMap }) {
    const state = previews[url]
    if (state && state !== 'loading' && state !== 'error') {
        return 'tile' in state ? <SupporterTileView data={state.tile} /> : <LinkCardView preview={state} />
    }
    return (
        <div className="rounded-tool border border-dashed border-line-strong bg-kinari p-4">
            <p className="m-0 text-note text-mist">{state === 'error' ? (supporterIdFromUrl(url) ? 'サイト内の支援団体が見つかりませんでした(公開ページには何も表示されません)' : 'リンク先のカードを取得できませんでした(公開ページではドメインだけのカードになります)') : 'リンク先のカードを読み込んでいます…'}</p>
            <p className="m-0 mt-1 break-all text-body text-ink-soft">{hostnameOf(url)}</p>
        </div>
    )
}

// 見え方の確認でカードにする URL(本文で 1 行だけの URL と、外部リンク)
const URL_ONLY = /^https?:\/\/\S+$/
function previewUrlsOf(form: FormState) {
    const urls = parseNewsBody(form.body)
        .filter((b) => b.kind === 'paragraph' && b.lines.length === 1 && URL_ONLY.test(b.lines[0]))
        .map((b) => (b.kind === 'paragraph' ? b.lines[0].replace(/[.,;:!?)\]'"]+$/, '') : ''))
    if (form.external_url.trim()) urls.push(form.external_url.trim())
    return [...new Set(urls)]
}

// 記事ページ(news/[id]/page.tsx)と同じ並び(題・日付・種別・本文・外部リンク)
function ArticlePreview({ form, previews }: { form: FormState; previews: PreviewMap }) {
    const dateIso = form.published_at ? `${form.published_at}T00:00:00+09:00` : new Date().toISOString()
    const externalUrl = form.external_url.trim()
    return (
        <Card className="p-4 desk:p-6">
            {/* data-side: 公開ページと同じ文字の大きさで出す(globals.css) */}
            <article data-side="consult" className="flex flex-col gap-8">
                <div className="flex flex-col gap-2">
                    <Heading className="wrap-anywhere">{form.title || '(タイトル未入力)'}</Heading>
                    <Facts>
                        <time>{formatNewsDate(dateIso, 'ja')}</time>
                        <span>{NEWS_CATEGORY_META[form.category].labelJa}</span>
                    </Facts>
                </div>
                {form.body.trim()
                    ? <NewsBodyView body={form.body} renderLinkCard={(url, key) => <PreviewLinkCard key={key} url={url} previews={previews} />} />
                    : <p className="m-0 text-body text-mist">(本文なし)</p>}
                {externalUrl && (
                    <div className="flex flex-col gap-4">
                        <PreviewLinkCard url={externalUrl} previews={previews} />
                        <div className="flex flex-col gap-2">
                            {/* 見た目だけ。押しても開かない */}
                            <span className={buttonClass('night')}>
                                続きを読む(外部サイトが開きます)<LineIcon name="external" size={20} className="shrink-0" />
                            </span>
                            <span className="text-note text-mist wrap-anywhere">リンク先: {hostnameOf(externalUrl)}</span>
                        </div>
                    </div>
                )}
            </article>
        </Card>
    )
}

export default function AdminNewsPage() {
    const router = useRouter()
    const [posts, setPosts] = useState<NewsPostListItem[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    // 操作の結果(操作欄のボタンのすぐ上に出す。成功は次に編集を始めるまで残す)
    const [notice, setNotice] = useState<string | null>(null)
    const [noticeLink, setNoticeLink] = useState<string | null>(null)
    // AI 下書きの結果(AI の欄の中に出す)
    const [aiMessage, setAiMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
    // 削除の知らせ(編集欄ごと消えることがあるので、画面の下にしばらく出す)
    const [toast, setToast] = useState<string | null>(null)
    // 保存した記事の行を一覧でしばらく光らせる
    const [flashId, setFlashId] = useState<string | null>(null)
    const [listFilter, setListFilter] = useState<ListFilter>('ALL')
    // 一覧の検索(タイトル)と種別の絞り込み
    const [listQuery, setListQuery] = useState('')
    const [listCategory, setListCategory] = useState<NewsCategory | 'ALL'>('ALL')
    // 編集を開くときに本文を読み込んでいる記事
    const [openingId, setOpeningId] = useState<string | null>(null)

    const [selectedId, setSelectedId] = useState<string | null>(null)
    // 編集欄の状態: none = 何も開いていない / new = 新しいお知らせ / edit = 既存の記事
    const [mode, setMode] = useState<'none' | 'new' | 'edit'>('none')
    const [form, setForm] = useState<FormState>(emptyForm)
    const [savedForm, setSavedForm] = useState<FormState>(emptyForm)
    const [materials, setMaterials] = useState<Materials>(emptyMaterials)
    const [tab, setTab] = useState<'write' | 'preview'>('write')
    const [aiOpen, setAiOpen] = useState(true)
    const [saving, setSaving] = useState(false)
    const [deleting, setDeleting] = useState(false)
    const [generating, setGenerating] = useState(false)
    // AI 下書きの進み具合(URL からのときは「読み取り中」→「下書き中」)
    const [genPhase, setGenPhase] = useState<'reading' | 'writing' | null>(null)
    const [formError, setFormError] = useState<string | null>(null)
    // 押したボタン(「…しています」をそのボタンにだけ出す)
    const [savingAction, setSavingAction] = useState<'draft' | 'publish' | 'apply' | 'unpublish' | null>(null)
    // 公開の画面(メールでも送るかを選ぶ。#241)を開いている
    const [publishing, setPublishing] = useState(false)
    const actionsRef = useRef<HTMLDivElement>(null)
    const editorRef = useRef<HTMLElement>(null)
    // 見え方の確認で出すリンクカードの情報(URL ごとに 1 回だけ取る)
    const [previews, setPreviews] = useState<PreviewMap>({})
    // 「サイト内の団体」の選択肢(登録済みで公開中の団体)
    const [supporterOptions, setSupporterOptions] = useState<{ id: string; name: string }[] | null>(null)

    const selected = posts.find((p) => p.id === selectedId) ?? null
    const savedStatus: NewsStatus | null = selected?.status ?? null // null = まだ保存していない新しいお知らせ
    const busy = saving || deleting || generating || openingId !== null
    // 未保存の変更: 新しいお知らせは「何か書いたか」で判断する(種別を選んだだけでは変更扱いにしない)
    const hasMaterials = Boolean(materials.notes.trim() || materials.pageText.trim() || materials.urls.some((u) => u.trim()))
    const isDirty = mode === 'new'
        ? Boolean(form.title.trim() || form.body.trim() || form.external_url.trim() || form.published_at || hasMaterials)
        : !sameForm(form, savedForm) || hasMaterials

    const authHeader = useCallback(async () => {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) {
            router.push('/start?next=/admin/news')
            return null
        }
        return { Authorization: `Bearer ${session.access_token}` }
    }, [router])

    const loadPosts = useCallback(async () => {
        setError(null)
        try {
            const headers = await authHeader()
            if (!headers) return
            const res = await fetch('/api/admin/news', { headers, cache: 'no-store' })
            // 運営で、2段階認証まで済んでいなければ運営の入口へ(そこで認証アプリのコードを入れる)
            if (res.status === 401 || res.status === 403) {
                router.push('/admin')
                return
            }
            const result = await res.json()
            if (!res.ok) throw new Error(result.error || 'お知らせの取得に失敗しました')
            const list = (result.posts ?? []) as NewsPostListItem[]
            setPosts(list)
            return list
        } catch (err) {
            setError(err instanceof Error ? err.message : 'お知らせの取得に失敗しました')
        } finally {
            setLoading(false)
        }
        return null
    }, [authHeader, router])

    useEffect(() => { loadPosts() }, [loadPosts])

    useEffect(() => {
        if (tab !== 'preview') return
        const missing = previewUrlsOf(form).filter((url) => !(url in previews))
        if (missing.length === 0) return
        setPreviews((prev) => ({ ...prev, ...Object.fromEntries(missing.map((url) => [url, 'loading' as const])) }))
        ;(async () => {
            const headers = await authHeader()
            if (!headers) return
            await Promise.all(missing.map(async (url) => {
                try {
                    const supporterId = supporterIdFromUrl(url)
                    if (supporterId) {
                        const res = await fetch(`/api/public/supporters/${supporterId}`, { cache: 'no-store' })
                        const result = await res.json()
                        if (!res.ok) { setPreviews((prev) => ({ ...prev, [url]: 'error' })); return }
                        const sp = result.supporter
                        const tile: SupporterTileData = {
                            id: sp.id, name: sp.organization_name ?? sp.display_name, photoUrl: sp.photo_url ?? null, supporterType: sp.supporter_type, createdAt: sp.created_at, bio: sp.bio,
                            resolvedCount: sp.resolved_count ?? 0,
                            badgeCount: Object.values((result.badges ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0),
                            nationwide: Boolean(sp.service_area_nationwide),
                            areaNames: ((sp.service_areas ?? []) as { name_local: string }[]).map((a) => a.name_local),
                        }
                        setPreviews((prev) => ({ ...prev, [url]: { tile } }))
                        return
                    }
                    const res = await fetch('/api/admin/news/link-preview', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })
                    const result = await res.json()
                    setPreviews((prev) => ({ ...prev, [url]: res.ok ? result.preview as LinkPreview : 'error' }))
                } catch {
                    setPreviews((prev) => ({ ...prev, [url]: 'error' }))
                }
            }))
        })()
    }, [tab, form, previews, authHeader])

    useEffect(() => {
        if (form.category !== 'SUPPORTER_JOINED' || supporterOptions !== null) return
        fetch('/api/public/supporters', { cache: 'no-store' })
            .then((res) => res.json())
            .then((d) => setSupporterOptions(((d.supporters ?? []) as { id: string; organization_name?: string; display_name?: string }[])
                .map((sp) => ({ id: sp.id, name: sp.organization_name ?? sp.display_name ?? '' }))
                .sort((a, b) => a.name.localeCompare(b.name, 'ja'))))
            .catch(() => setSupporterOptions([]))
    }, [form.category, supporterOptions])

    // 保存のあとに編集を始めたら、前の結果(「公開しました」など)は消す
    useEffect(() => {
        if (isDirty) { setNotice(null); setNoticeLink(null) }
    }, [isDirty])

    useEffect(() => {
        if (!toast) return
        const timer = setTimeout(() => setToast(null), 6000)
        return () => clearTimeout(timer)
    }, [toast])

    useEffect(() => {
        if (!flashId) return
        const timer = setTimeout(() => setFlashId(null), 2000)
        return () => clearTimeout(timer)
    }, [flashId])

    // 未保存の変更があるまま、タブを閉じる・再読み込みするときに止める
    useEffect(() => {
        if (!isDirty) return
        const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault() }
        window.addEventListener('beforeunload', onBeforeUnload)
        return () => window.removeEventListener('beforeunload', onBeforeUnload)
    }, [isDirty])

    const scrollToEditor = () => {
        // 編集欄は開いたあとに描画されるので、描画を待ってから移動する。1080 は 2 列になる幅(globals.css の --breakpoint-desk)
        if (typeof window !== 'undefined' && window.innerWidth < 1080) setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    }

    const resetEditor = (nextMode: 'none' | 'new') => {
        setMode(nextMode)
        setSelectedId(null)
        setForm(emptyForm())
        setSavedForm(emptyForm())
        setMaterials(emptyMaterials())
        setTab('write')
        setAiOpen(true)
        setFormError(null)
    }

    // 編集をやめて、何も開いていない状態に戻る
    const closeEditor = () => {
        if (busy) return
        if (isDirty && !window.confirm('保存していない変更があります。破棄して閉じますか?')) return
        resetEditor('none')
        setNotice(null)
        setNoticeLink(null)
        setAiMessage(null)
    }

    // 保存した時点の内容に戻す(編集は続ける)
    const revertChanges = () => {
        if (!window.confirm('保存していない変更を取り消して、保存した時点の内容に戻します。よろしいですか?')) return
        setForm(savedForm)
        setMaterials(emptyMaterials())
        setFormError(null)
        setNotice('変更を取り消しました')
    }

    const startNew = () => {
        if (busy) return
        if (isDirty && !window.confirm(DISCARD_MESSAGE)) return
        setMode('new')
        setSelectedId(null)
        setForm(emptyForm())
        setSavedForm(emptyForm())
        setMaterials(emptyMaterials())
        setTab('write')
        setAiOpen(true)
        setFormError(null)
        setNotice(null)
        setNoticeLink(null)
        setAiMessage(null)
        scrollToEditor()
    }

    // 編集を開く。一覧には本文が入っていないので、ここで 1 件だけ読む
    const selectPost = async (post: NewsPostListItem) => {
        if (busy || post.id === selectedId) { scrollToEditor(); return }
        if (isDirty && !window.confirm(DISCARD_MESSAGE)) return
        setOpeningId(post.id)
        try {
            const headers = await authHeader()
            if (!headers) return
            const res = await fetch(`/api/admin/news/${post.id}`, { headers, cache: 'no-store' })
            const result = await res.json()
            if (!res.ok) throw new Error(result.error || 'お知らせを開けませんでした')
            const next = formFromPost(result.post as NewsPostAdmin)
            setMode('edit')
            setSelectedId(post.id)
            setForm(next)
            setSavedForm(next)
            setMaterials(emptyMaterials())
            setTab('write')
            setAiOpen(false)
            setFormError(null)
            setNotice(null)
            setNoticeLink(null)
            setAiMessage(null)
            scrollToEditor()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'お知らせを開けませんでした')
            await loadPosts()
        } finally {
            setOpeningId(null)
        }
    }

    const update = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((prev) => ({ ...prev, [key]: value }))

    // 本文の最後に置く「サイト内の団体ページ」の行(表示のときに団体タイルになる)
    const linkedSupporterId = form.body.split('\n').map((line) => supporterIdFromUrl(line.trim())).find(Boolean) ?? ''
    const setLinkedSupporter = (id: string) => setForm((prev) => {
        const kept = prev.body.split('\n').filter((line) => !supporterIdFromUrl(line.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()
        return { ...prev, body: id ? `${kept}${kept ? '\n\n' : ''}${supporterPageUrl(id)}` : kept }
    })

    // AI に下書きを書かせる(材料: 手で書いたメモ + ページから読み取った内容)
    // externalUrl: 記事の外部リンク(インタビューの締めの一文が、リンク先に合わせて変わる)
    // 返すもの: AI に送る前に伏せたものの知らせ(なければ空)
    const requestDraft = async (headers: Record<string, string>, notes: string, pageText: string, externalUrl: string) => {
        setGenPhase('writing')
        const res = await fetch('/api/admin/news/draft', {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ category: form.category, externalUrl: externalUrl || null, materials: { notes, pageText } }),
        })
        const result = await res.json()
        if (!res.ok) throw new Error(result.error || '下書きを作れませんでした')
        setForm((prev) => ({ ...prev, title: result.draft.title, body: result.draft.body }))
        return hiddenNote(result.hidden ?? {})
    }

    const confirmOverwrite = () => !(form.title.trim() || form.body.trim()) || window.confirm('タイトルか本文が入力済みです。AIの下書きで上書きしますか?')

    // 材料(メモと、読み取り済みの内容)から下書きを作る
    const handleGenerate = async () => {
        setFormError(null)
        setAiMessage(null)
        if (!materials.notes.trim() && !materials.pageText.trim()) {
            setAiMessage({ kind: 'error', text: '材料を入力してください' })
            return
        }
        if (!confirmOverwrite()) return
        setGenerating(true)
        try {
            const headers = await authHeader()
            if (!headers) return
            const hidden = await requestDraft(headers, materials.notes, materials.pageText, form.external_url.trim())
            setAiMessage({ kind: 'ok', text: `AIの下書きを入力しました。${hidden}内容を確認して修正し、[要確認]の箇所は必ず書き換えてください。まだ保存していません` })
        } catch (err) {
            setAiMessage({ kind: 'error', text: err instanceof Error ? err.message : '下書きを作れませんでした' })
        } finally {
            setGenerating(false)
            setGenPhase(null)
        }
    }

    // URL のページを読み取ってから、そのまま下書きまで作る(参加団体・インタビュー)
    const handleGenerateFromUrls = async () => {
        setFormError(null)
        setAiMessage(null)
        const urls = materials.urls.map((u) => u.trim()).filter(Boolean)
        if (urls.length === 0) {
            setAiMessage({ kind: 'error', text: 'URL を入力してください' })
            return
        }
        if (!confirmOverwrite()) return
        setGenerating(true)
        setGenPhase('reading')
        try {
            const headers = await authHeader()
            if (!headers) return
            const res = await fetch('/api/admin/news/fetch-page', {
                method: 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify({ urls }),
            })
            const result = await res.json()
            if (!res.ok) throw new Error(result.error || 'ページを読み取れませんでした')
            const pages = result.pages as ({ ok: true; url: string; title: string; text: string } | { ok: false; url: string; reason: string })[]
            const okPages = pages.filter((p): p is { ok: true; url: string; title: string; text: string } => p.ok)
            const failed = pages.filter((p): p is { ok: false; url: string; reason: string } => !p.ok)
            if (okPages.length === 0) {
                setAiMessage({ kind: 'error', text: `ページを読み取れませんでした(${failed.map((f) => f.reason).join(' / ')})。ページの本文をコピーして、下の「材料」の欄に貼り付けてください` })
                return
            }
            const pageText = okPages.map((p) => `【ページ: ${p.title || p.url}】${p.url}\n${p.text}`).join('\n\n').slice(0, NEWS_PAGE_TEXT_MAX)
            setMaterials((m) => ({ ...m, pageText }))
            // 読み取ったページ(1 つ目)を記事の外部リンクにする(空のときだけ。記事の下にカードとボタンが出る)
            const firstUrl = urls[pages.findIndex((p) => p.ok)]
            const linked = !form.external_url.trim() && Boolean(firstUrl)
            const hidden = await requestDraft(headers, materials.notes, pageText, form.external_url.trim() || firstUrl)
            if (linked) setForm((prev) => ({ ...prev, external_url: firstUrl }))
            const note = failed.length > 0 ? `(読み取れなかったページ: ${failed.map((f) => f.url).join('、')})` : ''
            setAiMessage({ kind: 'ok', text: `ページを読み取って下書きを入力しました${note}。${linked ? '読み取ったページを外部リンクに設定しました。' : ''}AIが読んだ内容は「AI が読んだ内容を確認する」を開くと見られます。${hidden}内容を確認して修正し、[要確認]の箇所は必ず書き換えてください。まだ保存していません` })
        } catch (err) {
            setAiMessage({ kind: 'error', text: err instanceof Error ? err.message : '下書きを作れませんでした' })
        } finally {
            setGenerating(false)
            setGenPhase(null)
        }
    }

    // 保存の本体。押したボタン(action)で、送る状態と結果の文言が決まる。保存できたかを返す
    type SaveAction = 'draft' | 'publish' | 'apply' | 'unpublish'
    const save = async (action: SaveAction, publishedAtOverride?: string): Promise<boolean> => {
        setFormError(null)
        setNotice(null)
        setNoticeLink(null)
        if (!form.title.trim()) { setFormError('タイトルを入力してください'); return false }
        if (!form.body.trim() && !form.external_url.trim()) { setFormError('本文か外部リンクのどちらかを入力してください'); return false }
        const status: NewsStatus = action === 'publish' || action === 'apply' ? 'PUBLISHED' : 'DRAFT'
        const requestId = selectedId
        const sentForm = publishedAtOverride !== undefined ? { ...form, published_at: publishedAtOverride } : form
        setSaving(true)
        setSavingAction(action)
        try {
            const headers = await authHeader()
            if (!headers) return false
            const res = await fetch(requestId ? `/api/admin/news/${requestId}` : '/api/admin/news', {
                method: requestId ? 'PATCH' : 'POST',
                headers: { ...headers, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    category: sentForm.category,
                    title: sentForm.title,
                    body: sentForm.body,
                    external_url: sentForm.external_url.trim() || null,
                    published_at: sentForm.published_at || null,
                    status,
                }),
            })
            const result = await res.json()
            if (!res.ok) throw new Error(result.error || '保存できませんでした')
            const saved = result.post as NewsPostAdmin
            const next = { ...sentForm, published_at: toDateInput(saved.published_at) }
            setMode('edit')
            setSelectedId(saved.id)
            setForm(next)
            setSavedForm(next)
            setMaterials(emptyMaterials())
            await loadPosts()
            const where = 'お知らせ一覧ページに掲載されています'
            const time = JST_TIME.format(new Date())
            const message: Record<SaveAction, string> = {
                draft: `${time} 下書きを保存しました。サイトには未公開です`,
                publish: `${time} 公開しました。${where}`,
                apply: `${time} サイトの記事を更新しました。${where}`,
                unpublish: `${time} 非公開にしました。記事は下書きとして残っています`,
            }
            setNotice(message[action])
            setNoticeLink(status === 'PUBLISHED' ? `/news/${saved.id}` : null)
            setFlashId(saved.id)
            return true
        } catch (err) {
            const message = err instanceof Error ? err.message : '保存できませんでした'
            // 新規作成で通信が途中で切れた場合、サーバー側では作られていることがある。一覧を読み直して二重登録を防ぐ
            if (!requestId) {
                await loadPosts()
                setFormError(`保存できませんでした(${message})。一覧に同じ記事ができていないか確認してから、もう一度押してください`)
            } else {
                setFormError(`保存できませんでした。サイトの状態は変わっていません(${message})`)
            }
            return false
        } finally {
            setSaving(false)
            setSavingAction(null)
        }
    }

    // 公開するときの公開日: 空なら公開した日(サーバーが入れる)。古い日付なら今日にするか聞く。未来の日付は予約公開ではないことを伝える
    const confirmPublishDate = (): string | undefined | null => {
        const date = form.published_at
        const today = todayInput()
        if (date && date < today) {
            return window.confirm(`公開日が ${date} のままです。今日(${today})の日付にしますか?\n「キャンセル」なら ${date} のまま公開します。`) ? today : undefined
        }
        if (date && date > today) {
            return window.confirm(`公開日が未来(${date})です。予約公開ではなく、すぐにサイトに公開されます。よろしいですか?`) ? undefined : null
        }
        return undefined
    }

    const handleSaveDraft = () => save('draft')

    // 運営からの連絡は、メールでも送るかを選ぶ画面を開く。試しに送るメールは保存した記事から作るので、先に下書き保存しておく
    const openPublishPanel = async () => {
        if ((savedStatus === null || isDirty) && !(await save('draft'))) return
        setNotice(null)
        setPublishing(true)
        window.scrollTo({ top: 0 })
    }

    const publishFromPanel = async (): Promise<boolean> => {
        const date = confirmPublishDate()
        return date === null ? false : save('publish', date)
    }

    const closePublishPanel = (mailResult: string | null) => {
        flushSync(() => {
            setPublishing(false)
            if (mailResult) setNotice(`${JST_TIME.format(new Date())} 公開しました。${mailResult}`)
        })
        // 送った人数は編集欄のいちばん下に出る。パソコンの幅では画面の外になるので、そこまで動かす
        actionsRef.current?.scrollIntoView({ block: 'center' })
    }

    const handlePublish = () => {
        if (isMailableNews(form.category)) { void openPublishPanel(); return }
        if (!window.confirm('この記事をサイトに公開します。お知らせ一覧ページにすぐ載ります。よろしいですか?')) return
        const date = confirmPublishDate()
        if (date === null) return
        save('publish', date)
    }

    const handleApplyChanges = () => {
        if (!window.confirm('サイトの記事を、この内容に更新します。よろしいですか?')) return
        save('apply')
    }

    const handleUnpublish = () => {
        if (!window.confirm('この記事を非公開にします。記事は下書きとして残ります。よろしいですか?')) return
        save('unpublish')
    }

    // 削除(一覧の「削除」と編集欄の「この記事を削除…」の両方から使う)
    const deletePost = async (post: NewsPostListItem) => {
        if (busy) return
        const message = post.status === 'PUBLISHED'
            ? `「${post.title}」を削除します。元に戻せません。\nサイトに出さないだけなら、削除せずに「非公開にする」を使ってください。\n削除してよろしいですか?`
            : `「${post.title}」を削除します。元に戻せません。よろしいですか?`
        if (!window.confirm(message)) return
        setDeleting(true)
        setFormError(null)
        try {
            const headers = await authHeader()
            if (!headers) return
            const res = await fetch(`/api/admin/news/${post.id}`, { method: 'DELETE', headers })
            const result = await res.json()
            if (!res.ok) throw new Error(result.error || '削除に失敗しました')
            // 開いていた記事を消したときだけ編集欄を閉じる(別の記事を編集中なら、その内容はそのまま)
            if (post.id === selectedId) resetEditor('none')
            setToast(`「${post.title}」を削除しました`)
            await loadPosts()
        } catch (err) {
            const message = err instanceof Error ? err.message : '削除に失敗しました'
            if (post.id === selectedId) setFormError(message)
            else setError(message)
        } finally {
            setDeleting(false)
        }
    }

    const isSupporterJoined = form.category === 'SUPPORTER_JOINED'
    const isUrlSource = URL_SOURCE_CATEGORIES.includes(form.category)
    // AI の下書きが残す「[要確認]」と、伏せた印(公開はサーバーでも止める)
    const hasPlaceholder = hasUnresolvedPlaceholder(form.title, form.body)
    const query = listQuery.trim().toLowerCase()
    const visiblePosts = posts.filter((p) =>
        (listFilter === 'ALL' || p.status === listFilter)
        && (listCategory === 'ALL' || p.category === listCategory)
        && (!query || p.title.toLowerCase().includes(query)))
    // 下書きを先頭にまとめ、公開中は公開日の年ごとに区切る(一覧 API は公開日の新しい順)
    const listGroups: { label: string; items: NewsPostListItem[] }[] = []
    for (const p of visiblePosts) {
        const label = p.status === 'DRAFT' ? '下書き' : `${toDateInput(p.published_at).slice(0, 4) || '日付なし'}年`
        const group = listGroups.find((g) => g.label === label)
        if (group) group.items.push(p)
        else listGroups.push({ label, items: [p] })
    }
    listGroups.sort((a, b) => (a.label === '下書き' ? -1 : b.label === '下書き' ? 1 : b.label.localeCompare(a.label)))
    const counts = { ALL: posts.length, PUBLISHED: posts.filter((p) => p.status === 'PUBLISHED').length, DRAFT: posts.filter((p) => p.status === 'DRAFT').length }
    const editing = mode !== 'none'

    return (
        <AdminShell
            title="お知らせ"
            tip="お知らせ一覧ページに載せる記事を作成・公開します。公開中の記事が新しい順に並びます。"
            // 編集中の主ボタンは「公開」「更新」なので、こちらは 2 番目に下げる
            tools={publishing ? undefined : <Button variant={editing ? 'outline' : 'night'} onClick={startNew} disabled={busy || loading}>新しいお知らせを書く</Button>}
            canLeave={() => !isDirty || window.confirm(DISCARD_MESSAGE)}
        >
            <ErrorNote>{error}</ErrorNote>

            {loading ? <Spinner /> : publishing && selectedId ? (
                <NewsPublishPanel
                    key={selectedId}
                    post={{ id: selectedId, title: savedForm.title, body: savedForm.body }}
                    published={savedStatus === 'PUBLISHED'}
                    publish={publishFromPanel}
                    publishError={formError}
                    onBack={() => closePublishPanel(null)}
                    onDone={closePublishPanel}
                />
            ) : (
                // 編集中だけ、パソコンの幅で左に一覧・右に編集欄を並べる
                <div className={cx('grid grid-cols-[minmax(0,1fr)] gap-8', editing && 'desk:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
                    {/* ── 一覧 ── */}
                    <section aria-label="投稿一覧" className="flex min-w-0 flex-col gap-4">
                        <AdminTabs
                            label="状態で絞り込む"
                            options={LIST_FILTERS.map((f) => ({ key: f, text: f === 'ALL' ? 'すべて' : STATUS_LABEL[f], count: counts[f] }))}
                            value={listFilter}
                            onChange={setListFilter}
                        />
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
                            <TextField type="search" label="タイトルで検索" value={listQuery} onChange={(e) => setListQuery(e.target.value)} className="min-w-0" />
                            <SelectField label="種別で絞り込む" hideLabel value={listCategory} onChange={(e) => setListCategory(e.target.value as NewsCategory | 'ALL')}>
                                <option value="ALL">すべての種別</option>
                                {NEWS_CATEGORIES.map((c) => <option key={c} value={c}>{NEWS_CATEGORY_META[c].labelJa}</option>)}
                            </SelectField>
                        </div>
                        {(query || listCategory !== 'ALL') && (
                            <div className="flex flex-wrap items-center gap-x-4 text-mist">
                                <span>{visiblePosts.length}件見つかりました</span>
                                <Button variant="quiet" onClick={() => { setListQuery(''); setListCategory('ALL') }}>絞り込みを解除</Button>
                            </div>
                        )}
                        {visiblePosts.length === 0 ? (
                            <p className="m-0 py-8 text-mist">
                                {posts.length === 0 ? 'まだ投稿がありません。「新しいお知らせを書く」から始めてください。' : 'この条件の投稿はありません。'}
                            </p>
                        ) : (
                            <div className={cx('flex flex-col gap-6', editing && 'desk:max-h-[calc(100dvh-16rem)] desk:overflow-y-auto')}>
                                {listGroups.map((group) => (
                                    <div key={group.label}>
                                        <p className="sticky top-0 z-10 m-0 bg-paper py-2 text-note text-mist">{group.label}({group.items.length})</p>
                                        <Rows label={group.label}>
                                            {group.items.map((post) => {
                                                const isSelected = post.id === selectedId
                                                return (
                                                    // 題の欄が 16rem より狭くなる幅では、操作が題の下に回る
                                                    <li key={post.id} className={cx('flex flex-wrap items-center gap-x-6 gap-y-2 py-4 transition-colors duration-700', isSelected && 'px-4 shadow-[inset_3px_0_0_var(--color-night)]', flashId === post.id ? 'bg-kinari-deep' : isSelected && 'bg-kinari')}>
                                                        <button type="button" onClick={() => selectPost(post)} disabled={busy && !isSelected} className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-1 text-left hover:text-night disabled:opacity-60">
                                                            <span className="line-clamp-2 text-lead font-bold leading-[1.6] wrap-anywhere">{post.title}</span>
                                                            <Facts>
                                                                <Chip color={post.status === 'PUBLISHED' ? 'leaf' : 'steel'}>{STATUS_LABEL[post.status]}</Chip>
                                                                <span>{NEWS_CATEGORY_META[post.category]?.labelJa ?? post.category}</span>
                                                                <span className="tabular-nums">{toDateInput(post.published_at) || '日付なし'}</span>
                                                            </Facts>
                                                        </button>
                                                        <div className="flex items-center gap-6">
                                                            {isSelected
                                                                ? <span className="text-mist">編集中</span>
                                                                : <Button variant="quiet" onClick={() => selectPost(post)} disabled={busy}>{openingId === post.id ? '開いています…' : '編集'}</Button>}
                                                            <Button variant="quiet" onClick={() => deletePost(post)} disabled={busy}>削除</Button>
                                                        </div>
                                                    </li>
                                                )
                                            })}
                                        </Rows>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>

                    {/* ── 編集欄 ── */}
                    {editing && (
                        <section ref={editorRef} aria-label="編集欄" className="flex min-w-0 scroll-mt-4 flex-col gap-6 desk:border-l desk:border-line desk:pl-8">
                            <div className="flex flex-col gap-2">
                                <Heading level={2} sentence className="line-clamp-2 wrap-anywhere">
                                    {selectedId ? `編集中:「${savedForm.title || selected?.title || ''}」` : '新しいお知らせ'}
                                </Heading>
                                {/* 今の状態(サイトに出ているかどうか)を常に見せる */}
                                <Facts>
                                    {savedStatus === 'PUBLISHED' ? (
                                        <><Chip color="leaf">サイトに公開中</Chip><span>お知らせ一覧ページに掲載されています</span></>
                                    ) : savedStatus === 'DRAFT' ? (
                                        <><Chip>下書き</Chip><span>サイトには未公開です</span></>
                                    ) : (
                                        <span>まだ保存していません。サイトにも未公開です</span>
                                    )}
                                </Facts>
                                <div className="flex flex-wrap items-center gap-x-6">
                                    {selected?.status === 'PUBLISHED' && (
                                        <ButtonAnchor variant="quiet" href={`/news/${selected.id}`} target="_blank" rel="noopener noreferrer">
                                            公開ページを見る<LineIcon name="external" size={20} className="shrink-0" />
                                        </ButtonAnchor>
                                    )}
                                    <Button variant="quiet" onClick={closeEditor} disabled={busy}>閉じる</Button>
                                </div>
                            </div>

                            {/* 書く / 見え方 の切り替え */}
                            <Segmented label="編集欄の表示" role="tablist" options={EDITOR_TABS} value={tab} onChange={setTab} className="self-start" />

                            {tab === 'preview' ? (
                                <div className="flex flex-col gap-2">
                                    <Note>公開したときの記事ページの見え方です。</Note>
                                    <ArticlePreview form={form} previews={previews} />
                                </div>
                            ) : (
                                <>
                                    {/* 種別 */}
                                    <div className="flex flex-col gap-2">
                                        <SelectField label="種別" value={form.category} onChange={(e) => update('category', e.target.value as NewsCategory)}>
                                            {NEWS_CATEGORIES.map((c) => <option key={c} value={c}>{NEWS_CATEGORY_META[c].labelJa}</option>)}
                                        </SelectField>
                                        <Note>{NEWS_CATEGORY_META[form.category].hintJa}</Note>
                                    </div>

                                    {/* AI 下書き(新しいお知らせでは開いた状態、編集中は閉じた状態から) */}
                                    <details open={aiOpen} onToggle={(e) => setAiOpen(e.currentTarget.open)} className="rounded-tool bg-kinari p-4">
                                        <summary className="cursor-pointer text-lead font-bold leading-[1.6]">材料からAIで下書きを作る</summary>
                                        <div className="flex flex-col gap-6 pt-4">
                                            <div className="flex items-center gap-2">
                                                <span>材料を入力してボタンを押すと、タイトルと本文の下書きが入ります。</span>
                                                <Tip label="AIの下書きについて">AI が材料から下書きを作ります。材料に足りない所は、下書きに [要確認] と入ります。AI が間違えることもあるので、公開する前に材料と見比べて確認してください。電話番号・メールアドレス・住所・URL などは、AI に送る前に伏せます。伏せたもののうち、記事に載せるものは、自分で書き足してください。個人名は伏せずに AI に送ります。下書きに個人名を使うのは、材料に「掲載可」と書いた場合だけです。</Tip>
                                            </div>
                                            {/* 話題: 外の記事を紹介するときの決まり(設計 §5・決定ログ 2026-10-24) */}
                                            {form.category === 'TOPIC' && (
                                                <div className="flex flex-col gap-2">
                                                    <FieldName>「話題」に載せるときのルール</FieldName>
                                                    <ul className="m-0 flex list-disc flex-col gap-1 pl-6 leading-[1.6]">
                                                        <li>DV・虐待・自殺・未成年・裁判中の、個人の話は載せない(報道された記事でも)</li>
                                                        <li>金額・期限・対象・受付時間は、公開前に元のページと照らし合わせる</li>
                                                        <li>明日もsamasama が関わっていない取り組みを、関わったように書かない(「連携」「推奨」も使わない)</li>
                                                        <li>このサイトを使った人を取り上げた記事は、その人と、記事を出した媒体に連絡してから載せる</li>
                                                    </ul>
                                                </div>
                                            )}
                                            {isUrlSource && (
                                                <div className="flex flex-col gap-4">
                                                    <div className="flex flex-col gap-1">
                                                        <FieldName>
                                                            {form.category === 'INTERVIEW' ? 'インタビュー記事の URL(note・新聞社・団体のブログなど)' : form.category === 'TOPIC' ? '紹介する記事・ページの URL(市のホームページ・新聞社・団体のブログなど)' : '団体のサイトの URL'}
                                                        </FieldName>
                                                        <Note>最大{NEWS_SOURCE_URLS_MAX}つ。ページを読み取って要約します</Note>
                                                    </div>
                                                    {materials.urls.map((url, index) => (
                                                        <div key={index} className="flex items-end gap-4">
                                                            <TextField
                                                                type="url"
                                                                label={`URL ${index + 1}`}
                                                                value={url}
                                                                onChange={(e) => setMaterials((m) => ({ ...m, urls: m.urls.map((u, k) => (k === index ? e.target.value : u)) }))}
                                                                placeholder={form.category === 'INTERVIEW' || form.category === 'TOPIC' ? 'https://(記事のページ)' : 'https://(団体の「私たちについて」「活動内容」などのページ)'}
                                                                className="min-w-0 flex-1"
                                                            />
                                                            {/* 欄が 1 つなら中身を消す、2 つ以上なら欄ごと消す */}
                                                            {(materials.urls.length > 1 || url) && (
                                                                <Button
                                                                    variant="quiet"
                                                                    onClick={() => setMaterials((m) => ({ ...m, urls: m.urls.length > 1 ? m.urls.filter((_, k) => k !== index) : [''] }))}
                                                                    disabled={busy}
                                                                    aria-label={`URL ${index + 1} を削除`}
                                                                    className="shrink-0"
                                                                >
                                                                    削除
                                                                </Button>
                                                            )}
                                                        </div>
                                                    ))}
                                                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                                        <Button variant="outline" onClick={handleGenerateFromUrls} disabled={busy}>
                                                            {genPhase === 'reading' ? 'ページを読み取っています…' : genPhase === 'writing' && materials.urls.some((u) => u.trim()) ? '下書きを作っています…(20秒ほど)' : 'URL から下書きを作る'}
                                                        </Button>
                                                        {materials.urls.length < NEWS_SOURCE_URLS_MAX && (
                                                            <Button variant="quiet" onClick={() => setMaterials((m) => ({ ...m, urls: [...m.urls, ''] }))} disabled={busy}>URL を追加</Button>
                                                        )}
                                                    </div>
                                                    {materials.pageText && (
                                                        <details>
                                                            <summary className="cursor-pointer leading-[1.6]">AI が読んだ内容を確認する({materials.pageText.length}文字。修正してから「材料から下書きを作る」で作り直せます)</summary>
                                                            <div className="pt-4">
                                                                <TextArea
                                                                    label="AI が読んだ内容"
                                                                    value={materials.pageText}
                                                                    onChange={(e) => setMaterials((m) => ({ ...m, pageText: e.target.value }))}
                                                                    maxLength={NEWS_PAGE_TEXT_MAX}
                                                                    rows={8}
                                                                />
                                                            </div>
                                                        </details>
                                                    )}
                                                </div>
                                            )}
                                            <TextArea
                                                label={isUrlSource ? <>材料<LabelHint>追加のメモ。電話で聞いたことなど。URL がないときは、ページの文章を貼り付ける</LabelHint></> : '材料'}
                                                value={materials.notes}
                                                onChange={(e) => setMaterials((m) => ({ ...m, notes: e.target.value }))}
                                                maxLength={NEWS_MATERIAL_MAX}
                                                rows={isSupporterJoined ? 6 : 5}
                                                placeholder={
                                                    form.category === 'MAINTENANCE'
                                                        ? '例: 10月5日(日) 午前2時〜4時 サーバーメンテナンス。ログインと相談の投稿ができない'
                                                        : form.category === 'INTERVIEW'
                                                            ? '例: 誰に何を聞いたか、印象に残った一言(URL を入力したら空欄でもよい)'
                                                            : form.category === 'TOPIC'
                                                                ? '例: 紹介したい理由、読者に伝えたいこと(URL を入力したら空欄でもよい。読み取れないページは、本文を貼り付ける)'
                                                                : isSupporterJoined
                                                                    ? '例:\n【電話で聞いたこと】・担当は○○さん(掲載可) ・活動地域は熊本市\n掲載を断られた話には「非公開」と書いてください。下書きには使いません'
                                                                    : '伝えたいことの箇条書き(何が・いつから・変わらないこと・変わること)'
                                                }
                                            />
                                            <Button variant="outline" onClick={handleGenerate} disabled={busy} className="self-start">
                                                {genPhase === 'writing' && !materials.urls.some((u) => u.trim()) ? '下書きを作っています…(20秒ほど)' : '材料から下書きを作る'}
                                            </Button>
                                            {aiMessage && (aiMessage.kind === 'error'
                                                ? <ErrorNote>{aiMessage.text}</ErrorNote>
                                                : <p role="status" className="m-0 leading-[1.6] text-leaf-ink">{aiMessage.text}</p>)}
                                        </div>
                                    </details>

                                    <TextField label="タイトル" hint={`${form.title.length}/${NEWS_TITLE_MAX}`} type="text" value={form.title} onChange={(e) => update('title', e.target.value)} maxLength={NEWS_TITLE_MAX} />

                                    <div className="flex flex-col gap-2">
                                        <TextArea label={<>本文<LabelHint>{form.body.length}/{NEWS_BODY_MAX}</LabelHint></>} value={form.body} onChange={(e) => update('body', e.target.value)} maxLength={NEWS_BODY_MAX} rows={14} />
                                        <Note>書式は3つだけ: 空行で段落を分ける / 行頭「## 」で小見出し / https:// から始まるURLは自動でリンクになる。見た目は上の「プレビュー」で確認できます</Note>
                                    </div>

                                    {/* サイト内の団体(参加団体のみ) */}
                                    {isSupporterJoined && (
                                        <div className="flex flex-col gap-2">
                                            <SelectField label="サイト内の支援団体" value={linkedSupporterId} onChange={(e) => setLinkedSupporter(e.target.value)}>
                                                <option value="">{supporterOptions === null ? '読み込んでいます…' : '選ばない'}</option>
                                                {(supporterOptions ?? []).map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                                                {linkedSupporterId && supporterOptions && !supporterOptions.some((sp) => sp.id === linkedSupporterId) && (
                                                    <option value={linkedSupporterId}>(公開されていない支援団体)</option>
                                                )}
                                            </SelectField>
                                            <Note>支援団体を選ぶと、本文の最後に、その団体のページの URL が 1 行入ります。この行があると、本文の下に団体の紹介と「この支援団体のページを見る」ボタンが表示されます。行を消すと、どちらも表示されません。団体のサイトを紹介するときは、下の外部リンクに入力してください</Note>
                                        </div>
                                    )}

                                    {/* 外部リンク */}
                                    <div className="flex flex-col gap-2">
                                        <TextField type="url" label="外部リンク" hint="任意。note・新聞社・団体のブログの記事など" value={form.external_url} onChange={(e) => update('external_url', e.target.value)} placeholder="https://(記事のページ)" />
                                        <Note>入力すると、記事ページの本文の下に「続きを読む(外部サイトが開きます)」ボタンが表示されます。トップと一覧からは必ずサイト内の記事ページが開くので、本文に2〜3行の導入文を書いてください</Note>
                                    </div>

                                    {/* 公開日 */}
                                    <div className="flex flex-col gap-2">
                                        <TextField type="date" label="公開日" hint="表示日・並び順" value={form.published_at} onChange={(e) => update('published_at', e.target.value)} className="max-w-[320px]" />
                                        <Note>空欄のままなら、公開した日が入ります。未来の日付にしても予約公開にはなりません</Note>
                                    </div>

                                    {isSupporterJoined && (
                                        <Inset><p className="m-0 leading-[1.6]">支援団体の記事は、下書き保存して本文を支援団体に送り、了承を得てから公開してください</p></Inset>
                                    )}
                                </>
                            )}

                            {hasPlaceholder && (
                                <p className="m-0 flex gap-2 rounded-tool bg-kinari p-4 leading-[1.6]">
                                    <LineIcon name="warn" size={20} className="shrink-0 text-coral" />
                                    <span>「[要確認]」か、連絡先などを伏せた箇所(【電話番号】など)が残っています。正しい内容に書き換えるか、削除してください。残っている間は公開できません(下書きとしては保存できます)。</span>
                                </p>
                            )}

                            {/* 操作欄(状態ごとに押すものを決める。スマホの幅では画面の下に固定)。結果はボタンのすぐ上に出す */}
                            <div ref={actionsRef} className="sticky bottom-0 z-10 -mx-6 flex flex-col gap-2 border-t border-line bg-paper px-6 py-2 max-[22.5rem]:-mx-4 max-[22.5rem]:px-4 desk:static desk:mx-0 desk:gap-4 desk:px-0 desk:py-4">
                                {/* 状態は、パソコンの幅では編集欄の頭に出ているので繰り返さない */}
                                <Facts className={cx(!isDirty && 'desk:hidden')}>
                                    <span className="desk:hidden">
                                        {savedStatus === 'PUBLISHED' ? <Chip color="leaf">サイトに公開中</Chip> : savedStatus === 'DRAFT' ? '下書き(サイトには未公開)' : 'まだ保存していません'}
                                    </span>
                                    {isDirty && <span className="text-ink">保存していない変更があります</span>}
                                </Facts>
                                {/* 結果の行(読み上げにも伝わるよう、要素は常に置いて中身だけ変える) */}
                                <div role="status" aria-live="polite" className="empty:hidden">
                                    {notice && (
                                        <p className="m-0 flex flex-wrap items-center gap-x-4 text-leaf-ink">
                                            <span className="flex gap-2"><LineIcon name="check" size={20} className="shrink-0" />{notice}</span>
                                            {noticeLink && (
                                                <ButtonAnchor variant="quiet" href={noticeLink} target="_blank" rel="noopener noreferrer">
                                                    サイトで見る<LineIcon name="external" size={20} className="shrink-0" />
                                                </ButtonAnchor>
                                            )}
                                        </p>
                                    )}
                                </div>
                                <ErrorNote>{formError}</ErrorNote>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                    {savedStatus === 'PUBLISHED' ? (
                                        <>
                                            <Button onClick={handleApplyChanges} disabled={busy || hasPlaceholder || !isDirty} aria-busy={savingAction === 'apply'}>
                                                {savingAction === 'apply' ? 'サイトを更新しています…' : isDirty ? 'サイトを更新する' : '変更はありません'}
                                            </Button>
                                            <Button variant="outline" onClick={handleUnpublish} disabled={busy} aria-busy={savingAction === 'unpublish'}>
                                                {savingAction === 'unpublish' ? '非公開にしています…' : '非公開にする(記事は残ります)'}
                                            </Button>
                                        </>
                                    ) : (
                                        <>
                                            <Button onClick={handlePublish} disabled={busy || hasPlaceholder} aria-busy={savingAction === 'publish'}>
                                                {savingAction === 'publish' ? '公開しています…' : 'サイトに公開する'}
                                            </Button>
                                            <Button variant="outline" onClick={handleSaveDraft} disabled={busy} aria-busy={savingAction === 'draft'}>
                                                {savingAction === 'draft' ? '下書きを保存しています…' : '下書き保存(公開されません)'}
                                            </Button>
                                        </>
                                    )}
                                    {isDirty && savedStatus !== null && (
                                        <Button variant="quiet" onClick={revertChanges} disabled={busy}>変更を取り消す</Button>
                                    )}
                                </div>
                            </div>
                            {/* 削除は、スマホの幅で固定の操作欄が高くなりすぎないよう、その下に置く */}
                            {selected && (
                                <Button variant="danger" onClick={() => deletePost(selected)} disabled={busy} className="self-start">
                                    {deleting ? '削除しています…' : 'この記事を削除する(元に戻せません)'}
                                </Button>
                            )}
                        </section>
                    )}
                </div>
            )}

            {/* 削除の知らせ(編集欄ごと消えることがあるので、画面の下に 6 秒出す) */}
            <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 flex justify-center sm:inset-x-auto sm:right-6 sm:justify-end">
                {toast && (
                    <div className="pointer-events-auto flex w-full items-center gap-4 rounded-tool bg-ink px-4 py-2 text-white sm:w-96">
                        <span className="min-w-0 flex-1 wrap-anywhere">{toast}</span>
                        <button type="button" onClick={() => setToast(null)} className="min-h-[44px] shrink-0 underline underline-offset-4">閉じる</button>
                    </div>
                )}
            </div>
        </AdminShell>
    )
}
