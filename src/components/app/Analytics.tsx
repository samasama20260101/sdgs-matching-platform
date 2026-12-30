'use client'

// 入口と紹介の画面でだけ Google アナリティクスを動かす(#187)。送らない画面を開いたら止める
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { startAnalytics, stopAnalytics } from '@/lib/client/analytics'
import { isAnalyticsPath } from '@/lib/domain/analytics'

export function Analytics() {
  const pathname = usePathname()
  useEffect(() => {
    if (isAnalyticsPath(pathname)) startAnalytics()
    else stopAnalytics()
  }, [pathname])
  return null
}
