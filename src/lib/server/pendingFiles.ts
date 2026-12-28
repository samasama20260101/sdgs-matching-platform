import 'server-only'

// Storage から消すと決まったファイルの控え(DB の pending_file_deletions。v2_28・v2_43)。
// 控えに入れるのは DB の側(退会の関数・顔写真の trigger)。ここでは、消せたものを控えから外す。消せなければ控えが残り、毎日の処理が消し直す
import { supabaseAdmin } from '@/lib/supabase/server'

const TABLE = 'pending_file_deletions'

// 置く前に控えに入れておく。置いている途中で止まっても、1 時間たてば毎日の処理が消す
export async function reserveFile(bucket: string, path: string): Promise<boolean> {
  const { error } = await supabaseAdmin.from(TABLE).insert({ bucket, path, delete_after: new Date(Date.now() + 3_600_000).toISOString() })
  if (error) console.error('[pendingFiles] reserve:', error.code)
  return !error
}

async function deleteFiles(bucket: string, paths: string[]): Promise<boolean> {
  const { error } = await supabaseAdmin.storage.from(bucket).remove(paths)
  if (error) {
    console.error('[withdraw] file delete:', bucket, error.message)
    return false
  }
  const { error: doneError } = await supabaseAdmin.from(TABLE).delete().eq('bucket', bucket).in('path', paths)
  if (doneError) throw doneError
  return true
}

// 控えに入っているファイルを 1 つ、いま消す
export async function removeFileNow(bucket: string, path: string): Promise<void> {
  await deleteFiles(bucket, [path]).catch((e: unknown) => console.error('[pendingFiles] remove:', e))
}

// 退会で消すと決まったファイル(閉じた団体の写真・v1 の災害の相談の写真・顔写真)と、消し残したものを消す。1 回に 100 件まで
export async function removePendingFiles(): Promise<number> {
  const { data, error } = await supabaseAdmin.from(TABLE).select('bucket, path').lte('delete_after', new Date().toISOString()).order('created_at', { ascending: true }).limit(100)
  if (error) throw error
  let removed = 0
  for (const bucket of new Set((data ?? []).map((f) => f.bucket as string))) {
    const paths = (data ?? []).filter((f) => f.bucket === bucket).map((f) => f.path as string)
    if (await deleteFiles(bucket, paths)) removed += paths.length
  }
  return removed
}
