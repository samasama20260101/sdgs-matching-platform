// どの画面にも当たらない URL。ここで受けないと、Next.js の英語だけの 404 になる。出す画面は ../not-found.tsx
import { notFound } from 'next/navigation'

// タブの題。ブラウザで描き直すときは、こちらの画面の題が使われる
export { generateMetadata } from '../not-found'

export const dynamic = 'force-dynamic'

export default function MissingPage() {
  notFound()
}
