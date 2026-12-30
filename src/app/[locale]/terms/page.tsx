import { LegalDocumentPage } from '@/components/app/LegalDocumentPage'
import { TERMS_DOCUMENT } from '@/content/legal/terms'

export const metadata = { title: '利用規約 | 明日もsamasama' }

export default function TermsPage() {
  return <LegalDocumentPage doc={TERMS_DOCUMENT} self="/terms" />
}
