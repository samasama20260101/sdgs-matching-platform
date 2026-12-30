// つなぎ先の取り込み(v2.0 #72。元は directory-data の app-integration、2026-10-15 の案)。
// directory-data の out/export/directory_entries.jsonl を directory_entries に冪等に取り込む。
//
//   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//     npx tsx scripts/import-directory-entries.mts <path/to/directory_entries.jsonl> [--apply]
//
// - 既定はドライラン (件数と差分を出すだけ)。--apply で書き込む
// - entry_key で upsert する。掲載停止 (visibility = HIDDEN) や claim の状態は取り込みで上書きしない
// - 支援団体と結んだ行 (claim_status = CLAIMED、#140) は、承認のときに登録の内容に合わせた列
//   (名前・法人番号・活動地域。src/lib/domain/directoryClaim.ts の CLAIM_PRESERVED_COLUMNS) を出典の値で戻さない
// - 公開できない行 (publishable = false: 出典で確認できなかった行・名寄せで組の key でなくなった行の墓標) は取り込まない。
//   ただし前の取り込みで入っている行が公開できなくなったときは、相談の受け方を UNKNOWN に戻し、取り下げ (visibility = WITHDRAWN) にする。
//   また公開できるようになれば PUBLIC に戻す。掲載停止 (HIDDEN) と支援団体と結んだ行 (CLAIMED) は取り下げない
//   (決まりは src/lib/domain/directoryImport.ts の visibilityAfterImport。#193。前は UNKNOWN に戻すだけで、
//   相談の受け方を見ずに引く窓口の行が提案の候補に残っていた)。WITHDRAWN は migrations/v2_24 のあとに使える
// - 今回の取り込みに無い既存行は消さずに件数だけ報告する (削除は人が判断する)
// - Staging で確認してから、本番は明示の OK を得て実行する (AGENTS.md の DB 変更ルール)
import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
// src の .ts は .mts から静的に名前で import できない (tsx が CommonJS として読むため) ので、動的に読む
const {CLAIM_PRESERVED_COLUMNS} = await import('../src/lib/domain/directoryClaim');
const {visibilityAfterImport} = await import('../src/lib/domain/directoryImport');

type ImportRow = Record<string, unknown> & {entry_key: string; publishable: boolean};

const [path, ...flags] = process.argv.slice(2);
if (!path) throw new Error('usage: import-directory-entries.ts <directory_entries.jsonl> [--apply]');
const apply = flags.includes('--apply');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要');

const rows = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as ImportRow);
const publishable = rows.filter((r) => r.publishable);
const supabase = createClient(url, key, {auth: {persistSession: false}});

type ExistingRow = {entry_key: string; visibility: string; claim_status: string} & Record<(typeof CLAIM_PRESERVED_COLUMNS)[number], unknown>;
const existing = new Map<string, ExistingRow>();
for (let from = 0; ; from += 1000) {
    const {data, error} = await supabase.from('directory_entries').select(['entry_key', 'visibility', 'claim_status', ...CLAIM_PRESERVED_COLUMNS].join(', ')).order('entry_key').range(from, from + 999);
    if (error) throw error;
    const page = data as unknown as ExistingRow[];
    for (const r of page) existing.set(r.entry_key, r);
    if (page.length < 1000) break;
}

// 人が決めた状態 (掲載停止・claim) と、支援団体と結んだ行の登録の内容は、取り込みで戻さない
let keptClaimed = 0;
// 相談の受け方 (v2_16) を調べていない行は、書き出しが null を入れてくることがある。DB の既定値 (UNKNOWN・空) に読み替える
const CONSULT_DEFAULTS: Record<string, unknown> = {
    accepts_consultation: 'UNKNOWN', consult_fee: 'UNKNOWN', consult_evidence: [],
    consult_indicators: [], consult_targets: [], consult_subjects: [], consult_channels: [], consult_languages: [],
};
const withConsultDefaults = (r: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null && k in CONSULT_DEFAULTS ? CONSULT_DEFAULTS[k] : v]));

