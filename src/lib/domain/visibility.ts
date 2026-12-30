// 支える側から、どの相談が見えるか(盤 03・22、11/5 定例)。
//   - 個人の相談は団体を通して支える。個人の支え手には、会社・地域の相談のうち機微でも18歳未満でもないものだけを出す
//   - 団体は、運営が承認した団体か、コーディネーターの契約が有効な団体(#212)の、今いるメンバーだけ。
//     機微な相談の中身は2段階認証(AAL2)を通った人だけ
//   - コーディネーターの契約が終わった団体は、支援中(選ばれていて、まだ解決・終了していない)の相談だけを開ける。終わった相談は開けない。
//     代理で登録した相談は、支援が始まっていなくても、本人が引き継ぐか相談が終わるまで開ける(proxyCaseAccess)
//   - 自分が持ち主・担当の相談と、自分の団体が相談した相談は、支える側には出さない(1アカウントでも相談の秘密を守る)
//   - 関わっている(申し出中・選ばれた)相談は、受付が終わっていても見える
//   - 相談者が退会した相談(consultee_withdrawn_at)は、中身が DB に残っていても、だれにも中身を出さない(#224)。
//     関わっていた支え手には WITHDRAWN を返し、「相談者が退会しました」とだけ見せる。読めるのは運営だけ(運営の API はここを通らない)
// 代理登録の相談(本人が引き継ぐまで団体が相談する側として持つもの)は、下の proxyCaseAccess が同じ関門で決める(#229)

export type CaseForVisibility = {
  status: 'OPEN' | 'MATCHED' | 'RESOLVED' | 'CLOSED' | 'CANCELLED'
  visibility: 'LISTED' | 'UNLISTED' | string
  subject_type: 'PERSON' | 'COMPANY' | 'COMMUNITY' | 'NATION'
  subject_organization_id: string | null
  owner_user_id: string | null
  assignee_user_id: string | null
  is_sensitive: boolean
  is_minor: boolean
  // 相談者が退会した日時(#224)。読み忘れると判定できないので、省けない型にする
  consultee_withdrawn_at: string | null
}

// 相談者が退会した相談か。残した中身を運営のほかに見せない・AI に送らない判定は、どこでもこれを使う(#224)
export function consulteeWithdrew(c: { consultee_withdrawn_at: string | null }): boolean {
  return c.consultee_withdrawn_at !== null
}

export type SupporterFace =
  // organizationApproved: 審査で承認済み、または有効なコーディネーターの契約がある(src/lib/domain/coordinator.ts の canSupport)
  // keepsOngoing: 契約が終わった団体(支援中の相談だけは開ける)
  | { kind: 'ORGANIZATION'; userId: string; organizationId: string; organizationApproved: boolean; keepsOngoing?: boolean; membershipActive: boolean; mfaVerified: boolean }
  | { kind: 'INDIVIDUAL'; userId: string; profileActive: boolean }

export type CaseAccess = 'NONE' | 'LOCKED' | 'WITHDRAWN' | 'FULL'
// LOCKED = 機微な相談で、2段階認証がまだ。件数と「確認すれば見られる」ことだけを出す
// WITHDRAWN = 相談者が退会した。退会したことだけを出す(2段階認証は求めない)。中身を返してよいのは FULL だけ

const ACTIVE_STATUSES = new Set(['OPEN', 'MATCHED'])

export function isOwnCase(c: CaseForVisibility, face: SupporterFace): boolean {
  if (c.owner_user_id === face.userId || c.assignee_user_id === face.userId) return true
  return face.kind === 'ORGANIZATION' && c.subject_organization_id === face.organizationId
}

