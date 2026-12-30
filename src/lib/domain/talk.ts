// やりとりの一覧の「だれの番か」と並べ方(画面の見直し 所見 2・7。純粋関数)。
// 最後のメッセージを相手の側が書いていたら、こちらが返す番。メッセージがなければ番はない
export type TalkSide = 'CONSULTEE' | 'SUPPORTER'
// mine: 見ている本人が書いた。side が同じでも、同じ団体のほかの人や、一緒に支援する別の団体の人が書いた文は false
// senderName: 名前が残っていなければ null / senderWithdrawn: 書いた人が退会した(名前を消してある。migrations/v2_29)
// individual: 個人の支え手が書いた(名前に「さん」を付ける。支援団体の名前には付けない)
export type LastMessage = { at: string; preview: string; side: TalkSide; mine: boolean; senderName: string | null; senderWithdrawn: boolean; individual: boolean }
export type TalkTurn = 'mine' | 'theirs' | 'none'

export function talkTurn(last: LastMessage | null | undefined, viewer: TalkSide): TalkTurn {
  if (!last) return 'none'
  return last.side === viewer ? 'theirs' : 'mine'
}

// 相談者がいま返す番の相談か。何をするか(申し出を見る・解決を確かめる・返事を書く)を返す。番でなければ null。
// 解決の報告が届いた相談は、最後の言葉が相手のものでも「返事を書く」でなく解決を確かめてもらう
export type ConsulteeTurn = 'OFFERS' | 'RESOLVE' | 'REPLY'
export function consulteeTurn(c: { status: string; pendingOffers: number; resolveAsked: boolean; lastMessage: LastMessage | null }): ConsulteeTurn | null {
  if (c.status === 'OPEN') return c.pendingOffers > 0 ? 'OFFERS' : null
  if (c.status !== 'MATCHED') return null
  if (c.resolveAsked) return 'RESOLVE'
  return talkTurn(c.lastMessage, 'CONSULTEE') === 'mine' ? 'REPLY' : null
}

// こちらの番のものを先に、そのあとは最後のメッセージが新しい順(メッセージのないものは作った日の新しい順で最後に)
export function sortTalks<T extends { lastMessage?: LastMessage | null; createdAt: string }>(items: readonly T[], viewer: TalkSide): T[] {
  const key = (i: T) => i.lastMessage?.at ?? ''
  return [...items].sort((a, b) => {
    const ta = talkTurn(a.lastMessage, viewer) === 'mine' ? 0 : 1
    const tb = talkTurn(b.lastMessage, viewer) === 'mine' ? 0 : 1
    if (ta !== tb) return ta - tb
    const ka = key(a), kb = key(b)
    if (ka !== kb) return ka < kb ? 1 : -1
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
  })
}

// 一覧に出す一文。改行をつめ、長ければ切る
export function previewText(content: string, max = 60): string {
  const one = content.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}
