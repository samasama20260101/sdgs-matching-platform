// 個人の支え手の本名が、相談の画面のどこに出るか(純粋関数)。顔写真は、本名を見せている相手にだけ見せる(#178)ので、同じ決まりを使う。
// 使うのは src/lib/server/individualIdentity.ts・consulteeView.ts・messages.ts。

const ACTIVE_CASE = new Set(['OPEN', 'MATCHED'])

// 相談する側に出す申し出か。選ばれた支え手はずっと出し、待っている申し出は、相談が受付中・支援中で、いま選べるものだけを出す。
// 見送った・取り下げた・まだ招かれただけの申し出は出さない
export function showsOfferToConsultee(caseStatus: string, offerStatus: string, choosable: boolean): boolean {
  return offerStatus === 'ACCEPTED' || (offerStatus === 'PENDING' && ACTIVE_CASE.has(caseStatus) && choosable)
}

// 個人の支え手が、本名でやりとりに書いた文か。やりとりを読める人(相談する側と、一緒に進めるほかの支え手)に、送った人の名前として出る。
// 申し出を取り下げたあとも、書いた文と名前は残る。退会した人の文は名前が NULL になる(v2_29)
export function namesIndividual(m: { message_type: string; sender_role_snapshot: string | null; sender_organization_id: string | null; sender_display_name_snapshot: string | null }): boolean {
  return m.message_type === 'USER' && m.sender_role_snapshot === 'SUPPORTER' && m.sender_organization_id === null && m.sender_display_name_snapshot !== null
}
