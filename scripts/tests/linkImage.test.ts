// お知らせのリンクの札の画像(#224): 記事に置いたリンクの分だけ・https だけ・画像だけ・転送先も確かめる。実行: npm run test:units
import assert from 'node:assert/strict'
import { cardUrlForKey, fetchLinkImage, imageTypeOf, linkImagePath } from '../../src/lib/news/linkImage'
import type { FetchDeps } from '../../src/lib/news/publicFetch'

// 札の印: 記事の中の「1 行だけの URL」と外部リンクだけに当たる
const post = { body: '読んでください https://inline.example/a\n\nhttps://card.example/b。\n\nhttps://card.example/c', external_url: 'https://ext.example/d' }
const keyOf = (url: string) => new URL(linkImagePath('p-1', url), 'https://app.example').searchParams.get('card')
assert.ok(linkImagePath('p-1', 'https://ext.example/d').startsWith('/api/public/news/p-1/link-image?card='))
for (const url of ['https://card.example/c', 'https://ext.example/d']) assert.equal(cardUrlForKey(post, keyOf(url)), url)
for (const url of ['https://inline.example/a', 'https://other.example/']) assert.equal(cardUrlForKey(post, keyOf(url)), null)
assert.equal(cardUrlForKey(post, null), null)
assert.equal(cardUrlForKey(post, 'https://ext.example/d'), null)

assert.equal(imageTypeOf('image/JPG; charset=x'), 'image/jpeg')
for (const type of ['image/svg+xml', 'text/html', 'application/octet-stream', '', null]) assert.equal(imageTypeOf(type), null, String(type))

// 外への接続を差し替えて、行き先ごとの応答を決める
const ADDRESSES: Record<string, string> = { 'inner.example': '10.0.0.5', 'mapped.example': '::ffff:7f00:1' }
const png = (size = 4) => new Response(new Uint8Array(size).fill(1), { headers: { 'content-type': 'image/png' } })
const move = (location: string) => new Response(null, { status: 302, headers: { location } })
function site(pages: Record<string, () => Response>) {
  const asked: string[] = []
  const deps: FetchDeps = {
    resolve: async (hostname) => [{ address: ADDRESSES[hostname] ?? '203.0.113.10' }],
    fetch: async (input) => {
      asked.push(String(input))
      return pages[String(input)]?.() ?? new Response(null, { status: 404 })
    },
  }
  return { asked, deps }
}

async function main() {
  const good = site({ 'https://img.example/a.png': () => move('/b.png'), 'https://img.example/b.png': () => png() })
  const image = await fetchLinkImage('https://img.example/a.png', good.deps)
  assert.equal(image?.type, 'image/png')
  assert.deepEqual([...(image?.bytes ?? [])], [1, 1, 1, 1])

  // https でない・内側のアドレスには、はじめから行かない
  for (const url of ['http://img.example/a.png', 'https://inner.example/a.png', 'https://mapped.example/a.png', 'https://user:pw@img.example/a.png', 'data:image/png;base64,AA', 'こわれたURL']) {
    const s = site({ [url]: () => png() })
    assert.equal(await fetchLinkImage(url, s.deps), null, url)
    assert.deepEqual(s.asked, [], url)
  }
  // 転送先も同じ決まりで確かめる
  for (const to of ['http://img.example/b.png', 'https://inner.example/b.png']) {
    const s = site({ 'https://img.example/a.png': () => move(to), [to]: () => png() })
    assert.equal(await fetchLinkImage('https://img.example/a.png', s.deps), null, to)
    assert.deepEqual(s.asked, ['https://img.example/a.png'], to)
  }
  const loop = site({ 'https://img.example/a.png': () => move('/a.png') })
  assert.equal(await fetchLinkImage('https://img.example/a.png', loop.deps), null)
  assert.equal(loop.asked.length, 4)

  // 画像でない・開けない・空・大きすぎる(content-length がなくても、読んだ量で止める)
  const u = 'https://img.example/a.png'
  const svg = () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })
  assert.equal(await fetchLinkImage(u, site({ [u]: svg }).deps), null)
  assert.equal(await fetchLinkImage(u, site({}).deps), null)
  assert.equal(await fetchLinkImage(u, site({ [u]: () => png(0) }).deps), null)
  assert.equal(await fetchLinkImage(u, site({ [u]: () => png(11) }).deps, 10), null)
  assert.equal((await fetchLinkImage(u, site({ [u]: () => png(10) }).deps, 10))?.bytes.length, 10)
  console.log('linkImage: ok')
}
main().catch((e) => { console.error(e); process.exit(1) })
