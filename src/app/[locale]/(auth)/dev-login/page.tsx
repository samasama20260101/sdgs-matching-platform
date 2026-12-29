// Staging の入口。src/proxy.ts が、DEV_PASSWORD のある環境だけここへ回す。ない環境(本番)では、直接開いても 404
import { notFound } from 'next/navigation'
import { DevLoginForm } from './DevLoginForm'

// DEV_PASSWORD は動いている Worker の Secret なので、ビルドのときに作り置きしない
export const dynamic = 'force-dynamic'

export default function DevLoginPage() {
  if (!process.env.DEV_PASSWORD) notFound()
  return <DevLoginForm />
}
