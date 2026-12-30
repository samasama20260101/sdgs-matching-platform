// 支援団体の種類(純粋関数)。画面に出すのは、コーポレートサイトの申し込みと同じ 6 つ(2026-12-23 代表)。
// DB の org_type は 11 種のまま(migrations/v2_01)。コーディネーターの担当の決め方や、相談する側の会社・地域の区別に使っている。
// 6 つの名前は messages の common.supporterType。並びはコーポレートサイトの選択肢の順
export const ORG_KINDS = ['GOVERNMENT', 'PUBLIC', 'NPO', 'LAWYER', 'COMPANY', 'OTHER'] as const
export type OrgKind = (typeof ORG_KINDS)[number]

const FROM_ORG_TYPE: Record<string, OrgKind> = {
  MUNICIPALITY: 'GOVERNMENT',
  NATIONAL_AGENCY: 'GOVERNMENT',
  OTHER_PUBLIC: 'PUBLIC',
  NPO: 'NPO',
  NGO: 'NPO',
  INTERMEDIARY: 'NPO',
  PRO_BONO_LAWYER: 'LAWYER',
  COMPANY: 'COMPANY',
  COMMUNITY: 'OTHER',
  SCHOOL: 'OTHER',
  OTHER: 'OTHER',
}

export function orgKind(orgType: string | null | undefined): OrgKind {
  return (orgType && FROM_ORG_TYPE[orgType]) || 'OTHER'
}

// 支え手の申し込みで選んだ種類を、DB の org_type にする
export const ORG_TYPE_OF: Record<OrgKind, string> = {
  GOVERNMENT: 'MUNICIPALITY',
  PUBLIC: 'OTHER_PUBLIC',
  NPO: 'NPO',
  LAWYER: 'PRO_BONO_LAWYER',
  COMPANY: 'COMPANY',
  OTHER: 'OTHER',
}

// 運営の画面・運営への知らせ・お知らせの札で出す日本語の名前(common.supporterType と同じ言葉。単体テストが見る)
export const ORG_KIND_JA: Record<OrgKind, string> = {
  GOVERNMENT: '行政',
  PUBLIC: '公的機関',
  NPO: 'NPO/NGO',
  LAWYER: '弁護士',
  COMPANY: '民間企業',
  OTHER: 'その他',
}
