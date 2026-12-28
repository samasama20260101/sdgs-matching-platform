-- ============================================================================
-- v2_43_face_photos.sql(個人の支え手の顔写真、#178 の 2、2026-12-29)
-- 目的: 個人の支え手が、任意で本人の顔写真を 1 枚載せられるようにする(支え手向け利用規約 第1条12項、プライバシーポリシー 第4条4項・第12条)。
--   - supporter_profiles.photo_path: 置き場所(<利用者の id>/<写真の id>.jpg)だけを持つ
--   - Storage のバケット supporter-face-photos: **非公開**。ポリシーを足さないので、anon・authenticated からは読めず、一覧も取れない。
--     読むのも書くのもサーバー(service_role)だけで、見てよい人かは API が毎回確かめる(src/lib/server/individualIdentity.ts)
--   - queue_face_photo_deletion: 写真を替えた・外した・支え手の登録の行が消えた(退会・登録の取りやめ)ときに、前の写真を
--     pending_file_deletions(Storage から消すファイルの控え、v2_28)に入れる trigger の関数。退会の関数(v2_29)は、行を消すだけで変えない
--   - pending_file_deletions.delete_after: この時刻を過ぎたら消してよい。写真は、置く前に 1 時間後の時刻で控えに入れ、登録の行に結び付けたら外す。
--     途中で止まっても、だれのものか分からない写真が残らない
-- 実行場所と順番: v2_42 のあと。**アプリより先に流す**(先にアプリを出すと、申し出のある相談の画面・運営の相談の画面・やりとりが開かず、
--   退会で消すファイルも消せない)。前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 列を 2 つ・バケットを 1 つ・関数を 1 つ・trigger を 1 つ足す。今ある行の中身は変えない
-- 戻し方: アプリを前の版に戻してから、写真をすべて消す。
--   1. UPDATE supporter_profiles SET photo_path = NULL;  2. 毎日の処理が控えのファイルを消すのを待つ(バケットが空になったのを見る)
--   3. DROP TRIGGER queue_face_photo_deletion ON supporter_profiles; DROP FUNCTION queue_face_photo_deletion();
--      ALTER TABLE supporter_profiles DROP COLUMN photo_path; ALTER TABLE pending_file_deletions DROP COLUMN delete_after;
--   4. 空になったバケット supporter-face-photos を、Storage の画面で消す
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE supporter_profiles ADD COLUMN IF NOT EXISTS photo_path text;
ALTER TABLE supporter_profiles DROP CONSTRAINT IF EXISTS supporter_profiles_photo_path_format;
ALTER TABLE supporter_profiles ADD CONSTRAINT supporter_profiles_photo_path_format CHECK (
  photo_path IS NULL
  OR (
    photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
    AND split_part(photo_path, '/', 1) = user_id::text
  )
);
COMMENT ON COLUMN supporter_profiles.photo_path IS '顔写真の置き場所(非公開のバケット supporter-face-photos の中)。画面にも API の返事にも出さない。見せる相手は本名と同じ(#178)';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('supporter-face-photos', 'supporter-face-photos', false, 1000000, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

ALTER TABLE pending_file_deletions ADD COLUMN IF NOT EXISTS delete_after timestamptz NOT NULL DEFAULT now();
COMMENT ON TABLE pending_file_deletions IS '消すと決まったが、まだ Storage に残っているファイル(閉じた団体の写真・v1 の災害の相談の写真・外した顔写真)と、置いている途中の顔写真。アプリが消したら行を消す(#224・#178)';
COMMENT ON COLUMN pending_file_deletions.delete_after IS 'この時刻を過ぎたら消してよい。置いている途中の顔写真だけ、1 時間後の時刻が入る';

-- だれが登録の行を変えても控えに入るように、SECURITY DEFINER にする(控えの表に触れるのは service_role だけ)
CREATE OR REPLACE FUNCTION queue_face_photo_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.photo_path IS NOT DISTINCT FROM OLD.photo_path THEN
      RETURN NULL;
    END IF;
    -- 登録の行に結び付いた写真は、もう置いている途中ではない
    DELETE FROM pending_file_deletions WHERE bucket = 'supporter-face-photos' AND path = NEW.photo_path;
  END IF;
  IF OLD.photo_path IS NOT NULL THEN
    INSERT INTO pending_file_deletions (bucket, path) VALUES ('supporter-face-photos', OLD.photo_path)
    ON CONFLICT (bucket, path) DO UPDATE SET delete_after = now();
  END IF;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION queue_face_photo_deletion() IS '替えた・外した・退会した人の顔写真を、Storage から消すファイルの控えに入れる(#178)';
REVOKE ALL ON FUNCTION queue_face_photo_deletion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS queue_face_photo_deletion ON supporter_profiles;
CREATE TRIGGER queue_face_photo_deletion AFTER UPDATE OF photo_path OR DELETE ON supporter_profiles
  FOR EACH ROW EXECUTE FUNCTION queue_face_photo_deletion();

COMMIT;
