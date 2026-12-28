// 個人の支え手の顔写真(#178 の 2。支え手向け利用規約 第1条12項、プライバシーポリシー 第4条4項)の置き場所。
// 非公開のバケットに置き、公開のアドレスも、期限つきのアドレスも作らない。見てよい人かを API が毎回確かめて、中身を返す。
// 形・大きさ・付帯情報の決まりは支援団体の写真と同じ(supporterPhoto.ts の inspectSupporterPhoto)
export const FACE_PHOTO_BUCKET = 'supporter-face-photos'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PATH_RE = new RegExp(`^(${UUID})/${UUID}\\.jpg$`)

// バケットの中の置き場所: <利用者の id>/<写真ごとの id>.jpg。画面にも API の返事にも出さない
export function facePhotoPath(userId: string, photoId: string): string {
  return `${userId}/${photoId}.jpg`
}

export function isFacePhotoPathOf(path: string | null | undefined, userId: string): path is string {
  return Boolean(path) && PATH_RE.exec(path as string)?.[1] === userId
}
