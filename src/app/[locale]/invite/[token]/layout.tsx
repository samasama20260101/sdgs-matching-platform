// 招待リンクは受け取った団体だけのもの。検索に載せず、リンク先に URL を渡さない(#212)
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default function InviteLayout({ children }: { children: ReactNode }) {
  return children
}
