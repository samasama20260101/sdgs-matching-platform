// migrations/v2_45 の冒頭に書いた戻し方の SQL を、書いてあるとおりに取り出す
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// triggers: 退会・停止が失敗するようになったときの 3 行 / all: そのあとに流す、すべて消す SQL
export function undoSteps(): { triggers: string; all: string } {
  const head = readFileSync(join(process.cwd(), 'migrations/v2_45_recruitments.sql'), 'utf8').split('BEGIN;')[0]
  const lines = head.split('\n').map((l) => l.replace(/^--\s*/, ''))
  const triggers = lines.filter((l) => l.startsWith('DROP TRIGGER'))
  const from = lines.findIndex((l) => l.startsWith('DROP TABLE'))
  const to = lines.findIndex((l, i) => i > from && l.startsWith('DROP FUNCTION'))
  const end = lines.findIndex((l, i) => i >= to && l.endsWith(';'))
  if (triggers.length !== 3 || from < 0 || to < 0 || end < 0) throw new Error('v2_45 の戻し方が読めない')
  return { triggers: triggers.join('\n'), all: lines.slice(from, end + 1).join('\n') }
}
