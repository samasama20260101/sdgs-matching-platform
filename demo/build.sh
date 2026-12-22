#!/usr/bin/env bash
# 見本版(#219)をビルドする。手元で触るときも CI も同じ物を使う。
#   bash demo/build.sh && npx wrangler dev -c wrangler.demo.jsonc
set -euo pipefail
cd "$(dirname "$0")/.."

# 値はすべて見本。本物の URL や鍵を入れない(ブラウザ向けの値はビルドのときに画面へ埋め込まれる)
export NEXT_PUBLIC_SUPABASE_URL="https://samasama-app-demo.samasama.workers.dev"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="sample"
export SUPABASE_SERVICE_ROLE_KEY="sample"
export NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED="true"
export NEXT_PUBLIC_LINE_LOGIN_ENABLED="true"
export NEXT_TELEMETRY_DISABLED="1"

npx opennextjs-cloudflare build -c wrangler.demo.jsonc
npx esbuild demo/client.ts --bundle --minify --target=es2022 --outfile=.open-next/assets/demo.js
