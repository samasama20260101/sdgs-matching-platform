'use client'

// 入力に誤りがあるまま送ろうとしたとき、最初の誤りの欄まで画面を動かし、その欄を選んだ状態にする。
// 長い画面では、誤りの文が送るボタンから離れた所に出て、押しても何も起きないように見えるため。
// 誤りの欄は aria-invalid で見つける(TextField・SelectField などに error を渡すと付く)。選ぶ所のまとまり(radiogroup)では、まとまりの側に付ける
import { useCallback, useEffect, useRef, useState } from 'react'

const FIELDS = 'input, select, textarea'

export function goToFirstError(form: HTMLElement | null) {
  const wrong = form?.querySelector<HTMLElement>('[aria-invalid="true"]')
  if (!wrong) return
  wrong.scrollIntoView({ block: 'center' })
  // まとまりは、中の選択肢でなく全体を選ぶ(選択肢の 1 つを選ぶと、枠が付いて、もう答えたように見える)
  if (!wrong.matches(FIELDS)) wrong.tabIndex = -1
  wrong.focus({ preventScroll: true })
}

// formRef: 入力のまとまり / showErrors: 誤りを出すか / showFirstError: 誤りを出して、最初の欄へ動かす(直さずに押し直しても、もう一度動かす)
export function useFormErrors<T extends HTMLElement = HTMLDivElement>() {
  const formRef = useRef<T>(null)
  const [attempt, setAttempt] = useState(0)
  // 誤りの文と aria-invalid が画面に出てから探す
  useEffect(() => {
    if (attempt > 0) goToFirstError(formRef.current)
  }, [attempt])
  const showFirstError = useCallback(() => setAttempt((n) => n + 1), [])
  const clearErrors = useCallback(() => setAttempt(0), [])
  return { formRef, showErrors: attempt > 0, showFirstError, clearErrors }
}
