// 共有したときに出る画像 public/og-image.png を描き直す。実行: npx tsx scripts/og-image.mts
// 見た目は入口の画面(src/app/[locale]/page.tsx の紺の面)にそろえる。題と説明は入口の文言(messages/ja/app.json の entry)から読む。
// 入口の題・説明や対応する言語を変えたら描き直す。
// 字は Google Fonts から、使う文字だけを取り寄せる
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement as h, type CSSProperties, type ReactNode } from 'react'
import { ImageResponse } from 'next/og.js'
import sharp from 'sharp'

const BRAND = '明日もsamasama'
const entry = JSON.parse(readFileSync(new URL('../messages/ja/app.json', import.meta.url), 'utf8')).entry as { title: string; lead: string }
const TITLE = entry.title.split('<br></br>').map((line) => line.replace(/<[^>]+>/g, ''))
const LEAD = entry.lead.split(/(?<=。)/)
const LANGUAGES = '日本語 ・ English ・ Español'

async function font(family: string, weight: 400 | 700, text: string) {
  const css = await fetch(`https://fonts.googleapis.com/css2?family=${family.replaceAll(' ', '+')}:wght@${weight}&text=${encodeURIComponent(text)}`).then((r) => r.text())
  const url = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1]
  if (!url) throw new Error(`字を取り寄せられません: ${family}`)
  return { name: family, weight, style: 'normal' as const, data: await fetch(url).then((r) => r.arrayBuffer()) }
}

const box = (style: CSSProperties, ...children: ReactNode[]) => h('div', { style: { display: 'flex', ...style } }, ...children)
const mark = h('svg', { width: 40, height: 40, viewBox: '0 0 24 24' },
  h('path', { d: 'M12 2.6c-.4 0-.7.2-.9.5C8.7 6.5 5.2 11.2 5.2 14.6c0 4 3 6.9 6.8 6.9s6.8-2.9 6.8-6.9c0-3.4-3.5-8.1-5.9-11.5-.2-.3-.5-.5-.9-.5Z', fill: '#2BBFA4' }),
  h('circle', { cx: 12, cy: 15.4, r: 2.9, fill: '#FFD21F' }))
// ナミア(public/namia.webp)を右に立たせ、おなかの光から輪が広がる(入口の画面の灯と輪の代わり)。
// 光の位置は NamiaGlow と同じ 52%・73%。輪は、題と説明にかからないよう左へ薄く消す
const namiaPng = await sharp(fileURLToPath(new URL('../public/namia.webp', import.meta.url))).png().toBuffer()
const NAMIA = { left: 852, top: 164, width: 312, height: Math.round((312 * 1223) / 910) }
const glow = { x: Math.round(NAMIA.left + NAMIA.width * 0.52), y: Math.round(NAMIA.top + NAMIA.height * 0.73) }
const rings = h('svg', { width: 1200, height: 630, viewBox: '0 0 1200 630', style: { position: 'absolute', top: 0, left: 0 } },
  h('defs', { key: 'defs' }, h('linearGradient', { id: 'fade', gradientUnits: 'userSpaceOnUse', x1: 815, y1: 0, x2: 930, y2: 0 },
    h('stop', { offset: '0', stopColor: '#2A5F98', stopOpacity: 0 }), h('stop', { offset: '1', stopColor: '#2A5F98', stopOpacity: 1 }))),
  ...[170, 236, 312, 400].map((r) => h('circle', { key: r, cx: glow.x, cy: glow.y, r, fill: 'none', stroke: 'url(#fade)', strokeWidth: 2 })))
const namia = h('img', { src: `data:image/png;base64,${namiaPng.toString('base64')}`, width: NAMIA.width, height: NAMIA.height, style: { position: 'absolute', left: NAMIA.left, top: NAMIA.top } })

const image = new ImageResponse(
  box({ width: '100%', height: '100%', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 72px', background: '#062F5E', color: '#FFFFFF', fontFamily: 'Noto Sans JP' },
    rings, namia,
    box({ alignItems: 'center', gap: 16 },
      box({ width: 60, height: 60, borderRadius: 12, background: '#041F40', alignItems: 'center', justifyContent: 'center' }, mark),
      box({ fontFamily: 'Noto Serif JP', fontWeight: 700, fontSize: 38 }, BRAND)),
    box({ flexDirection: 'column', gap: 28 },
      box({ flexDirection: 'column', fontSize: 57, fontWeight: 700, lineHeight: 1.4 }, ...TITLE.map((t) => box({}, t))),
      box({ flexDirection: 'column', fontSize: 25, lineHeight: 1.7, color: '#C9D6E6' }, ...LEAD.map((t) => box({}, t)))),
    box({ fontSize: 26, color: '#C9D6E6' }, LANGUAGES)),
  {
    width: 1200, height: 630,
    fonts: await Promise.all([font('Noto Serif JP', 700, BRAND), font('Noto Sans JP', 700, TITLE.join('')), font('Noto Sans JP', 400, LEAD.join('') + LANGUAGES)]),
  },
)
writeFileSync(new URL('../public/og-image.png', import.meta.url), Buffer.from(await image.arrayBuffer()))
console.log('public/og-image.png を描き直しました')
