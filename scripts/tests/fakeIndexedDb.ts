// テスト用の IndexedDB の代わり。1 つの入れ物に 1 件だけ置く使い方(public/sw.js・src/lib/client/tappedNotice.ts)の分だけ
type Request = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void }

export function fakeIndexedDb(broken = false) {
  let value: unknown
  let made = false
  let open = 0
  const request = (run: () => unknown): Request => {
    const r: Request = {}
    queueMicrotask(() => { r.result = run(); r.onsuccess?.() })
    return r
  }
  const db = {
    createObjectStore: () => { made = true },
    close: () => { open-- },
    transaction: () => {
      if (!made) throw new Error('NotFoundError')
      const work: { oncomplete?: () => void; objectStore: () => object } = {
        objectStore: () => ({ put: (v: unknown) => request(() => { value = structuredClone(v) }), delete: () => request(() => { value = undefined }), get: () => request(() => structuredClone(value)) }),
      }
      setImmediate(() => work.oncomplete?.())
      return work
    },
  }
  return {
    note: () => value as { url: string; at?: number; tapped?: number } | null | undefined,
    unclosed: () => open,
    indexedDB: {
      open: () => {
        const r: Request = {}
        queueMicrotask(() => {
          if (broken) { r.error = new Error('quota'); return r.onerror?.() }
          open++
          r.result = db
          if (!made) r.onupgradeneeded?.()
          r.onsuccess?.()
        })
        return r
      },
    },
  }
}
