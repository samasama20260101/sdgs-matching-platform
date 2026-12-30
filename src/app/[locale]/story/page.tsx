// ストーリー(公開・日本語だけ)。運営チームの語りは残し、仕組みの言葉を v2 にそろえ、組み合わせの合わない言葉だけを直す(2026-12-29)
// (SOSユーザー → 相談する人、サポーター → 支え手。AI は支え手を選ばず、申し出は支え手から届く)
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { DocProse, DocShell } from '@/components/app/DocShell'
import { Mark } from '@/components/app/Mark'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Heading, Lead, NightBand, Rows, SectionLabel } from '@/components/app/ui'

export const metadata: Metadata = { title: 'ストーリー | 明日もsamasama' }

const WHY = [
  '生活が苦しくなった時、家族関係に悩んだ時、孤立してしまった時——多くの人は誰にも言えずに抱え込みます。「迷惑をかけたくない」「自分だけが弱いのでは」という思いが、声を上げることをためらわせる。',
  '一方で、支援したいNPO・企業・行政は世界中に何千も存在します。専門的な知識と温かい手を持つ人たちが、助けを必要としている人に出会えないまま時間が過ぎていく。',
  'このミスマッチは、テクノロジーで解決できると確信しました。AIを架け橋として、「明日もsamasama」の開発が始まりました。',
]

const MARK_MEANINGS = [
  { title: '形に込めた意味', body: '涙のかたちは、追い詰められた誰かの痛みを表します。その痛みから目を背けないために、まず涙と向き合うことから始めました。' },
  { title: 'グラデーションの意味', body: 'ティールから深いブルーへ。これは「海」の色。どんな川も最後は海につながるように、困難の中にいる人も必ずどこかへつながっていける。' },
  { title: '内側の光の意味', body: '涙型の底に、うっすらと白い光があります。どんなに暗い状況でも内側に灯は残っている。支援とは、その灯を一緒に育てること。' },
  { title: '涙が変わる瞬間', body: '悲しみの涙が感謝の涙に変わる瞬間——それがこのプラットフォームの存在意義です。同じ一滴に、ふたつの意味を込めました。' },
]

const VALUES = [
  { n: '01', title: '尊厳を守る', body: '相談者の連絡先が支え手に伝わることはありません。どの支え手と話すかは、自分のペースで選べます。' },
  { n: '02', title: '対等な関係', body: '「samasama」という名前には、支援する側・される側という上下関係をなくしたいという思いが込められています。' },
  { n: '03', title: 'AIは架け橋', body: 'AIは出会いを促す架け橋です。最後に動くのは人間の温かさと意思。テクノロジーはその補助です。' },
  { n: '04', title: '声なき声を聞く', body: '少ない言葉でも、AIが状況を理解しようとします。世界中どこからでも相談しやすいように、間口を広げています。' },
  { n: '05', title: '持続できる仕組み', body: '一度きりで終わらず、関係が続く仕組みです。支え手の意欲も守り、長く続く支援を目指します。' },
  { n: '06', title: 'SDGsへの誠実さ', body: 'SDGsは私たちの羅針盤。相談者にその知識は求めません。困りごとをAIが分類し、合う支え手へつなぐための、内側の地図として使います。' },
]

const GLOBAL = [
  { num: '7億人', label: '極度の貧困人口', src: 'World Bank, 2024' },
  { num: '10億人以上', label: '障害のある人々', src: 'WHO, 2023' },
  { num: '1億2,200万人', label: '強制移動・難民', src: 'UNHCR, 2024' },
  { num: '3億2,700万人', label: '最低賃金以下で就労', src: 'ILO, 2020' },
]

// 話のまとまり。前のまとまりとは線で区切る
function Part({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-6 border-t border-line pt-8 first:border-t-0 first:pt-0">
      <Heading level={2}>{title}</Heading>
      {children}
    </section>
  )
}

