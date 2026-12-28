// 個人の支え手の顔写真(#178 の 2)。名前は隣に出すので alt は空にする。src は usePrivateImages・fetchPrivateImage が作った、画面の中だけのアドレス(まだ読めていない・見られないときは何も出さない)
const SIZES = {
  sm: 'h-8 w-8',
  md: 'h-10 w-10',
  lg: 'h-28 w-28',
} as const

export function FacePhoto({ src, size }: { src: string | undefined; size: keyof typeof SIZES }) {
  if (!src) return null
  // eslint-disable-next-line @next/next/no-img-element -- 権限を確かめて読んだ画像なので、next/image の最適化(途中の保存)を通さない
  return <img src={src} alt="" decoding="async" className={`${SIZES[size]} shrink-0 rounded-tool bg-heat-1 object-cover`} />
}
