// 本人の住んでいる所を、選んだ所まで 1 行で書く(日本 東京都 千代田区)。都道府県だけ、国だけの人もいる
import { countryName } from '@/lib/constants/countries'
import type { MePerson } from '@/lib/client/meTypes'

export function placeText(p: Pick<MePerson, 'country' | 'regionName' | 'municipalityName'>, locale: string): string {
  const region = locale === 'ja' ? p.regionName?.local : p.regionName?.en ?? p.regionName?.local
  return [countryName(p.country, locale), region, p.municipalityName].filter(Boolean).join(' ')
}
