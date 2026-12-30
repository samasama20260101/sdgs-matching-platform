// 掲載台帳の取り込み(scripts/import-directory-entries.mts)で、行の公開の状態(directory_entries.visibility)をどうするかの決まり(純粋関数、#193)。
//   - PUBLIC: 公開。提案・団体の検索・運営から伝えるなど、掲載台帳を読む所はどれも PUBLIC の行だけを読む
//   - HIDDEN: 掲載停止。人が決める(掲載停止の依頼に応じたとき)。取り込みでは付けも外しもしない
//   - WITHDRAWN: 取り下げ。前に取り込んだ行が、今回の書き出しで公開できなくなったときに取り込みが付ける
//     (相談を受けている根拠が取れなくなった団体・名寄せで組の key でなくなった行の墓標など)。
//     また公開できるようになれば、取り込みが PUBLIC に戻す
// 取り下げを HIDDEN と分けるのは、HIDDEN を取り込みで戻すと人が止めた行まで公開に戻ってしまうため。
// 前は公開できなくなった行の相談の受け方を UNKNOWN に戻すだけだった。窓口の行は相談の受け方を見ずに種類と地域で引くので、
// 名寄せで外した窓口の行が提案の候補に残っていた(12-11 に Staging で 49 行)。
// 支援団体と結んだ行(CLAIMED)は取り下げない。結んだ行は人(運営の承認)が扱う行で、出典から消えても団体は登録されている。
export type DirectoryVisibility = 'PUBLIC' | 'HIDDEN' | 'WITHDRAWN'

export type ExistingVisibility = { visibility: string; claimStatus: string }

// 取り込みのあとの公開の状態。変えないときは null。current は DB の今の行(無ければ新しい行で、DB の既定 PUBLIC になる)
export function visibilityAfterImport(current: ExistingVisibility | undefined, publishable: boolean): DirectoryVisibility | null {
  if (!current) return null
  if (current.visibility === 'HIDDEN') return null
  if (publishable) return current.visibility === 'WITHDRAWN' ? 'PUBLIC' : null
  if (current.claimStatus === 'CLAIMED') return null
  return current.visibility === 'WITHDRAWN' ? null : 'WITHDRAWN'
}
