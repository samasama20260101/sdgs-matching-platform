// /api/me が返す形(サーバーとブラウザの両方で使う)
export type MeOrganizationFace = {
  organizationId: string
  organizationName: string
  orgType: string
  vettingStatus: string
  role: 'OWNER' | 'MEMBER'
  // 相談を見て申し出られるか(承認済み、または有効なコーディネーターの契約がある)
  canSupport: boolean
  isCoordinator: boolean
  // コーディネーターの契約が終わった団体(支援中の相談だけ最後まで開ける、#212)
  contractEnded: boolean
  // 契約の確認を待っている / 確認が済み、まだ始まっていない契約の開始日
  contractRequested: boolean
  contractStartsOn: string | null
  // 支え手の団体か(#131)。相談のための団体は支える側の顔にしない
  supporter: boolean
  // この団体で支え手の申し込みができるか(相談のための団体の管理の人)
  canApplySupporter: boolean
  // 公開ページに載せている自分の名前
  publicName: string | null
}

export type MePerson = {
  id: string
  displayId: string | null
  role: 'PERSON' | 'ADMIN'
  displayName: string
  age: number | null
  isMinor: boolean
  country: string
  regionCode: string | null
  // 都道府県・州の名前(現地の言葉と英語)
  regionName: { local: string; en: string | null } | null
  // 市区町村の団体コードと名前(#173)
  municipalityCode: string | null
  municipalityName: string | null
  locale: string
}

export type MeResponse =
  | { onboarded: false; email: string | null }
  | {
      onboarded: true
      email: string | null
      person: MePerson
      consentsUpToDate: boolean
      // 支え手向け利用規約に同意しているか。支える側の人だけが見る(ほかの人は false のまま)
      supporterConsentUpToDate: boolean
      // やりとりの訳に同意しているか(利用規約 第5条5項)
      translateConsent: boolean
      // コーディネーターの新しい申し込みを受け付けているか(#212)
      coordinatorApplicationsOpen: boolean
      // 手伝いの募集の入口を開けているか(#242)
      recruitmentsOpen: boolean
      // 会社を提案に入れる環境の、運営にだけ付く(src/lib/companyListingsEnabled.ts)
      companyListings?: true
      // 解決したあとの経過を書ける環境のときだけ付く(src/lib/caseOutcomeOpen.ts)
      caseOutcomeOpen?: true
      // スマホへの通知を使える環境のときだけ付く(src/lib/webPushKeys.ts)
      webPush?: true
      faces: { organizations: MeOrganizationFace[]; individual: { realName: string; phoneVerified: boolean; status: 'ACTIVE' | 'SUSPENDED'; hasPhoto: boolean } | null }
      mfa: { enrolled: boolean; verified: boolean }
      loginMethods: string[]
    }
