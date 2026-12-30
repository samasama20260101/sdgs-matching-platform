// 代理の登録の入力(純粋)。地域と言語は、本人が登録するとき(./person.ts)と同じ決まりで受ける
import { z } from 'zod'
import { DESCRIPTION_MAX } from '@/lib/domain/intake'
import { localeSchema, regionShape } from './person'

export const proxyCaseSchema = z.object({
  face: z.string(),
  displayName: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(20)),
  isMinor: z.boolean(),
  // 本人の地域。登録する人の地域ではない(#229)
  ...regionShape,
  words: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(DESCRIPTION_MAX)),
  // 登録する人が書いている言語(画面の言語)
  locale: localeSchema,
  consent: z.literal(true),
})
