// 認証アプリ(TOTP)の登録が済んでいるか。確認の途中のもの・ほかの方法は数えない
export function hasAuthenticator(factors: readonly { factor_type?: string; status?: string }[] | null | undefined): boolean {
  return (factors ?? []).some((f) => f.factor_type === 'totp' && f.status === 'verified')
}
