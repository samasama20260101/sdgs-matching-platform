'use client'

// わたしの社会貢献(盤 30)。中身は src/components/support/record/RecordScreen.tsx
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { RecordScreen } from '@/components/support/record/RecordScreen'

export default function ContributionsPage() {
  return <RequireMe>{() => <AppFrame tone="support" desk><RecordScreen /></AppFrame>}</RequireMe>
}
