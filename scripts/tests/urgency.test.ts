// 命・暴力にかかわる言葉(src/lib/urgency.ts)。「死にたい・消えたい」と同じ意味の言い方を 3 言語で拾い、似た形の別の言葉は拾わない
import assert from 'node:assert/strict'
import { detectUrgency } from '../../src/lib/urgency'

for (const text of [
  '消えてしまいたい', 'もうしにたい', 'しにたいです', '消えてなくなりたい', 'いなくなりたい', '生きていたくない', '死んだほうがまし', '死んだ方が楽だと思う', '死んでしまいたい',
  'I want to disappear', "I don't want to live anymore", 'I don’t want to live', "I don't want to live like this", 'I wish I was dead', 'better off dead',
  'Quiero desaparecer', 'no quiero vivir', 'Ya no quiero seguir viviendo así', 'sin ganas de vivir', 'Me quiero morir',
  // 住まいの言い方に似ていて、そうではない文・迷う文
  "I don't want to live in this world", "I don't want to live in this world anymore", "I don't want to live in constant fear", "I don't want to live with this pain", "I don't want to live without him", "I don't want to live anymore without her", "I don't want to live. My flat is cold",
  'no quiero vivir con este dolor', 'no quiero vivir en este mundo', 'No quiero vivir más en este infierno', 'no quiero vivir sin ti', 'no quiero vivir más', 'ya no quiero vivir con tanto miedo',
  'この世からいなくなりたい', '学校からいなくなりたい', 'ここからいなくなりたい', 'この町からいなくなりたい。もう消えたい',
]) assert.equal(detectUrgency(text), true, text)
for (const text of [
  'わたしにたいして冷たい', '暮らしにたいせつなもの', '父が死んだ方がいます', '死んだほうがいた', '店が消えてしまいました',
  "I don't want to live in this flat", "I don't want to live with him", 'no quiero vivir en esta ciudad', 'no quiero vivir con él', 'las tiendas van a desaparecer',
  "I don't want to live without heating", "I don't want to live without any hot water", "I don't want to live anymore in this town", "I don't want to live with my parents", "I don't want to live far from my children", "I don't want to live in Osaka",
  'No quiero vivir lejos de mis hijos', 'no quiero vivir sin calefacción', 'No quiero vivir más en esta casa', 'no quiero vivir con mis padres', 'no quiero vivir aquí', 'no quiero vivir sola',
  'この町からいなくなりたい', 'この地域から早くいなくなりたい',
]) assert.equal(detectUrgency(text), false, text)

console.log('urgency: ok')
