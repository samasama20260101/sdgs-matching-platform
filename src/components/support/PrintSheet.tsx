'use client'

// A4 の紙 1 つ(証明書・コーディネーターのレポート)。画面では縮めて見本にし、印刷ではこの紙だけを出す(globals.css の data-print-only と .print-sheet)。
// note: 紙の右上に出す日付
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Mark } from '@/components/app/Mark'

const SHEET_WIDTH = 794

export function PrintSheet({ note, children }: { note: ReactNode; children: ReactNode }) {
  const t = useTranslations('app.shell')
  const frame = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  // 見本の縮め方と、縮めたあとの高さ
  const [size, setSize] = useState({ scale: 0, height: 0 })
  useLayoutEffect(() => {
    if (!frame.current || !sheet.current) return
    const outer = frame.current
    const inner = sheet.current
    const fit = () => {
      const scale = Math.min(1, outer.clientWidth / SHEET_WIDTH)
      setSize({ scale, height: inner.offsetHeight * scale })
    }
    const observer = new ResizeObserver(fit)
    observer.observe(outer)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={frame} className="overflow-hidden border border-line-strong" style={{ height: size.height || undefined }}>
      {/* 紙の大きさと余白。この画面を開いているあいだだけ効かせる */}
      <style>{'@page { size: A4; margin: 0; }'}</style>
      <div ref={sheet} data-print-only className="print-sheet" style={{ transform: `scale(${size.scale})` }}>
        <div className="print-sheet-head">
          <span className="print-sheet-brand"><Mark />{t('brand')}</span>
          <span>{note}</span>
        </div>
        {children}
      </div>
    </div>
  )
}

// 印刷の画面の下に出す、PDF の作り方
export function PrintHelp() {
  const t = useTranslations('support.certificate')
  return (
    <>
      <div>
        <span>{t('pdfHow')}</span>
        <ul className="m-0 list-disc pl-5"><li>{t('pdfDesktop')}</li><li>{t('pdfIphone')}</li></ul>
      </div>
      <p className="m-0">{t('printBlocked')}</p>
    </>
  )
}
