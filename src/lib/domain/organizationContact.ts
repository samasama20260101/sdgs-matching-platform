// 団体の連絡先のメール(organizations.contact_email)への知らせの決まり(純粋関数、#229)。
// 職員ごとのメールがない自治体などのために、メンバーへの知らせを部署の代表アドレスにも送る

type ConsulteeCase = { owner_user_id: string | null; subject_organization_id: string | null; proxy_organization_id: string | null }

// 代理で登録され、本人がまだ引き継いでいない相談か
export const isUnhandedProxy = (c: ConsulteeCase): boolean => c.owner_user_id === null && c.subject_organization_id === null && c.proxy_organization_id !== null

// 相談する側の団体: 会社・地域の相談ではその団体、代理登録の相談では本人が引き継ぐまで登録した団体。
// 本人が持ち主の個人の相談は、団体への知らせではないので null
export function consulteeOrganizationId(c: ConsulteeCase): string | null {
  return c.subject_organization_id ?? (c.owner_user_id === null ? c.proxy_organization_id : null)
}

// 連絡先に送るアドレス。同じ知らせをメンバーとして受け取ったアドレスには重ねて送らない
export function contactAddress(contactEmail: string | null, alreadySent: readonly string[]): string | null {
  const to = contactEmail?.trim()
  if (!to) return null
  return alreadySent.some((sent) => sent.trim().toLowerCase() === to.toLowerCase()) ? null : to
}
