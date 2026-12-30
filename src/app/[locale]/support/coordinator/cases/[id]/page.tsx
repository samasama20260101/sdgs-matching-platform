'use client'

// コーディネーターが相談を 1 件だけ開く画面(#212)。スマホで一覧から押したときと、メール・声をかけた相談のその後から開く
import { use } from 'react'
import { CaseDetail } from '@/components/coordinator/CaseDetail'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'

export default function CoordinatorCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <CoordinatorPage back="cases" full>{(face) => <CaseDetail id={id} face={face} />}</CoordinatorPage>
}
