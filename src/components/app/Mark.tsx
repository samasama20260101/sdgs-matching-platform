const DROP = 'M12 2.6c-.4 0-.7.2-.9.5C8.7 6.5 5.2 11.2 5.2 14.6c0 4 3 6.9 6.8 6.9s6.8-2.9 6.8-6.9c0-3.4-3.5-8.1-5.9-11.5-.2-.3-.5-.5-.9-.5Z'

// 明日もsamasama の印(しずくと灯。キャンバス盤 10 のヘッダー)
// onNight: 紺の面の上に置くとき。地が沈まないように、印の地をひとつ濃い紺にする
export function Mark({ size = 32, onNight = false }: { size?: number; onNight?: boolean }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-tool ${onNight ? 'bg-night-deep' : 'bg-night'}`} style={{ width: size, height: size }} aria-hidden>
      <svg width={size * 0.69} height={size * 0.69} viewBox="0 0 24 24">
        <path d={DROP} fill="#2BBFA4" />
        <circle cx="12" cy="15.4" r="2.9" fill="#FFD21F" />
      </svg>
    </span>
  )
}

// 印の中のしずくだけ(社会貢献の記録の手紙と、届いたときの動き)。lit: 中の光を黄色にする(「ありがとう」が届いた印)
export function Drop({ height, lit, className }: { height: number; lit: boolean; className?: string }) {
  return (
    <svg viewBox="4.8 2.2 14.4 19.7" width={(height * 14.4) / 19.7} height={height} aria-hidden="true" focusable="false" className={className}>
      <path d={DROP} fill="#2BBFA4" />
      <circle cx="12" cy="15.4" r="2.9" className={lit ? 'fill-tomoshibi' : 'fill-leaf-soft'} />
    </svg>
  )
}
