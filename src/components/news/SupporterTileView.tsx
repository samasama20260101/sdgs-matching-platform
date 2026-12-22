// 参加団体の記事に出す「サイト内の団体ページ」のタイル(公開ページと管理画面のプレビューで共用。データ取得はしない)
import { ButtonAnchor } from '@/components/app/ButtonLink'
import { Card, Facts } from '@/components/app/ui'
import { SupporterAvatar } from '@/components/supporters/SupporterAvatar'
import { joinedSinceJa, SUPPORTER_TYPE_LABEL_JA, type SupporterTileData } from '@/lib/news/supporterTile'

export function SupporterTileView({ data }: { data: SupporterTileData }) {
  const type = data.supporterType ? SUPPORTER_TYPE_LABEL_JA[data.supporterType] ?? data.supporterType : null
  const areas = data.nationwide
    ? '全国'
    : data.areaNames.length > 3 ? `${data.areaNames.slice(0, 3).join('・')} ほか${data.areaNames.length - 3}地域` : data.areaNames.join('・')
  const bio = data.bio?.replace(/\s+/g, ' ').trim()
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-4">
        <SupporterAvatar name={data.name} photoUrl={data.photoUrl} size="md" />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="wrap-anywhere text-t16 font-bold leading-[1.6]">{data.name}</span>
          <Facts>
            {type && <span>{type}</span>}
            <span>{joinedSinceJa(data.createdAt)}</span>
            {areas && <span>{areas}</span>}
            <span>解決 {data.resolvedCount}件</span>
            <span>ありがとう {data.badgeCount}</span>
          </Facts>
        </span>
      </div>
      {bio && <p className="m-0 line-clamp-2 text-t14 leading-[1.7]">{bio}</p>}
      <ButtonAnchor href={`/supporters/${data.id}`} variant="outline">この支援団体のページを見る</ButtonAnchor>
    </Card>
  )
}
