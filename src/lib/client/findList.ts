'use client'

// 「探す」の一覧(相談・手伝いの募集)で、1 件を開いて「戻る」と、絞り込み・「もっと見る」で開いた分・見ていた位置が元のままになるようにする。
// 絞り込みと件数は URL(src/lib/domain/findQuery.ts)、見ていた位置はブラウザの履歴の項目に置く
import { useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { findQueryText, parseFindQuery, type FindQuery } from '@/lib/domain/findQuery'
import type { AreaSubject } from '@/lib/domain/supportAreas'

// 履歴の項目を増やさずに、いまの項目の URL だけを替える(絞り込むたびに「戻る」が 1 回増えないように)
export function useFindQuery(subjects: readonly AreaSubject[]) {
  const query = parseFindQuery(useSearchParams(), subjects)
  const change = (patch: Partial<FindQuery>) => {
    // 絞り込みを変えたら、件数は最初の分に戻る
    window.history.replaceState(null, '', `${window.location.pathname}${findQueryText({ ...query, shown: 0, ...patch })}`)
  }
  return { query, change }
}

const SCROLL_KEY = 'findScroll'

// ready: 一覧を読み終えたか。返す関数を、1 件を開くリンクを包む要素の onClickCapture に渡す
export function useScrollBack(ready: boolean) {
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current) return
    done.current = true
    const { [SCROLL_KEY]: y, ...state } = (window.history.state ?? {}) as Record<string, unknown>
    if (typeof y !== 'number') return
    window.scrollTo(0, y)
    window.history.replaceState(state, '')
  }, [ready])
  return useCallback(() => {
    window.history.replaceState({ ...window.history.state, [SCROLL_KEY]: window.scrollY }, '')
  }, [])
}

type Page = { nextOffset: number | null }

// shown 件に届くまで、続きを読む。途中で読めなくなったら、そこまでの分を返す
export async function readUpTo<T extends Page>(read: (offset: number) => Promise<T>, shown: number, join: (before: T, next: T) => T): Promise<T> {
  let all = await read(0)
  while (all.nextOffset !== null && all.nextOffset < shown) {
    const next = await read(all.nextOffset).catch(() => null)
    if (!next || next.nextOffset === all.nextOffset) break
    all = join(all, next)
  }
  return all
}