// 題と短い文の組を、線で区切って並べる。n: 左に細く出す番号
function Points({ items }: { items: { n?: string; title: string; body: string }[] }) {
  return (
    <Rows className="border-b-0">
      {items.map((item) => (
        <li key={item.title} className="flex items-baseline gap-4 py-4">
          {item.n && <span className="w-8 shrink-0 text-head font-light tabular-nums text-night">{item.n}</span>}
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-lead font-bold leading-[1.6]">{item.title}</span>
            <p className="m-0 text-lead leading-[1.8]">{item.body}</p>
          </div>
        </li>
      ))}
    </Rows>
  )
}

export default function StoryPage() {
  return (
    <DocShell jaOnly>
      <NightBand>
        <Heading>ひとりで抱えないで。<br />誰かが、きっといる。</Heading>
        <p className="m-0 text-body leading-[1.9] text-on-night [word-break:auto-phrase]">
          社会の隅で、声を上げられずにいる人たちがいる。<br />
          私たちはその声を、必要な人へ届けたかった。
        </p>
      </NightBand>

      <div className="flex flex-col gap-8 pt-2">
        <Part title={<>「助けて」が言えない社会に、<br />私たちは気づいた。</>}>
          <DocProse>
            {WHY.map((p) => <p key={p}>{p}</p>)}
          </DocProse>
          <p className="m-0 text-head leading-[1.8] text-night">
            支援を受けることは、恥でも弱さでもない。人は誰かに支えられながら生きている——それが当たり前の社会をつくりたい。
          </p>
          <div className="flex flex-col gap-2">
            <SectionLabel>SDGsは、私たちの羅針盤。</SectionLabel>
            <DocProse>
              <p>相談者はSDGsを知らなくてもかまいません。ただ「困っている」と伝えるだけで大丈夫です。私たちがその内容をSDGsの視点で分類し、合う支え手へつなぎます。SDGsは強要するものではなく、支援の精度を上げるための<strong>内側の地図</strong>です。</p>
            </DocProse>
          </div>
        </Part>

        <Part title={<>涙は、悲しみだけのものじゃない。<br />その一滴に込めた意味。</>}>
          <Mark size={96} />
          <Points items={MARK_MEANINGS} />
        </Part>

        <Part title={<>テクノロジーは人をつなぐための<br />道具にすぎない。</>}>
          <Points items={VALUES} />
        </Part>

        <section className="flex flex-col gap-6 border-t border-line pt-8">
          {/* この段落は運営チームの詩。文言の見直しや表記の統一では直さない */}
          <p className="m-0 text-lead leading-[1.9] [word-break:auto-phrase]">
            ひとりで抱えきれない問題に向き合うとき、<br />
            答えがわからないままでは、<br />
            <strong>明日が来ることが困難だと思う人</strong>が<br />
            きっといるとしたら。<br /><br />
            情報がその答えならば、<br />
            <strong>知りたいときに手が届く場所</strong>になければならない。<br /><br />
            答えがあるならば、<br />
            <strong>必要とする人のもとに伝わら</strong>なければならない。<br /><br />
            今日も、明日も、変わらずその先も。<br /><br />
            それでは、また明日も、<strong>samasama</strong>。
          </p>
          <span className="flex items-center gap-2 text-note text-mist"><Mark size={32} />明日もsamasama 開発チーム — 2026</span>
        </section>

        <Part title={<>SDGsが示す課題は、<br />今ここにある現実だ。</>}>
          <p className="m-0 text-lead leading-[1.9]">だから私たちは、SDGsを支援の指標にする。</p>
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-6">
            {GLOBAL.map((s) => (
              <div key={s.label} className="flex flex-col gap-1">
                <dd className="m-0 text-title font-light leading-[1.4] tabular-nums text-night">{s.num}</dd>
                <dt className="text-body">{s.label}</dt>
                <span className="text-note text-mist">{s.src}</span>
              </div>
            ))}
          </dl>
        </Part>

        <Part title="一歩、踏み出してみませんか。">
          <Lead>相談は無料です。本名を出さずに、呼び名で相談できます。書いた相談を見た支え手から申し出が届き、話す相手はあなたが選びます。</Lead>
          <div className="flex flex-col gap-4">
            <ButtonLink href="/consult/new">無料で相談する</ButtonLink>
            <ButtonLink href="/supporters" variant="outline">支援団体を見る</ButtonLink>
          </div>
        </Part>
      </div>
    </DocShell>
  )
}