export function supporterCaseAccess(
  c: CaseForVisibility,
  face: SupporterFace,
  // involved: 申し出中・招かれた・選ばれた / supporting: 選ばれている
  options: { involved: boolean; supporting?: boolean; requireMfaForSensitive: boolean },
): CaseAccess {
  if (isOwnCase(c, face)) return 'NONE'

  if (face.kind === 'INDIVIDUAL') {
    if (!face.profileActive) return 'NONE'
    if (c.subject_type === 'PERSON' || c.subject_type === 'NATION') return 'NONE'
    if (c.is_sensitive || c.is_minor) return 'NONE'
    if (!options.involved && (c.visibility !== 'LISTED' || !ACTIVE_STATUSES.has(c.status))) return 'NONE'
    return consulteeWithdrew(c) ? 'WITHDRAWN' : 'FULL'
  }

  if (!organizationMayOpen(c, face, options.supporting === true)) return 'NONE'
  if (!options.involved && (c.visibility !== 'LISTED' || !ACTIVE_STATUSES.has(c.status))) return 'NONE'
  if (consulteeWithdrew(c)) return 'WITHDRAWN'
  return needsSecondCheck(c, face, options.requireMfaForSensitive) ? 'LOCKED' : 'FULL'
}

// 申し出た支え手が、いまもその相談を開けるか。申し出たあとに機微・18歳未満の扱いになると、個人の支え手は開けなくなる。
// 開けない支え手の待っている申し出は、相談者に出さず、数にも入れない(src/lib/server/offerStanding.ts)。
// 団体はメンバーのだれかが開ければよいので、2段階認証は済ませた人がいるものとして見る。支え手が動ける状態か(停止・契約・年齢)は offerStanding.ts が見る
export function offererMayOpen(c: CaseForVisibility, offer: { supporter_kind: string; supporter_user_id: string; supporter_organization_id: string | null }): boolean {
  const face: SupporterFace = offer.supporter_kind === 'INDIVIDUAL'
    ? { kind: 'INDIVIDUAL', userId: offer.supporter_user_id, profileActive: true }
    : { kind: 'ORGANIZATION', userId: '', organizationId: offer.supporter_organization_id ?? '', organizationApproved: true, membershipActive: true, mfaVerified: true }
  return supporterCaseAccess(c, face, { involved: true, requireMfaForSensitive: true }) !== 'NONE'
}

// この顔が、機微な相談と18歳未満の相談の中身を見られるか(見られる範囲に入る相談のうちで)
export function opensSensitive(face: SupporterFace, requireMfaForSensitive: boolean): boolean {
  return face.kind === 'ORGANIZATION' && (face.mfaVerified || !requireMfaForSensitive)
}

// 一覧・検索・並べ替え・件数・知らせの土台。相談を絞ったり数えたり、分野や地域と突き合わせたりする前に、必ずここを通す。
//   open = 中身を見せてよい相談。分野・地域などでの絞り込み・並べ替え・件数は、これだけに対して行う
//   lockedCount = 2段階認証がまだで伏せている相談の数。相談ごとの行は返さないので、分野や地域と突き合わせられない。
//     画面には、選んだ絞り込みにかかわらず同じ数を出す(絞り込みで数が変わると、伏せた相談の分野や地域が分かる)
// 見えない相談と、相談者が退会した相談は、どちらにも入らない
export function visibleCases<T extends CaseForVisibility>(
  cases: readonly T[],
  face: SupporterFace,
  options: { requireMfaForSensitive: boolean; offerOf?: (c: T) => { involved: boolean; supporting: boolean } },
): { open: T[]; lockedCount: number } {
  const open: T[] = []
  let lockedCount = 0
  for (const c of cases) {
    const access = supporterCaseAccess(c, face, { ...(options.offerOf?.(c) ?? { involved: false }), requireMfaForSensitive: options.requireMfaForSensitive })
    if (access === 'FULL') open.push(c)
    else if (access === 'LOCKED') lockedCount += 1
  }
  return { open, lockedCount }
}

type OrganizationSupporterFace = Extract<SupporterFace, { kind: 'ORGANIZATION' }>

// 団体として相談を開ける立場か: 今いるメンバーで、団体が使える状態。契約が終わった団体は、受け持っている(ongoing)支援中の相談だけ
function organizationMayOpen(c: Pick<CaseForVisibility, 'status'>, face: OrganizationSupporterFace, ongoing: boolean): boolean {
  if (!face.membershipActive) return false
  return face.organizationApproved || (face.keepsOngoing === true && ongoing && c.status === 'MATCHED')
}

