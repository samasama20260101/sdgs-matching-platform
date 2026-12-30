import { LegalDocumentPage } from '@/components/app/LegalDocumentPage'
import { PRIVACY_DOCUMENT } from '@/content/legal/privacy'

export const metadata = { title: 'プライバシーポリシー | 明日もsamasama' }

export default function PrivacyPage() {
  return <LegalDocumentPage doc={PRIVACY_DOCUMENT} self="/privacy" />
}
