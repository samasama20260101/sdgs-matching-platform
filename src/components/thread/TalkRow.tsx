'use client'

// やりとりの一覧の1行(相談する側・支える側で同じ形。画面の見直し 所見 2)。Rows の中に並べる。
// 題・相手・最後の一文・時刻を出し、こちらが返す番なら印を付ける
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { Chip, Facts } from '@/components/app/ui'
import { talkTurn, type LastMessage, type TalkSide } from '@/lib/domain/talk'

export function shortTime(iso: string, locale: string): string {
  const d = new Date(iso)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  return new Intl.DateTimeFormat(locale, sameDay ? { hour: '2-digit', minute: '2-digit' } : { month: 'numeric', day: 'numeric' }).format(d)
}

// mark: こちらが返す番の印を行に付ける。枠で分けて出す画面では付けない
export function TalkRow({ href, title, sub, last, viewer, resolved, mark = true }: { href: string; title: string; sub?: string | null; last: LastMessage | null | undefined; viewer: TalkSide; resolved?: boolean; mark?: boolean }) {
  const t = useTranslations('app.talkRow')
  const locale = useLocale()
  const mine = talkTurn(last, viewer) === 'mine' && !resolved
  const who = last ? (last.side === viewer ? t('you') : last.senderName ?? (last.side === 'CONSULTEE' ? t('consultee') : t('supporter'))) : null
  return (
    <li>
      <Link href={href} className="flex flex-col gap-1 py-4 text-ink no-underline hover:bg-kinari">
        <span className="flex items-baseline justify-between gap-4">
          <span className="text-body font-bold leading-[1.6] text-pretty">{title}</span>
          {last && <span className="shrink-0 text-note tabular-nums text-mist">{shortTime(last.at, locale)}</span>}
        </span>
        <span className={mine ? 'line-clamp-2 text-body text-ink' : 'line-clamp-2 text-body text-mist'}>
          {last ? `${who}: ${last.preview}` : t('noMessages')}
        </span>
        {(sub || (mine && mark) || resolved) && (
          <Facts>
            {mine && mark && <Chip color="tomoshibi">{t('yourTurn')}</Chip>}
            {resolved && <Chip color="leaf">{t('resolved')}</Chip>}
            {sub && <span>{sub}</span>}
          </Facts>
        )}
      </Link>
    </li>
  )
}
