// 種別チップ(管理画面)。公開側は色を付けず、日付の隣に文字で出す(#219)。ラベルは呼び出し側が渡す
import { Chip } from '@/components/app/ui'
import { NEWS_CATEGORY_META, type NewsCategory } from '@/lib/constants/news'

export function NewsCategoryChip({ category, label }: { category: NewsCategory; label: string }) {
  const meta = NEWS_CATEGORY_META[category] ?? NEWS_CATEGORY_META.NOTICE
  return <Chip color={meta.chip} className="shrink-0">{label}</Chip>
}
