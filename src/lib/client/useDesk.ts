'use client'

// パソコン向けの横並びにする幅か。globals.css の --breakpoint-desk と同じ値にする。
// 見た目の切り替えは desk: で書き、押したときの動きが変わるとき(一覧の横に中身を出すか、画面を移るか)だけこれを使う
import { useSyncExternalStore } from 'react'

const QUERY = '(min-width: 67.5rem)'

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export function useDesk(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false)
}
