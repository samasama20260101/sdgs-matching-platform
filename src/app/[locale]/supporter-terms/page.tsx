import { LegalDocumentPage } from '@/components/app/LegalDocumentPage'
import { SUPPORTER_TERMS_DOCUMENT } from '@/content/legal/supporterTerms'

export const metadata = { title: '支え手向け利用規約 | 明日もsamasama' }

export default function SupporterTermsPage() {
  return <LegalDocumentPage doc={SUPPORTER_TERMS_DOCUMENT} self="/supporter-terms" />
}
