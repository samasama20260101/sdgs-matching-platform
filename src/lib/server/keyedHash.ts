// 値そのものを DB に残さず、同じ値かどうかだけを見るための HMAC。purpose を変えると、同じ値でも別の結果になる。
// 鍵は SUPABASE_SERVICE_ROLE_KEY から作る。鍵を替えると前の結果とは一致しなくなる(使う側は、一致しないときに困らない作りにする)
import 'server-only'

export async function keyedHash(purpose: string, value: string): Promise<string> {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const cryptoKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${purpose}:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(value))
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, '0')).join('')
}
