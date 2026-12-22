import 'server-only'

// 担当の入力を確かめる(申し込み・団体全体・チームで同じもの、#212)
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { normalizeAssignment, type AssignmentError, type AssignmentInput, type CoordinatorOrgType } from '@/lib/domain/coordinator'
import { SERVICE_AREAS_MAX, type ServiceAreaInputError } from '@/lib/domain/serviceAreas'
import { AREA_SUBJECTS, sanitizeSkillAreas } from '@/lib/domain/supportAreas'
import { checkServiceAreas } from './serviceAreas'

export const assignmentSchema = z.object({
  nationwide: z.boolean(),
  regionCodes: z.array(z.string().max(16)).max(SERVICE_AREAS_MAX * 2),
  municipalityCode: z.string().regex(/^\d{6}$/).nullable(),
  issueAreas: z.array(z.string().max(20)).max(64),
})

export type CheckedAssignment = { ok: true; value: AssignmentInput; prefectureCode: string | null } | { ok: false; code: AssignmentError | ServiceAreaInputError | 'UNKNOWN_MUNICIPALITY' }

// コーディネーターは日本の市区町村と中間支援団体だけなので、地域は日本の都道府県
export async function checkAssignment(orgType: CoordinatorOrgType, raw: z.infer<typeof assignmentSchema>): Promise<CheckedAssignment> {
  const normalized = normalizeAssignment(orgType, { ...raw, issueAreas: sanitizeSkillAreas(raw.issueAreas, AREA_SUBJECTS) })
  if (!normalized.ok) return { ok: false, code: normalized.reason }
  const value = normalized.value
  if (value.municipalityCode) {
    const { data, error } = await supabaseAdmin.from('municipalities').select('prefecture_code, kind').eq('code', value.municipalityCode).maybeSingle()
    if (error) throw error
    // 政令市の区は自治体でないので選ばせない(市を選ぶと区の相談も入る)
    if (!data || data.kind === 'WARD') return { ok: false, code: 'UNKNOWN_MUNICIPALITY' }
    return { ok: true, value, prefectureCode: data.prefecture_code as string }
  }
  if (value.regionCodes.length === 0) return { ok: true, value, prefectureCode: null }
  const areas = await checkServiceAreas('JP', { nationwide: false, regionCodes: value.regionCodes })
  if (!areas.ok) return { ok: false, code: areas.reason }
  return { ok: true, value: { ...value, regionCodes: areas.value.regionCodes }, prefectureCode: areas.value.regionCodes[0] ?? null }
}

export const contactSchema = z.object({
  department: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(100)),
  name: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(100)),
  email: z.string().transform((v) => v.trim()).pipe(z.string().email().max(254)),
})
