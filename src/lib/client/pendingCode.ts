'use client'

// メールのコードを待っている状態を、この端末に置く・読む・消す。決まりは src/lib/domain/pendingCode.ts
//   - localStorage に置く。iPhone のホーム画面から開いたアプリは、メールを見ているあいだに終了されると sessionStorage が消え、
//     戻ったときにアドレスの入力からやり直しになる(iOS 26.4・27.2 で確かめた)
import { parsePendingCode, PENDING_CODE_KEY, type PendingCode } from '@/lib/domain/pendingCode'

export function savePendingCode(pending: PendingCode) {
  try {
    window.localStorage.setItem(PENDING_CODE_KEY, JSON.stringify(pending))
  } catch {
    // 置けない端末では、読み直すとアドレスの入力からになる
  }
}

export function clearPendingCode() {
  try {
    window.localStorage.removeItem(PENDING_CODE_KEY)
  } catch {
    // 使えない端末では、そもそも置けていない
  }
}

// 期限が過ぎたもの・壊れたものは消す
export function readPendingCode(): PendingCode | null {
  try {
    const pending = parsePendingCode(window.localStorage.getItem(PENDING_CODE_KEY), Date.now())
    if (!pending) clearPendingCode()
    return pending
  } catch {
    return null
  }
}
