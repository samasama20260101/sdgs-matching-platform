// やりとりの訳(本人が「訳を見る」を押したときだけ。押した人と、文を書いた人の両方が訳に同意しているものだけ。利用規約 第5条5項)。原文は残し、訳を message_translations に足す。
// 外の AI に送る前に maskPii で伏せ、fenceConsultation で囲む(11/5 定例。プライバシーポリシーに書く)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCaseAccess } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { generateJson, isAiConfigured } from '@/lib/ai/client'
import { TRANSLATE_SCHEMA, buildTranslatePrompt, parseTranslations } from '@/lib/ai/prompts/translate'
import { fenceConsultation } from '@/lib/aiSafety'
import { maskPii } from '@/lib/pii'
import { locales } from '@/i18n/routing'
import { mapInBatches } from '@/lib/concurrency'

const MAX_PER_REQUEST = 20
const CONCURRENCY = 4
// 1 通の訳の出力の上限(考える分を含む)。やりとりは 1 通 2,000 字まで(MESSAGE_MAX)
const TRANSLATE_MAX_TOKENS = 8192
const schema = z.object({ lang: z.enum(locales) })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const lang = parsed.data.lang
  if (!isAiConfigured()) return NextResponse.json({ error: '訳はいま使えません', code: 'NOT_CONFIGURED' }, { status: 503 })

  const access = await resolveCaseAccess(auth, id).catch(() => null)
  if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { data: me, error: meError } = await supabaseAdmin.from('users').select('translate_consent_at').eq('id', auth.appUser.id).single()
  if (meError) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (me.translate_consent_at === null) return NextResponse.json({ error: '訳を見るには同意が必要です', code: 'CONSENT_REQUIRED' }, { status: 403 })

  const { data: rows, error } = await supabaseAdmin
    .from('messages')
    .select('id, content, original_language, sender:users!messages_sender_user_id_fkey!inner(translate_consent_at)')
    .eq('case_id', id)
    .eq('message_type', 'USER')
    // 書いた人が同意していない文・止めた人の文は送らない
    .not('sender.translate_consent_at', 'is', null)
    // v1 のメッセージは言語の印がないので、それも訳す対象にする
    .or(`original_language.is.null,original_language.neq.${lang}`)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  const ids = (rows ?? []).map((r) => r.id as string)
  if (ids.length === 0) return NextResponse.json({ translated: 0 })
  const { data: done } = await supabaseAdmin.from('message_translations').select('message_id').eq('language', lang).in('message_id', ids)
  const doneIds = new Set((done ?? []).map((d) => d.message_id as string))
  const todo = (rows ?? []).filter((r) => !doneIds.has(r.id as string)).slice(0, MAX_PER_REQUEST)
  if (todo.length === 0) return NextResponse.json({ translated: 0 })

  // 1 つの文ごとに頼む(ほかの人の文の訳に指示が混ざらないように)。同時に頼むのは数件ずつ
  const rowsOut: { message_id: string; language: string; content: string; provider: string; model: string }[] = []
  let failed: string | null = null
  const results = await mapInBatches(todo, CONCURRENCY, async (row) => {
    const messageId = row.id as string
    const prompt = buildTranslatePrompt(lang, [{ id: messageId, fenced: fenceConsultation(maskPii(row.content as string)) }])
    const result = await generateJson('translate', prompt, { schema: TRANSLATE_SCHEMA, maxTokens: TRANSLATE_MAX_TOKENS })
    if (!result.ok) return { messageId, error: result.code as string }
    const text = parseTranslations(result.json, new Set([messageId])).get(messageId)
    return text ? { messageId, text, provider: result.provider, model: result.model } : { messageId, error: 'INVALID_JSON' }
  })
  for (const r of results) {
    if ('text' in r && r.text) rowsOut.push({ message_id: r.messageId, language: lang, content: r.text, provider: r.provider, model: r.model })
    else if ('error' in r) failed = r.error ?? 'REQUEST_FAILED'
  }
  if (rowsOut.length > 0) {
    await supabaseAdmin.from('message_translations').upsert(rowsOut, { onConflict: 'message_id,language', ignoreDuplicates: true })
  }
  if (rowsOut.length === 0 && failed) return NextResponse.json({ error: '訳せませんでした', code: failed }, { status: 502 })
  return NextResponse.json({ translated: rowsOut.length })
}
