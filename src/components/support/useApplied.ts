'use client'

// 自分が手伝いの募集(#242)に応募したことがあるか。enabled のときだけ読む。読めないときは、ないものとして扱う(入口を出さない)
import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/client/api'

export function useApplied(enabled: boolean): boolean {
  const [applied, setApplied] = useState(false)
  useEffect(() => {
    if (enabled) apiFetch<{ applications: unknown[] }>('/api/support/recruit-applications').then((d) => setApplied(d.applications.length > 0)).catch(() => setApplied(false))
  }, [enabled])
  return enabled && applied
}
