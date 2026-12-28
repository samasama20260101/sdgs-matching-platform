'use client'

// 個人の支え手の顔写真(#178 の 2、2026-12-29 代表了承)。/support/profile の中に置く。任意で 1 枚載せる・変更する・削除する。
// 選んだ写真は、相談者の画面での見え方を見てから載せる。形をそろえるのは画面(squareJpeg.ts)とサーバー、見せる相手を決めるのは individualIdentity.ts
import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { PHOTO_ACCEPT, TooSmall, toSquareJpeg } from '@/lib/client/squareJpeg'
import { usePrivateImages } from '@/lib/client/usePrivateImages'
import { Button, ErrorNote, Frame, Lead } from '@/components/app/ui'
import { FacePhoto } from '@/components/supporters/FacePhoto'

const PATH = '/api/support/profile/photo'

// 写真が入る場所。まだ選んでいないときに出す
function Slot({ label }: { label: string }) {
  return (
    <span role="img" aria-label={label} className="flex h-28 w-28 shrink-0 items-center justify-center rounded-tool border-2 border-dashed border-field bg-kinari">
      <svg viewBox="0 0 64 64" aria-hidden className="h-16 w-16 fill-line-strong"><circle cx="32" cy="25" r="11" /><path d="M10 58c1-14 10-20 22-20s21 6 22 20Z" /></svg>
    </span>
  )
}

// canPost: 支え手の登録が止まっておらず、18歳以上。載せてある写真を消すことは、いつでもできる
export function FacePhotoEditor({ name, canPost, recruitmentsOpen }: { name: string; canPost: boolean; recruitmentsOpen: boolean }) {
  const t = useTranslations('support.photo')
  const tOffers = useTranslations('consult.offers')
  const input = useRef<HTMLInputElement>(null)
  // 載せた・消したあとに読み直すための番号
  const [version, setVersion] = useState(0)
  const path = `${PATH}?v=${version}`
  const saved = usePrivateImages([path]).get(path)
  const [picked, setPicked] = useState<{ blob: Blob; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked.url) }, [picked])

  const pick = async (file: File) => {
    setNotice(null)
    setError(null)
    try {
      const blob = await toSquareJpeg(file)
      setPicked({ blob, url: URL.createObjectURL(blob) })
    } catch (e) {
      setError(t(e instanceof TooSmall ? 'tooSmall' : 'unreadable'))
    } finally {
      if (input.current) input.current.value = ''
    }
  }
  // blob があれば載せる。なければ、載せてある写真を消す
  const save = async (blob: Blob | null) => {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const form = new FormData()
      if (blob) form.append('file', blob, 'photo.jpg')
      await apiFetch(PATH, blob ? { method: 'POST', body: form } : { method: 'DELETE' })
      setPicked(null)
      setVersion((v) => v + 1)
      setNotice(t(blob ? 'saved' : 'removed'))
    } catch (e) {
      setError(t(e instanceof ApiError && e.code === 'INVALID_IMAGE' ? 'unreadable' : blob ? 'failed' : 'removeFailed'))
    } finally {
      setBusy(false)
    }
  }
  const shown = picked?.url ?? saved
  const choose = () => input.current?.click()

  return (
    <>
      <Frame title={t('preview')}>
        {/* 申し出の画面(cases/[id] の OfferCard)で、写真のある個人の支え手を出す形と同じ */}
        <div className="flex items-center gap-3">
          {shown ? <FacePhoto src={shown} size="lg" /> : <Slot label={t('slot')} />}
          <span className="flex min-w-0 flex-col">
            <span className="wrap-anywhere text-head font-bold leading-[1.5]">{tOffers('individualShort', { name })}</span>
            <span className="text-body text-mist">{tOffers('individualKind')}</span>
          </span>
        </div>
        <span aria-hidden className="flex flex-col gap-2"><span className="h-2 rounded-[2px] bg-line" /><span className="h-2 w-3/4 rounded-[2px] bg-line" /><span className="mt-2 h-8 rounded-[2px] bg-line-strong" /></span>
      </Frame>
      <Lead>{recruitmentsOpen ? t('whoSeesRecruit') : t('whoSees')}</Lead>
      <input ref={input} type="file" accept={PHOTO_ACCEPT} className="sr-only" tabIndex={-1} aria-label={t('choose')} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f) }} />
      <div className="flex flex-col gap-2">
        {notice && <span role="status" className="text-body text-leaf-ink">{notice}</span>}
        <ErrorNote>{error}</ErrorNote>
        {picked ? (
          <>
            <Button disabled={busy} onClick={() => void save(picked.blob)}>{t('post')}</Button>
            <Button variant="quiet" disabled={busy} className="self-center" onClick={choose}>{t('again')}</Button>
          </>
        ) : (
          <>
            {canPost && <Button variant={saved ? 'outline' : 'night'} disabled={busy} onClick={choose}>{saved ? t('change') : t('choose')}</Button>}
            {saved && <Button variant="quiet" disabled={busy} className="self-center" onClick={() => void save(null)}>{t('remove')}</Button>}
          </>
        )}
      </div>
    </>
  )
}
