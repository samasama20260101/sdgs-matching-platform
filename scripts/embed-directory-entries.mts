// 掲載台帳の団体の相談の受け方の要約を埋め込みにして持つ(#148)。取り込み(import-directory-entries.mts)のあとに流す。
// 埋め込みは Cloudflare Workers AI(#198 の 5)。アプリは Worker の AI binding で、このスクリプトは REST で同じモデルを呼ぶ。
//
//   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... CLOUDFLARE_API_TOKEN=... \
//     npx tsx scripts/embed-directory-entries.mts --env staging [--apply]
//
// - 対象は民間の団体で、公開中・相談を受けている(YES)・要約がある行
// - 元の文(名前と要約)とモデルの指紋(consult_embedding_hash)が変わった行だけ作り直す。モデルを替えたら全件が作り直しになる
// - モデルは wrangler.jsonc の --env の vars の AI_EMBEDDING_MODEL(アプリの検索と同じモデルにそろえるため。環境変数で上書きできる)
// - Workers AI の REST: POST https://api.cloudflare.com/client/v4/accounts/{アカウント}/ai/run/{モデル}、本文 { text: [...] }(1 回 100 件まで)
//   トークン(CLOUDFLARE_API_TOKEN)は Workers AI の Read と Edit の権限があるもの。アカウントは CLOUDFLARE_ACCOUNT_ID、なければ wrangler.jsonc の account_id
//   トークンが要るのは --apply のときだけ(ドライランは Supabase だけを読む)
// - 既定はドライラン (件数だけ出す)。--apply で書き込む。Staging で確かめてから、本番は明示の OK を得て流す (AGENTS.md)
// - DB の列の次元(migrations/v2_23 の vector(1024))と合わない答えは書かずに止める
import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
// src の .ts は .mts から静的に名前で import できない (tsx が CommonJS として読むため) ので、動的に読む
const {EMBEDDING_BATCH_MAX, directoryEmbeddingText, embeddingFingerprint, readEmbeddingOutput, splitIntoBatches, unwrapWorkersAiRest} =
    await import('../src/lib/ai/embedding');
const {resolveEmbeddingModel} = await import('../src/lib/ai/config');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const envName = args[args.indexOf('--env') + 1];
if (!args.includes('--env') || !envName) throw new Error('usage: embed-directory-entries.mts --env <staging|production> [--apply]');

// wrangler.jsonc のコメントを外して読む(文字列の中の // は残す)
type WranglerConfig = {account_id?: string; env?: Record<string, {vars?: Record<string, string>}>};
function readWrangler(): WranglerConfig {
    const text = readFileSync('wrangler.jsonc', 'utf8');
    const json = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, str: string | undefined) => str ?? '');
    return JSON.parse(json.replace(/,(\s*[}\]])/g, '$1')) as WranglerConfig;
}

const wrangler = readWrangler();
const model = resolveEmbeddingModel({AI_EMBEDDING_MODEL: process.env.AI_EMBEDDING_MODEL || wrangler.env?.[envName]?.vars?.AI_EMBEDDING_MODEL});
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || wrangler.account_id;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
if (!model) throw new Error(`wrangler.jsonc の env.${envName}.vars の AI_EMBEDDING_MODEL が Workers AI のモデル(@cf/…)でない`);
if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY が必要');
// REST に要るもの。--apply のときは DB を読む前に確かめる
function restTarget(): {accountId: string; apiToken: string} {
    if (!accountId || !apiToken) throw new Error('CLOUDFLARE_API_TOKEN(Workers AI の Read と Edit)と、アカウント(CLOUDFLARE_ACCOUNT_ID か wrangler.jsonc の account_id)が必要');
    return {accountId, apiToken};
}
if (apply) restTarget();

type Row = {id: string; name: string; consult_summary: string; consult_embedding_hash: string | null};
const supabase = createClient(url, key, {auth: {persistSession: false}});

const rows: Row[] = [];
for (let from = 0; ; from += 1000) {
    const {data, error} = await supabase.from('directory_entries')
        .select('id, name, consult_summary, consult_embedding_hash')
        .eq('kind', 'ORGANIZATION').eq('visibility', 'PUBLIC').eq('accepts_consultation', 'YES').not('consult_summary', 'is', null)
        .order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
}

const textOf = (r: Row) => directoryEmbeddingText(r.name, r.consult_summary);
const hashes = new Map<string, string>();
for (const r of rows) hashes.set(r.id, await embeddingFingerprint(model, textOf(r)));
const todo = rows.filter((r) => r.consult_embedding_hash !== hashes.get(r.id));
console.log(`モデル ${model} / 対象 ${rows.length} 行 / 作り直す ${todo.length} 行`);
if (!apply) {
    console.log('ドライラン。書き込むには --apply を付ける');
    process.exit(0);
}

const rest = restTarget();
// モデルの名前(@cf/…/…)はそのまま道筋に入れる(Workers AI の REST の決まり)
const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(rest.accountId)}/ai/run/${model}`;
let done = 0;
for (const batch of splitIntoBatches(todo, EMBEDDING_BATCH_MAX)) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: {'content-type': 'application/json', authorization: `Bearer ${rest.apiToken}`},
        body: JSON.stringify({text: batch.map(textOf)}),
    });
    // 失敗の答えも同じ包みで来るので、HTTP の状態と合わせて中身の誤りを出す(トークンや本文は出さない)
    const body: unknown = await response.json().catch(() => null);
    const unwrapped = unwrapWorkersAiRest(body);
    if (!response.ok || !unwrapped.ok) throw new Error(`Workers AI HTTP ${response.status}: ${unwrapped.ok ? 'not ok' : unwrapped.reason}`);
    const read = readEmbeddingOutput(unwrapped.result, batch.length);
    if (!read.ok) throw new Error(`Workers AI の答えの形が違う: ${read.reason}`);
    for (const [j, r] of batch.entries()) {
        const {error} = await supabase.from('directory_entries')
            .update({consult_embedding: JSON.stringify(read.vectors[j]), consult_embedding_model: model, consult_embedding_hash: hashes.get(r.id)})
            .eq('id', r.id);
        if (error) throw error;
    }
    done += batch.length;
    console.log(`  ${done} / ${todo.length}`);
}
console.log('完了');