const payload = publishable.map(({publishable: _p, ...raw}) => {
    const r = withConsultDefaults(raw) as typeof raw;
    const current = existing.get(r.entry_key);
    if (!current) return {...r, imported_at: new Date().toISOString()};
    const claimed = current.claim_status === 'CLAIMED' ? Object.fromEntries(CLAIM_PRESERVED_COLUMNS.map((c) => [c, current[c]])) : {};
    if (current.claim_status === 'CLAIMED') keptClaimed += 1;
    return {...r, ...claimed, claim_status: current.claim_status, imported_at: new Date().toISOString()};
});
// 取り下げてあった行で、また公開できるようになったもの。upsert の行に visibility を混ぜると、ほかの行の visibility が
// 空で上書きされる (配列の upsert は全行の列の和で送る) ので、upsert のあとに別に戻す
const restored = publishable.filter((r) => {
    const current = existing.get(r.entry_key);
    return !!current && visibilityAfterImport({visibility: current.visibility, claimStatus: current.claim_status}, true) === 'PUBLIC';
}).map((r) => r.entry_key);
const incoming = new Set(payload.map((r) => r.entry_key));
// 前に取り込んだ行で、今回の書き出しでは公開できないもの (相談を受けている根拠が取れなくなった団体・名寄せの墓標など)
const demotedRows = rows.filter((r) => !r.publishable && existing.has(r.entry_key));
const demoted = demotedRows.map((r) => r.entry_key);
const demotedSet = new Set(demoted);
// そのうち取り下げる行 (掲載停止・支援団体と結んだ行・取り下げ済みの行を除く)
const withdrawn = demotedRows.filter((r) => {
    const current = existing.get(r.entry_key)!;
    return visibilityAfterImport({visibility: current.visibility, claimStatus: current.claim_status}, false) === 'WITHDRAWN';
}).map((r) => r.entry_key);
const added = payload.filter((r) => !existing.has(r.entry_key)).length;
const missing = [...existing.keys()].filter((k) => !incoming.has(k) && !demotedSet.has(k)).length;
console.log(`入力 ${rows.length} 行 / 公開可 ${publishable.length} / 新規 ${added} / 更新 ${publishable.length - added} (うち支援団体と結んだ行 ${keptClaimed} は名前・活動地域を残す・取り下げから戻す ${restored.length}) / 公開できなくなった既存行 ${demoted.length} (相談の受け方を UNKNOWN に戻す。うち新たに取り下げる ${withdrawn.length}) / 今回の書き出しに無い既存行 ${missing} (削除しない)`);

if (!apply) {
    console.log('ドライラン。書き込むには --apply を付ける');
    process.exit(0);
}
for (let i = 0; i < payload.length; i += 500) {
    const {error} = await supabase.from('directory_entries').upsert(payload.slice(i, i + 500), {onConflict: 'entry_key'});
    if (error) throw error;
    console.log(`  ${Math.min(i + 500, payload.length)} / ${payload.length}`);
}
for (let i = 0; i < demoted.length; i += 500) {
    const {error} = await supabase.from('directory_entries')
        .update({accepts_consultation: 'UNKNOWN', consult_status: null, consult_summary: null, consult_channels: [], consult_indicators: [], consult_targets: [], consult_subjects: [], consult_evidence: []})
        .in('entry_key', demoted.slice(i, i + 500));
    if (error) throw error;
}
if (demoted.length) console.log(`  公開できなくなった ${demoted.length} 行を UNKNOWN に戻した`);
for (let i = 0; i < withdrawn.length; i += 500) {
    const {error} = await supabase.from('directory_entries').update({visibility: 'WITHDRAWN'}).in('entry_key', withdrawn.slice(i, i + 500)).eq('visibility', 'PUBLIC').neq('claim_status', 'CLAIMED');
    if (error) throw error;
}
if (withdrawn.length) console.log(`  ${withdrawn.length} 行を取り下げた (WITHDRAWN)`);
for (let i = 0; i < restored.length; i += 500) {
    const {error} = await supabase.from('directory_entries').update({visibility: 'PUBLIC'}).in('entry_key', restored.slice(i, i + 500)).eq('visibility', 'WITHDRAWN');
    if (error) throw error;
}
if (restored.length) console.log(`  取り下げてあった ${restored.length} 行を公開に戻した`);
console.log('完了');
