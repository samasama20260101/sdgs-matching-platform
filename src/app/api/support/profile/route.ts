// 支え手になる(個人。盤 21)。本名・得意なこと(会社・地域の相談ごとの大項目。src/lib/domain/supportAreas.ts)・地域・遠隔で可・言語。支え手向け利用規約への同意を残す。
// 本名は申し出た相談の相手と、手を挙げた団体にだけ見せる。相談する側では使わない(決めてほしいこと 10)。
// PATCH: 登録したあとで、得意なことと地域だけを選び直す(/support/profile)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { recordSupporterConsent } from '@/lib/server/consents'
import { supporterConsentShape } from '@/lib/validation/person'
import { canSupportNow } from '@/lib/faces'
import { requireFace, underSupporterAgeResponse } from '@/lib/server/supportAuth'
import { isCountryCode } from '@/lib/constants/countries'
import { locales } from '@/i18n/routing'
import { areaSubjectsForFace, sanitizeSkillAreas } from '@/lib/domain/supportAreas'

const regionCode = z.string().regex(/^[A-Z]{2}-[0-9A-Z]{1,3}$/).nullable()
const schema = z.object({
  realName: z.string().transform((v) => v.normalize('NFKC').replace(/\s+/g, ' ').trim()).pipe(z.string().min(1).max(100)),
  // "COMPANY:1" の形。知らない組み合わせと個人の相談の分は捨てる
  skillAreas: z.array(z.string().max(20)).max(64),
  country: z.string().refine(isCountryCode),
  regionCode: regionCode.optional(),
  remoteOk: z.boolean(),
  languages: z.array(z.enum(locales)).min(1),
  intro: z.string().max(500).optional(),
  ...supporterConsentShape,
})

// 選び直せるのは 3 つだけ。本名などが入っていたら断る
const areasSchema = z.object({ skillAreas: z.array(z.string().max(20)).max(64), country: z.string().refine(isCountryCode), regionCode }).strict()
  .refine((p) => p.regionCode === null || p.regionCode.startsWith(`${p.country}-`))

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  const { data, error } = await supabaseAdmin.from('supporter_profiles').select('real_name, skill_areas, region_country, region_code, remote_ok, languages, intro, phone_verified_at, status').eq('user_id', auth.appUser.id).maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  return NextResponse.json({ profile: data })
}

export async function PUT(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const p = parsed.data
  if (!(await canSupportNow(auth.appUser.id))) return underSupporterAgeResponse()
  const { error } = await supabaseAdmin.from('supporter_profiles').upsert({
    user_id: auth.appUser.id,
    real_name: p.realName,
    skill_areas: sanitizeSkillAreas(p.skillAreas, areaSubjectsForFace('INDIVIDUAL')),
    region_country: p.country,
    region_code: p.regionCode ?? null,
    remote_ok: p.remoteOk,
    languages: [...new Set(p.languages)],
    intro: p.intro?.trim() || null,
  }, { onConflict: 'user_id' })
  if (error) {
    console.error('[api/support/profile]', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  try {
    await recordSupporterConsent(auth.appUser.id)
  } catch (e) {
    console.error('[api/support/profile] consent', e)
  }
  return NextResponse.json({ ok: true })
}

export async function PATCH(request: Request) {
  const auth = await requireFace(request, 'individual')
  if ('response' in auth) return auth.response
  if (auth.rf.face.kind !== 'INDIVIDUAL' || !auth.rf.face.profileActive) return NextResponse.json({ error: 'Forbidden', code: 'SUSPENDED' }, { status: 403 })
  const parsed = areasSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const { country, regionCode: region } = parsed.data
  // どちらかが空だと、合う相談が 1 件も出なくなる(matchMail.ts の isMatchable)。都道府県の一覧があるとは限らないので、地域を必ず聞くのは日本だけ
  const skillAreas = sanitizeSkillAreas(parsed.data.skillAreas, areaSubjectsForFace('INDIVIDUAL'))
  if (skillAreas.length === 0) return NextResponse.json({ error: '得意なことを選んでください', code: 'AREAS_REQUIRED' }, { status: 400 })
  if (country === 'JP' && region === null) return NextResponse.json({ error: '都道府県を選んでください', code: 'REGION_REQUIRED' }, { status: 400 })
  const { error } = await supabaseAdmin.from('supporter_profiles').update({ skill_areas: skillAreas, region_country: country, region_code: region }).eq('user_id', auth.userId).eq('status', 'ACTIVE')
  if (error) {
    console.error('[api/support/profile] areas', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
