'use client'

// 運営｜指標の台帳(読むだけ)。直すのは代表の指標一覧(Excel)で、取り込みは scripts/ledger/import-org-intake.ts。
// 機微の印は運営に確かめてもらう前の案(src/lib/domain/sensitivity.ts)
import { useState } from 'react'
import { INTAKE_INDICATORS } from '@/lib/constants/intakeIndicators'
import { COMMUNITY_INTAKE_INDICATORS, COMPANY_INTAKE_INDICATORS } from '@/lib/constants/orgIntakeIndicators.generated'
import { EXTRA_SENSITIVE_INDICATORS } from '@/lib/domain/sensitivity'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminTabs } from '@/components/admin/parts'
import { Chip, Rows } from '@/components/app/ui'

const SETS = { PERSON: INTAKE_INDICATORS, COMPANY: COMPANY_INTAKE_INDICATORS, COMMUNITY: COMMUNITY_INTAKE_INDICATORS } as const
type Subject = keyof typeof SETS
const TABS: readonly { key: Subject; text: string; count: number }[] = [
  { key: 'PERSON', text: '個人', count: INTAKE_INDICATORS.length },
  { key: 'COMPANY', text: '会社', count: COMPANY_INTAKE_INDICATORS.length },
  { key: 'COMMUNITY', text: '地域', count: COMMUNITY_INTAKE_INDICATORS.length },
]

export default function LedgerPage() {
  const [tab, setTab] = useState<Subject>('PERSON')
  return (
    <AdminShell title="指標の台帳" tip="相談フォームの選択肢と、緊急・機微の印です。読むだけの画面です。機微の印は、まだ確定していない案です。直したい所があれば、開発の担当に伝えてください。">
      <AdminTabs label="相談の種類" options={TABS} value={tab} onChange={setTab} />
      <Rows className="border-t-0">
        {SETS[tab].map((o) => {
          const urgent = 'urgent' in o && o.urgent
          const sensitive = urgent || EXTRA_SENSITIVE_INDICATORS.includes(o.id)
          return (
            <li key={o.id} className="flex items-baseline gap-4 py-2 text-body">
              <span className="w-14 shrink-0 text-note text-mist">{o.id}</span>
              <span className="min-w-0 flex-1">{o.text}</span>
              <span className="flex w-[88px] shrink-0 justify-end gap-3">{urgent && <Chip color="coral">緊急</Chip>}{sensitive && <Chip>機微</Chip>}</span>
            </li>
          )
        })}
      </Rows>
    </AdminShell>
  )
}
