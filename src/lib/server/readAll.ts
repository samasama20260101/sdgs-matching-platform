import 'server-only'

// PostgREST の上限(1 回 1,000 行・URL の長さ)に当たらないように、分けて全部読む
import { mapInBatches } from '@/lib/concurrency'

const PAGE = 1000

export async function allRows<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const all: T[] = []
  for (;;) {
    const { data, error } = await read(all.length, all.length + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as T[]
    all.push(...rows)
    if (rows.length < PAGE) return all
  }
}

// id が多いと URL が長くなりすぎるので、100 件ずつに分けて読む
export async function byIds<T>(ids: readonly (string | null)[], read: (ids: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))]
  const chunks = Array.from({ length: Math.ceil(unique.length / 100) }, (_, i) => unique.slice(i * 100, (i + 1) * 100))
  return (await mapInBatches(chunks, 3, async (chunk) => {
    const { data, error } = await read(chunk)
    if (error) throw error
    return (data ?? []) as T[]
  })).flat()
}
