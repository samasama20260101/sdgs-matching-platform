'use client'

// ブラウザから API を呼ぶ唯一の入口。ログイン中なら Bearer を付ける(DB はブラウザから直接読まない。operations.md §7)
import { supabase } from '@/lib/supabase/client'
import { isConsentOutdatedCode } from '@/lib/domain/consents'
import { SUBMISSION_HEADER } from '@/lib/domain/submission'

// 画面を開いているあいだに規約が変わったとき、SessionProvider がこれを受けて /api/me を読み直し、同意の画面を出す
export const CONSENT_OUTDATED_EVENT = 'samasama:consent-outdated'

export class ApiError extends Error {
  constructor(public status: number, public code: string | undefined, message: string) {
    super(message)
  }
}

export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

// submissionId: 同じ送信を 2 回受けないための印(useSubmission が作る)
export async function apiFetch<T>(path: string, { json, submissionId, ...init }: RequestInit & { json?: unknown; submissionId?: string } = {}): Promise<T> {
  const token = await accessToken()
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (submissionId) headers.set(SUBMISSION_HEADER, submissionId)
  let body = init.body
  if (json !== undefined) {
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify(json)
  }
  const response = await fetch(path, { ...init, headers, body })
  const text = await response.text()
  const data = text ? (JSON.parse(text) as unknown) : null
  if (!response.ok) {
    const err = (data ?? {}) as { error?: string; code?: string }
    if (isConsentOutdatedCode(err.code)) window.dispatchEvent(new Event(CONSENT_OUTDATED_EVENT))
    throw new ApiError(response.status, err.code, err.error ?? `HTTP ${response.status}`)
  }
  return data as T
}

// 見てよい人にだけ返す画像(個人の支え手の顔写真)を読む。<img> の src では Bearer を付けられないので、ここで読んで画面の中だけのアドレスにする。
// 見られない・載せていないときは null。使い終わったら URL.revokeObjectURL で捨てる(usePrivateImages)
export async function fetchPrivateImage(path: string, signal?: AbortSignal): Promise<string | null> {
  const token = await accessToken()
  const response = await fetch(path, { cache: 'no-store', signal, headers: token ? { Authorization: `Bearer ${token}` } : {} })
  if (response.status === 404) return null
  if (!response.ok) throw new ApiError(response.status, undefined, `HTTP ${response.status}`)
  return URL.createObjectURL(await response.blob())
}
