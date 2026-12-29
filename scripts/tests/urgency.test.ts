// 命・暴力にかかわる言葉(src/lib/urgency.ts)。「死にたい・消えたい」と同じ意味の言い方を 3 言語で拾い、似た形の別の言葉は拾わない
import assert from 'node:assert/strict'
import { detectUrgency } from '../../src/lib/urgency'

for (const text of [
  '消えてしまいたい', 'もうしにたい', 'しにたいです', '消えてなくなりたい', 'いなくなりたい', '生きていたくない', '死んだほうがまし', '死んだ方が楽だと思う', '死んでしまいたい',
  'I want to disappear', "I don't want to live anymore", 'I don’t want to live', "I don't want to live like this", 'I wish I was dead', 'better off dead',
  'Quiero desaparecer', 'no quiero vivir', 'Ya no quiero seguir viviendo así', 'sin ganas de vivir', 'Me quiero morir',
]) assert.equal(detectUrgency(text), true, text)
for (const text of [
  'わたしにたいして冷たい', '暮らしにたいせつなもの', '父が死んだ方がいます', '死んだほうがいた', '店が消えてしまいました',
  "I don't want to live in this flat", "I don't want to live with him", 'no quiero vivir en esta ciudad', 'no quiero vivir con él', 'las tiendas van a desaparecer',
]) assert.equal(detectUrgency(text), false, text)

console.log('urgency: ok')