function needsSecondCheck(c: Pick<CaseForVisibility, 'is_sensitive' | 'is_minor'>, face: OrganizationSupporterFace, requireMfaForSensitive: boolean): boolean {
  return (c.is_sensitive || c.is_minor) && requireMfaForSensitive && !face.mfaVerified
}

// 代理登録の相談を、登録した団体のメンバーが開けるか(#229)。相談する側として扱うが、読むのは支える側の人なので、
// 契約が終わった団体(keepsOngoing。違反で解除した団体は入らない)も、相談が終わるまでは開ける: 本人は自分で申し出を選べず、
// 団体が開けなくなると、申し出が来ても受け取る人がいなくなる(支え手向け利用規約 第4条3・4項、第7条6項)。
// 支える側と同じ関門(団体の状態・18歳以上・支え手向け利用規約への同意・機微と18歳未満の相談の2段階認証)を通す。
//   NONE = 開けない / CONSENT = 支え手向け利用規約への同意がまだ / LOCKED = 2段階認証がまだ
export type ProxyCaseAccess = 'NONE' | 'CONSENT' | 'LOCKED' | 'FULL'

export function proxyCaseAccess(
  c: Pick<CaseForVisibility, 'status' | 'is_sensitive' | 'is_minor' | 'consultee_withdrawn_at'>,
  // その団体の支える側の顔。なければ null(抜けた・団体が閉じた)
  face: OrganizationSupporterFace | null,
  // canSupportNow: 今の年齢で支える側として活動できる / supporterConsent: 今の版の支え手向け利用規約に同意している
  options: { canSupportNow: boolean; supporterConsent: boolean; requireMfaForSensitive: boolean },
): ProxyCaseAccess {
  if (consulteeWithdrew(c)) return 'NONE'
  if (!face?.membershipActive || !options.canSupportNow) return 'NONE'
  if (!face.organizationApproved && !(face.keepsOngoing === true && ACTIVE_STATUSES.has(c.status))) return 'NONE'
  if (!options.supporterConsent) return 'CONSENT'
  return needsSecondCheck(c, face, options.requireMfaForSensitive) ? 'LOCKED' : 'FULL'
}

// 申し出られない理由。null なら申し出られる(見えることに加えて、受付中・支援中で、まだ申し出ていない)
//   画面は理由ごとに案内を出す(「いまは申し出られません」だけでは、何をすればよいか分からない。11/11 代表の Staging メモ 6)
export type OfferBlock = 'ALREADY_OFFERED' | 'CLOSED' | 'PHONE_REQUIRED' | 'MFA_REQUIRED' | 'NOT_VISIBLE'

export function offerBlock(c: CaseForVisibility, face: SupporterFace, options: { alreadyOffered: boolean; phoneVerified?: boolean; requireMfaForSensitive: boolean }): OfferBlock | null {
  if (options.alreadyOffered) return 'ALREADY_OFFERED'
  if (!ACTIVE_STATUSES.has(c.status)) return 'CLOSED'
  const access = supporterCaseAccess(c, face, { involved: false, requireMfaForSensitive: options.requireMfaForSensitive })
  if (access === 'NONE') return 'NOT_VISIBLE'
  if (access === 'WITHDRAWN') return 'CLOSED'
  if (access === 'LOCKED') return 'MFA_REQUIRED'
  // 個人の支え手は電話番号の確認が申し出の条件(10/30 決定 2)
  if (face.kind === 'INDIVIDUAL' && !options.phoneVerified) return 'PHONE_REQUIRED'
  return null
}

export function canOffer(c: CaseForVisibility, face: SupporterFace, options: { alreadyOffered: boolean; phoneVerified?: boolean; requireMfaForSensitive: boolean }): boolean {
  return offerBlock(c, face, options) === null
}
