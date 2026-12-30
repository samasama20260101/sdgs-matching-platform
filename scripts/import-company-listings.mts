// 相談の提案に出す会社の一覧の取り込み(#207)。directory-data(非公開)の data/company-listings/listings.json を company_listings に入れる。
//
//   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//     npx tsx scripts/import-company-listings.mts <path/to/listings.json> [--apply]
//
// - 既定はドライラン(DB を読んで、件数を出すだけ)。--apply で書き込む。migrations/v2_52 のあとに使える
// - 同じ一覧を何度流しても同じ結果。途中で止まったら、もう一度流す
// - 一覧から無くなった会社は、消さずに出さなくする。運営が掲載をやめた会社は戻さない(決まりは src/lib/domain/companyImport.ts)
// - 会社の名前と所在地は表示しない(このリポジトリは公開なので、ログを貼っても出ないようにする)
// - Staging で確認してから、本番は明示の OK を得て実行する(AGENTS.md の DB 変更ルール)
import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
// src の .ts は .mts から静的に名前で import できない(tsx が CommonJS として読むため)ので、動的に読む
const {companyListFile} = await import('../src/lib/domain/companyImport');
const {importCompanies} = await import('./companyImport');

const [path, ...flags] = process.argv.slice(2);
if (!path) throw new Error('usage: import-company-listings.mts <listings.json> [--apply]');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要');

const parsed = companyListFile.safeParse(JSON.parse(readFileSync(path, 'utf8')));
if (!parsed.success) {
    // どの行のどの項目かだけを出す(値は出さない)
    for (const issue of parsed.error.issues.slice(0, 20)) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`一覧の形が合わない(${parsed.error.issues.length} か所)。何も書き込んでいない`);
}
await importCompanies(createClient(url, key, {auth: {persistSession: false}}), parsed.data, flags.includes('--apply'), console.log);
