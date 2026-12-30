# 開発・運用の手引き

更新: 2026-10-30(10/26 に環境構築・技術構成・API 設計・DB アクセス・メンテナンスモードの 5 本をまとめ、10/30 に点検した。以前の版は git 履歴にある)

サービスの中身は `docs/service_specification.md`、作業ルールの要点は `AGENTS.md` を見てください。

---

## 1. 最初に守ること

- **開発環境と本番環境は分かれている。** 普段の作業は `dev` ブランチ + Staging の Supabase で行う。
- **本番の Supabase を変える操作(SQL・データ更新・RLS・Auth・環境変数)は、代表者の明示の許可なしに行わない。** 読み取り専用の確認でも、相談内容や個人情報に触れうるので慎重に。
- **DB の変更は `migrations/` に SQL として残し、Staging で確かめてから本番を検討する。**
- 秘密情報(`.env.local`、キー、パスワード)は Git・チャットに貼らない。

権限の段階:

| 段階 | できること | 渡してよいもの |
|---|---|---|
| 通常の開発者 | GitHub、Staging の確認 | Staging 用の `.env.local` |
| 本番の参照者 | 本番 DB の SELECT、Vercel・GitHub の確認 | 本番の読み取り専用の接続情報 |
| 本番の作業者 | 承認済みの SQL、環境変数の変更 | 必要最小限の本番権限 |

本番の `service_role` キーは開発者の PC に入れない。

## 2. 環境

| 項目 | Staging(開発) | Production(本番) |
|---|---|---|
| Git ブランチ | `dev` | `main` |
| Supabase ref | `fzawgdmqewmwdqjsqjwt` | `vxcoivgulfkpblqrawif` |
| Vercel URL | https://sdgs-matching-platform-git-dev-samasama.vercel.app | https://app.samasama.site |
| メール確認 | オフ | オン |
| メール送信 | できない(SMTP 未設定) | できる |
| 入口のパスワード | あり(`DEV_PASSWORD`、`/dev-login`) | なし |

- 本番の作業や読み取りの直前に、Supabase の画面で project ref を必ず確かめる。
- Vercel のチームは `samasama`、プロジェクトは `sdgs-matching-platform`。関数のリージョンは東京(`hnd1`)。
- GitHub: https://github.com/samasama20260101/sdgs-matching-platform

### 2.1 技術構成

| 項目 | 内容 |
|---|---|
| フレームワーク | Next.js 16(App Router)、React 19、TypeScript |
| 多言語 | next-intl(`src/i18n/`、`messages/<言語>/*.json`) |
| DB・認証・保存場所 | Supabase(PostgreSQL・GoTrue・Storage) |
| ホスティング | Vercel Pro |
| AI | `src/lib/ai/client.ts` が唯一の入口。提供元は Anthropic(Claude Haiku の系統の最新。#198)だけ。埋め込みは Cloudflare Workers AI(`@cf/baai/bge-m3`、Worker の AI binding。#198 の 5)。本番(main、Vercel)は v1 のまま Gemini `gemini-2.5-flash` |
| 見た目 | Tailwind CSS 4、Radix UI |
| アクセス解析 | Google Analytics(`G-8S5GP8P7EZ`)。入口と紹介の画面だけで動く(#187。送る画面の一覧は `src/lib/domain/analytics.ts`、読み込みと停止は `src/lib/client/analytics.ts`) |
| 郵便番号 | zipcloud → 見つからなければ HeartRails Geo API(`/api/zipcode`) |

### 2.1.1 Cloudflare Workers(v2.0 で載せ替え中、#72)

| 項目 | 内容 |
|---|---|
| アカウント | samasama 名義(`wrangler.jsonc` の `account_id`) |
| Worker | `samasama-app-staging`(dev)/ `samasama-app-production`(main) |
| 仕組み | OpenNext(`@opennextjs/cloudflare`)が `.open-next/worker.js` を作り、`worker/index.ts` がそれを包んで Cron Triggers を足す |
| 毎日の自動処理 | `wrangler.jsonc` の `triggers.crons`(JST 2:00・8:00 と、8:00〜20:00 の毎時。§9)→ `worker/index.ts` の `CRON_ROUTES` → `/api/cron/*` を `CRON_SECRET` 付きで内部から呼ぶ |
| 写真の変換 | Images binding(`IMAGES`)。Workers の外では sharp(`src/lib/images/reencode.ts`) |
| 埋め込み | Workers AI binding(`AI`、`@cf/baai/bge-m3`。#198 の 5)。鍵は要らない。Workers の外(Vercel・手元の `next dev`)では使わず、提案の候補は指標の重なりだけで引く。掲載台帳の行は §5.4 |
| デプロイ | `.github/workflows/deploy-cloudflare.yml`。dev への push で Staging、main への push で本番。リポジトリの変数 `CF_STAGING_DEPLOY` / `CF_PRODUCTION_DEPLOY` が `true` のときだけ動く(本番は切り替えの日まで止めておく) |
| 秘密の値 | Worker の Secret(`npx wrangler secret put <名前> --env staging`)。GitHub には `CLOUDFLARE_API_TOKEN` と `DISCORD_DEPLOY_WEBHOOK_URL` だけ |
| `CLOUDFLARE_API_TOKEN` | 岡本さんのユーザーの API トークン「samasama GitHub Actions deploy (sdgs-matching-platform)」(2026-11-05、テンプレート Edit Cloudflare Workers、samasama のアカウントだけ、期限なし)。アカウントの API トークンは Super Administrator しか作れないため。岡本さんが抜けるときは、代表がアカウントの API トークンを作って入れ替える |
| 公開してよい値 | GitHub の Environment「staging」「production」の変数 `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_ANON_KEY`・`NEXT_PUBLIC_TURNSTILE_SITE_KEY`・`NEXT_PUBLIC_GOOGLE_CLIENT_ID`(ビルド時に焼き込まれる) |

手元で Workers のとおりに動かす: `.dev.vars` に Staging の値を入れて `npm run build:cf && npx wrangler dev --env staging`(cron は `--test-scheduled` を付けて `/__scheduled?cron=0+17+*+*+*`)。

**手元でビルドしたものをデプロイしない。** OpenNext は `.env`・`.env.local` などの中身を Worker のコード(`.open-next/cloudflare/next-env.mjs`)に焼き込むので、手元の `.env.local` の秘密キーが Worker に入る。デプロイは GitHub Actions に任せる。どうしても手元から出すときは、`.env` のない作業ツリー(`git worktree add --detach <場所> origin/dev`)で `npm ci` してビルドし、`next-env.mjs` が空(`export const production = {};`)なのを見てから `npx opennextjs-cloudflare deploy --env staging`。

| Staging(Workers) | 値 |
|---|---|
| URL | https://samasama-app-staging.samasama.workers.dev(入口パスワードあり) |
| 入口パスワード | Vercel の Staging とは別の値。作った人の手元の `.env.workers-staging.local`(コミットしない)にある |
| Worker の Secret | `SUPABASE_SERVICE_ROLE_KEY`・`DEV_PASSWORD`・`CRON_SECRET`・`DISCORD_OPS_WEBHOOK_URL`・`DISCORD_OPS_APPLICATION_WEBHOOK_URL`(2026-11-05)。AI の鍵(`OPENAI_API_KEY`・`XAI_API_KEY`)は 2026-11-09 に入れた。#198 で `ANTHROPIC_API_KEY` が要る。`OPENAI_API_KEY`・`XAI_API_KEY` は使わなくなる(埋め込みは Workers AI の binding で鍵は要らない。Secret から外すのは #198 の 8 の後片付け)。AI のモデルの系統と考える量は `wrangler.jsonc` の vars |

### 2.2 環境変数

| 変数 | 用途 |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase の URL と公開キー(`sb_publishable_` 形式) |
| `SUPABASE_SERVICE_ROLE_KEY` | サーバー用の秘密キー(`sb_secret_` 形式)。Vercel では Secret |
| `ANTHROPIC_API_KEY` | AI の鍵(Anthropic。#198 で提供元を Anthropic だけにした)。Workers では Secret。ない場合、相談は分類されずに機微として届き(`AI_UNAVAILABLE`、#133)、提案は決まりの並び・訳は 502・解決の要約は残らない・お知らせの下書きは手で書く |
| `AI_ANTHROPIC_MODEL_FAMILY` | モデルの系統(`haiku` など。既定 `haiku`)。版は書かず、Models API(`GET /v1/models`)からその系統の使える(active)最新を選び、isolate の中で 1 時間持つ。読めないときだけ既定の版(`claude-haiku-5-5`。`src/lib/ai/config.ts` の `FALLBACK_MODELS`)で、5 分後に読み直す。答えたモデルの版は分類の記録・訳・解決の要約の行と、Workers Logs の `[ai]` の行に残る |
| `AI_ANTHROPIC_SUGGEST_MODEL_FAMILY` | 支援団体の提案を選ぶところだけのモデルの系統(Workers では `sonnet`。2026-12-23、#193)。書かなければ `AI_ANTHROPIC_MODEL_FAMILY`。版の選び方は同じで、読めないときの既定の版は `claude-sonnet-5-6`。費用は提案 1 回 約 0.02 USD(haiku は約 0.0014 USD。2026-12-23 の試験の平均と料金表から) |
| `AI_ANTHROPIC_EFFORT` | 考える量(`low`・`medium`・`high`・`xhigh`・`max`。`none` は考えない)。書かなければ送らずモデルの既定(Haiku 5.5 は medium)。Workers では `wrangler.jsonc` の vars に `low`(2026-12-10)。提案だけはコードで `medium` にしている(`src/lib/server/suggestions.ts` の `SUGGEST_EFFORT`。2026-12-15、#193)。`none` が効くのは `haiku` だけで、`sonnet` で動く提案には効かない |
| `AI_EMBEDDING_MODEL` と バインディング `AI` | 埋め込み(支援団体の提案の候補を相談の意味で引く、#148)。Cloudflare Workers AI の `@cf/baai/bge-m3`(1024 次元、#198 の 5)を Worker の AI binding で呼ぶので鍵は要らない。モデルは `wrangler.jsonc` の vars で、掲載台帳の行に保存したモデル(`consult_embedding_model`)と DB の列の次元(`migrations/v2_23` の `vector(1024)`)に合わせる。替えるときは §5.4 で全件を作り直してから。どちらかがない・Workers AI のモデル(`@cf/…`)でない・失敗・時間切れ(8 秒)のときは指標の重なりだけで候補を引く |
| `CRON_SECRET` | cron の認証。未設定なら cron は必ず断る |
| `DISCORD_OPS_WEBHOOK_URL` | 運営への知らせのうち相談のこと(新しい相談・つなぎ先の同意・申し出のない相談)。Discord の「新着sos」の Webhook。番号・主体・印・分野・選んだもの・入口・言語・国と、運営の相談の画面(`/admin/cases/<id>`)へのリンクを載せる。本文・呼び名・都道府県より細かい地域は載せず、機微と18歳未満の相談は選んだものも載せない(`src/lib/server/opsNotifyFormat.ts`)。リンクの先頭は `APP_ORIGIN`。本番以外は先頭に `[Staging]` が付く。未設定なら送らない。断られたとき(429・5xx)と通信の失敗は 2 回まで送り直し(20 秒以内。`src/lib/domain/webhookRetry.ts`。同じ知らせが 2 つ届くことがある)、それでも届かなければ Workers Logs に `[opsNotify] 届けられませんでした <種類> <状態コード>` が残る。つなぎ先の同意は、知らせが届かなくても、運営の画面の「団体に伝える相談」(`/admin/referrals`)に、伝えたと記録するまで残る |
| `DISCORD_OPS_APPLICATION_WEBHOOK_URL` | 団体の申し込みの知らせ(団体名・種類・地域と、審査の画面のその団体へのリンク `/admin/vetting#ORG-…`)。Discord の「サポーター申請」の Webhook。未設定なら `DISCORD_OPS_WEBHOOK_URL` に流す |
| `NOTIFY_FROM_EMAIL` と バインディング `EMAIL` | 利用者への知らせのメール(本人がオンにしたときだけ。件名と本文に中身を書かない)。支援団体への知らせは、団体の連絡先のメール(`organizations.contact_email`)にも送る(#229。支えられる団体だけ・やりとりの 1 通ごとは送らない。`src/lib/server/organizationContact.ts`)。Cloudflare Email Sending の `send_email` バインディングで送るので鍵は要らない(2026-11-26 に Resend から移した、#166)。差出人は `wrangler.jsonc` の vars(`明日もsamasama <no-reply@samasama.site>`)で、バインディングも同じアドレスに限定している。どちらかがなければ送らない。送れるのは取引のメールだけ(Cloudflare の規約でお知らせの一斉配信は不可)。Workers Paid に月 3,000 通まで込み(アカウント単位、超えると 1,000 通 0.35 USD) |
| `BULK_MAIL_TEST_TO`(本番のほか) | まとめて送るメール(返事のリマインド・お知らせのメール・合う相談のメール、#241)を、本番でない環境で送ってよい宛先。カンマ区切りで、`+` の別名は同じ人とみなす。**入れなければ、本番のほかではだれにも送らない**(Staging の DB に実在の人のアドレスがあっても届かない)。本番(`APP_ENV=production`)では見ない。Secret で入れ、値をリポジトリに書かない |
| `APP_ORIGIN` | アプリの URL(既定 https://app.samasama.site)。知らせのメールのリンクと、共有したときの画像(`og:image`)などの住所に使う。後者は `src/lib/appOrigin.ts` を通し、https でない値は使わない |
| `COORDINATOR_APPLICATIONS_OPEN` | `true` のときだけ、コーディネーターの新しい申し込みを受け付ける(#212。既定は閉じている)。Staging は `wrangler.jsonc` の vars で `true`、本番は開くときに Secret で入れる(§5.3.1) |
| `COORDINATOR_TERMS_VERSION`・`COORDINATOR_TERMS_URL` | コーディネーターのサービス利用約款の版と、約款を読めるページ(https のみ)。両方そろわないと、新しい申し込みも本契約の申し込みも受けない。Staging は `wrangler.jsonc` の vars に試しの値(アプリ自身のページ)、本番は約款が確定したら Secret で入れる(§5.3.1) |
| `RECRUITMENTS_OPEN` | `true` のときだけ、手伝いの募集と応募(#242)の画面と API を開ける。無ければ閉じている。Staging は `wrangler.jsonc` の vars で `true`、本番は開くときに Secret で入れる(§5.9) |
| `CASE_OUTCOME_OPEN` | `true` のときだけ、相談者が解決のときか解決のあとに「講じた対策とその後の経過」を書ける。無ければ閉じている。Staging は `wrangler.jsonc` の vars で `true`、本番は**規約の改定のあとに** Secret で入れる(§5.11) |
| `COMPANY_LISTINGS_ENABLED` | `true` のときだけ、会社に頼めば片付く相談の提案に会社を添える(#207)。種類を選ぶ AI の呼び出しと、運営の「会社の一覧」も同じ値で動く。無ければ、画面・API・AI の呼び出しは会社のなかったときと同じ。Staging は `wrangler.jsonc` の vars で `true`、本番は一覧を取り込んだあとに Secret で入れる(§5.12) |
| `WEB_PUSH_VAPID_PUBLIC_KEY`・`WEB_PUSH_VAPID_PRIVATE_KEY`・`WEB_PUSH_VAPID_SUBJECT` | スマホへの通知(Web Push)の鍵の 1 組と、ブラウザの会社がこちらに連絡するときの宛先(お問い合わせのページの URL)。3 つとも Worker の Secret。3 つが正しい形でそろった環境でだけ機能が動き、「マイページ」の行が出て、ホーム画面から開いたときの動き(manifest の `display`)が変わる。無ければ、どれも変わらない(§5.10) |
| `REQUIRE_MFA_FOR_SENSITIVE` | `false` にすると、団体のメンバーが機微な相談を見るときの2段階認証を外す(既定は要る) |
| `NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED` | `true` で「Google で続ける」を出す(Supabase に Google の設定が要る)。Workers では GitHub の Environment の変数で渡す(Staging は 2026-11-10 から `true`、本番は未設定)。Google の設定は `ops/supabase-auth/staging` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google の OAuth クライアントの ID(#183。公開してよい値)。入れると、Google の公式のボタンで自分のドメインの画面からログインし、Google の画面に Supabase のドメインが出ない。なければ今までの方式(Supabase の画面を通る)のまま。上のスイッチが `true` のときだけ使う。Workers では GitHub の Environment の変数で渡す。**Google の側の登録が先**(§2.4) |
| `NEXT_PUBLIC_LINE_LOGIN_ENABLED` | `true` で「LINEでログイン」を出す(#181)。出すのは日本からの接続・日本語の画面・前に LINE で入った端末だけ(`src/lib/domain/lineLogin.ts`)。Workers では GitHub の Environment の変数で渡す(Staging は 2026-12-08 から `true`、本番は規約の改定と一緒)。その環境の Supabase に `custom:line`(`ops/supabase-auth/line-provider.mjs`)と `enable_manual_linking` が要る |
| `LINE_LOGIN_CHANNEL_ID` / `LINE_LOGIN_CHANNEL_SECRET` | 退会と「LINE との連携を解除する」のときに LINE に入り直してもらい、権限を取り消すためのチャネル(LINE ログイン開発ガイドラインの必須事項)。ID は `wrangler.jsonc` の vars、シークレットは Worker の Secret。Supabase の `custom:line` と同じチャネルを使う。チャネルは環境ごとに分ける(Staging は「明日もsamasama 開発用」2013064961、本番は「明日もsamasama」2013448738。どちらもプロバイダー samasama の中。コールバック URL は、その環境の Supabase の `/auth/v1/callback` とアプリの `/auth/line`)。どちらかがなければ LINE は使わない扱い |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | ボットよけ(Cloudflare Turnstile、#225)の画面の鍵。公開してよい値で、ビルドのときに焼き込まれる。Workers では GitHub の Environment の変数で渡す。なければ画面は何もしない(スクリプトも読まない)。入れる順番は §2.3 |
| `TURNSTILE_SECRET_KEY` | 同じ部品の秘密の鍵。Worker の Secret。お問い合わせ(ログインしていない人)で、サーバーが Cloudflare に確かめるのに使う(`src/lib/server/turnstile.ts`)。なければ確かめずに通す。ログインのコードの送信は Supabase Auth が確かめるので、Supabase にも同じ値を入れる(§2.3) |
| `DEV_PASSWORD` | Staging の入口パスワード。**本番には設定しない** |
| `MAINTENANCE_MODE` / `MAINTENANCE_BYPASS_TOKEN` | メンテナンスモード(§6) |
| `APP_ENV` / `VERCEL_ENV` | 動いている環境。Workers は `wrangler.jsonc` の vars `APP_ENV`、Vercel は自動の `VERCEL_ENV`。本番のときだけ 1 日の相談登録上限が効く(`src/lib/deployEnv.ts`) |

- 環境変数を変えたら再デプロイしないと効かない。`NEXT_PUBLIC_` で始まるものはビルド時に埋め込まれる。
- GitHub Actions の秘密: `DISCORD_DEPLOY_WEBHOOK_URL`(デプロイ通知)。

### 2.3 ボットよけ(Cloudflare Turnstile、#225)

| 守る所 | 確かめる場所 | Cloudflare に聞けないとき |
|---|---|---|
| ログインのコードの送信(メール・SMS) | Supabase Auth(`[auth.captcha]`)。アプリの API は通らない | Auth が断る。画面に「もう一度試す」と、ほかのログインの方法・お問い合わせを出す |
| お問い合わせ(ログインしていない人) | `/api/contact`。同じ端末から 10 分に 5 回・全体で 1 日 200 回の上限も付く | 通す(回数の上限で守る)。印がない人(広告よけなどで部品が動かない端末)は、全体で 1 日 20 件の別枠と端末ごとの上限で受け、運営への知らせに「ボットの確認なし」と書く |

判定の決まりは `src/lib/domain/turnstile.ts`、画面の部品は `src/components/app/Turnstile.tsx`。ログインした人のお問い合わせと、相談を届けるときには出さない。

**入れる順番(環境ごと)。画面が先、断る側があと。** 逆にすると、印を送れない画面のまま断るので、だれもコードを受け取れない。

1. Cloudflare(samasama のアカウント)の Turnstile で部品を作る。モードは Managed、Region は Rest of World、Pre-clearance は使わない(使うと Cookie が付く)。部品は環境ごとに分ける
   - Staging のホスト名: `samasama-app-staging.samasama.workers.dev`・`sdgs-matching-platform-git-dev-samasama.vercel.app`・`localhost`
   - 本番のホスト名: `app.samasama.site` だけ(`localhost` は入れない)
2. サイトキーを GitHub の Environment(`staging` / `production`)の変数 `NEXT_PUBLIC_TURNSTILE_SITE_KEY` に入れ、デプロイし直す。Staging の DB を使うほかの画面(Vercel の Staging の環境変数、手元の `.env.local`)にも入れる。入れない画面は、4 のあとメールと SMS でログインできない
3. 画面を開いてログインのコードを送り、`/auth/v1/otp` への送信に `gotrue_meta_security.captcha_token` が入っていることを、ブラウザの開発者ツールで見る。見えたら `npx wrangler secret put TURNSTILE_SECRET_KEY --env <環境>` を入れ、ログインしていない状態でお問い合わせが動くのを見る
4. Supabase Auth に入れる。Staging は `ops/supabase-auth/staging` の `[auth.captcha]` を `enabled = true` にし、`TURNSTILE_SECRET_KEY` とほかの `env()` をすべて環境変数で渡して push する(先に `config diff` で、変わるのが captcha だけなのを見る)
5. 確かめる: メールと SMS のコードが届く。Google と LINE で入れる。`captcha_token` なしで `/auth/v1/otp` を直接たたくと `captcha_failed` で断られる。`/api/contact` は、でたらめな `turnstileToken` を付けると 403(`CAPTCHA_FAILED`)、`turnstileToken` なしだと受け付けて運営への知らせに「ボットの確認なし」が付く(1 日 20 件の別枠を超えると 403。本物の宛先に知らせが飛ぶので、試すのは 1 回だけにし、運営に先に伝える)

**本番の Auth に入れるのは v2.0 への切り替えの日、v2 の画面が本番で動いたあと。** v1 の画面は印を送らないので、先に入れると v1 のログインが止まる。

**止めるとき**(Cloudflare の障害・人が断られ続けるとき): Auth は `enabled = false` にして push する(急ぐときは Supabase の画面の Authentication → Bot and Abuse Protection)。お問い合わせは `npx wrangler secret delete TURNSTILE_SECRET_KEY --env <環境>`。どちらも画面のデプロイは要らない(画面は印を取れなくても送り、断るかはサーバーが決める)。

- ログインの確かめで使う管理 API の `generateLink` → `verifyOtp` は CAPTCHA の対象外なので、入れたあともそのまま使える。画面から `signInWithOtp` を呼ぶ自動の試験は、機械と見なされて止まることがある。
- 公式の試験用の鍵(`1x…AA`)は、答えに `action` がなくホスト名が `example.com` になるので、このアプリのサーバーの確かめは通らない(#225 の決まりで action とホスト名も見るため)。
- 断った・聞けなかった記録は Workers Logs の `[turnstile]` の行(印と IP は残さない)。

### 2.4 Google でログイン(自分のドメインの画面、#183)

流れ: `/start` の公式のボタン(Google Identity Services)→ 同じ窓で Google のアカウントを選ぶ → Google が ID トークンを `/api/auth/google` に POST → `/auth/callback?via=google#…` → `supabase.auth.signInWithIdToken` → `/start` → 元の画面。決まりは `src/lib/domain/googleLogin.ts`、部品は `src/components/app/GoogleLogin.tsx`。

- 別の窓(popup)でなく同じ窓で行き来する形(`ux_mode: redirect`)にしている。iOS では redirect が必須(公式の対応ブラウザの表)で、ポップアップを止める端末でも動く。そのため、生成元だけでなく**リダイレクト URI の登録も要る**
- 部品が出せない端末では今までの方式のボタンを出す。押しても進まない・戻ってきたときは、今までの方式のボタンとメールを案内する。**今までの方式のリダイレクト URI(`https://<ref>.supabase.co/auth/v1/callback`)は消さない**
- アプリの中のブラウザ(LINE・Instagram など)は Google がログインを断るので、ボタンを出さずメールを案内する
- Auth の CAPTCHA(§2.3)は掛からない(Supabase Auth の `isIgnoreCaptchaRoute` が `grant_type=id_token` を外している。2026-12-23 に公開のソースで確認)

**Google の側に登録する値**(1 文字でも違うと Google の画面でエラーになる。末尾に `/` を付けない)

| 環境 | 承認済みの JavaScript 生成元 | 承認済みのリダイレクト URI(今あるものに足す) |
|---|---|---|
| Staging(Workers) | `https://samasama-app-staging.samasama.workers.dev` | `https://samasama-app-staging.samasama.workers.dev/api/auth/google` |
| 手元(Staging のクライアントに足す) | `http://localhost` と `http://localhost:3000` | `http://localhost:3000/api/auth/google` |
| 本番(本番用のプロジェクトのクライアント) | `https://app.samasama.site` | `https://app.samasama.site/api/auth/google` と `https://vxcoivgulfkpblqrawif.supabase.co/auth/v1/callback` |

Vercel の Staging には `NEXT_PUBLIC_GOOGLE_CLIENT_ID` を入れない(今までの方式のまま動く)。

**Staging で始める順番**

1. https://console.cloud.google.com/auth/clients を開き、上のプロジェクトの選択で `samasama-app` を選ぶ
2. OAuth 2.0 クライアントの一覧から `samasama-app-staging` を開き、「承認済みの JavaScript 生成元」(Authorized JavaScript origins)と「承認済みのリダイレクト URI」(Authorized redirect URIs)の「URI を追加」で、表の Staging と手元の行を足して「保存」を押す。今ある値は消さない。承認済みドメインが足りないと出たら、「ブランディング」(Branding)の「承認済みドメイン」(Authorized domains)に `samasama.workers.dev` を足してから、もう一度保存する
3. GitHub の Environment `staging` の変数 `NEXT_PUBLIC_GOOGLE_CLIENT_ID` に、`ops/supabase-auth/staging` の `[auth.external.google]` の `client_id` と同じ値を入れ、デプロイし直す(違うクライアントの ID を入れると、Supabase が断る)
4. 確かめる: Google の画面のアドレスとアプリの名前の所に `supabase.co` が出ない。新しいアカウントで同意とはじめの質問に進む。前から使っているアカウントで同じアカウントに入る。書きかけの相談が、戻ったあとに残っている。ログアウトして別のアカウントを選べる。iPhone の Safari・Android の Chrome・パソコンで同じに動く。LINE の中で開くとメールの案内が出る。入口パスワードを入れたあとに、もう一度聞かれずに戻る

**本番**: 1〜5・7〜9 を公開の前に、6(ブランドの確認)を公開のあとに行う。**1〜5・7 と、8 の設定ファイルは 2026-12-28 に済んだ**(`info@samasama.site` の Google アカウントで、プロジェクト `samasama-app-production`。所有を確かめた TXT は消さない)。残りは、切り替えの日の 8 の push と 9、公開のあとの 6。ブランドの確認が済んでいなくても、4 で「本番環境」にすれば、だれでも Google でログインできる(使うのは基本の 3 つの情報だけなので、人数の上限と「確認されていないアプリ」の画面は付かない。[対象と公開](https://support.google.com/cloud/answer/15549945))。済むまでは、Google の画面にアプリの名前とロゴの代わりにドメインが出る([ブランドの確認](https://support.google.com/cloud/answer/15549049)。2026-12-23 に確認)。**プライバシーポリシーの第8条に Google のログインの部品の行を足してから始める**(ログインの画面を開くだけで、Google に IP アドレスなどが届くため)

1. https://console.cloud.google.com/projectcreate で本番用のプロジェクトを作る(Staging の `samasama-app` と分ける)
2. https://search.google.com/search-console で `samasama.site` をドメインとして追加し、出てきた TXT の値を Cloudflare の DNS に足して所有を確かめる。1 と同じ Google アカウントで行う
3. https://console.cloud.google.com/auth/branding (ブランディング)に次を入れて「保存」
   - アプリ名: `明日もsamasama` / ユーザー サポートメール: 運営のアドレス / ロゴ: 正方形(120px、1MB まで)
   - 承認済みドメイン: `samasama.site` と `vxcoivgulfkpblqrawif.supabase.co`
   - ホームページ・プライバシー ポリシー・利用規約: `https://app.samasama.site/`・`https://app.samasama.site/privacy`・`https://app.samasama.site/terms`。**ホームページがサービスの説明になっていて(ログインの画面だけでは不可)、同じプライバシーポリシーへのリンクがあることが、確認の条件**なので、6 は v2 を公開したあと(§5.6)に出す
4. https://console.cloud.google.com/auth/audience (対象)で、ユーザーの種類が「外部」なのを見て、「アプリを公開」を押す(公開ステータスが「本番環境」になる)
5. データアクセス(Data Access)は足さない。使うのは最初から入っている `openid`・`email`・`profile` だけ
6. ブランディングに戻り、「ブランディングを確認」(Verify Branding)を押す。ふつうは数分で終わる。「問題を修正」(Need to fix issues)になったら「問題を表示」(View issues)で直して出し直す。自動で決まらないと追加の審査になり、日数がかかる。**通ったら 7 日のうちに「ブランディングを公開」(Publish branding)を押す**(押さないと名前とロゴが出ず、確認のやり直しになる)
7. https://console.cloud.google.com/auth/clients で「クライアントを作成」→「ウェブ アプリケーション」を選び、名前を `samasama-app-production` にして、表の本番の 2 列を入れて作る。クライアント ID とシークレットを控える(シークレットはリポジトリに書かない)
8. `ops/supabase-auth/production` の `config.toml` に、Staging と同じ形の `[auth.external.google]`(`skip_nonce_check = false`)を本番のクライアント ID で足し、シークレットを環境変数 `GOOGLE_OAUTH_CLIENT_SECRET` で渡して push する(§5.6 の当日の 4 と一緒に。シークレットは岡本の Mac の Keychain の `SAMASAMA_GOOGLE_CLIENT_SECRET_PRODUCTION`。渡さずに push すると、ほかの項目だけを直すときでも Google のログインが壊れる)
9. GitHub の Environment `production` の変数に `NEXT_PUBLIC_GOOGLE_CLIENT_ID` と `NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED`(`true`)を入れてデプロイし、Staging の 4 と同じことを確かめる

**止めるとき**: `NEXT_PUBLIC_GOOGLE_CLIENT_ID` を消してデプロイし直すと今までの方式に、`NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED` を消すと Google の入口なしに戻る。

公式の文書: [設定](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)・[対応ブラウザ](https://developers.google.com/identity/gsi/web/guides/supported-browsers)・[部品の仕様](https://developers.google.com/identity/gsi/web/reference/js-reference)・[ブランドの確認](https://support.google.com/cloud/answer/15549049)・[Supabase](https://supabase.com/docs/guides/auth/social-login/auth-google)

### 2.5 メールアドレスの変更を、両方のコードで確かめる(#241)

本人が「マイページ」でメールアドレスを変えるとき、今のアドレスと新しいアドレスの両方に別のコードを送り、両方がそろって確定する。確かめるのは Supabase Auth。決まりは `src/lib/domain/accountEmail.ts`。次の 5 つで守る:

- `double_confirm_changes = true`(両方のコードを求める)
- `enable_confirmations = true`(これが `true` のときだけ、上の設定が働く。`/auth/v1/settings` では、逆の意味の `mailer_autoconfirm` として見える)
- ログインのアドレスと同じアドレスを持つ identity は、利用者が残っている間、最後の 1 つを外せない(`v2_32`)
- つないだ Google などの identity が持つアドレスは、いつもログインのアドレスと同じ(`v2_38`。違うアドレスが書かれたら DB が置き換える。ログインのアドレスがまだない人のものは、アドレスを持たない)
- 変更は、いつもの `supabase` の方式で始めたものだけを受け付ける(`v2_38`)

同じ人の Google でのログインとアドレスの変更がちょうど重なると、DB の `deadlock detected` で片方がエラーになることがある。何も壊れず、もう一度やれば通る。

`enable_confirmations = true` にすると、**Auth が 1 時間に送るメールの数の上限(`auth.rate_limit.email_sent`、全員の合計)も働く**。CLI の既定は 2 通なので、必ず一緒に上げる(Staging は 300)。初めての人のログインは、確かめのメール(ログインのコードと同じ文面)で今までどおり入れる。Google・LINE の人には影響しない。

**入れる順番(環境ごと)。画面が先、Auth の設定があと。** 逆にすると、前の画面は 1 つ目のコードだけで「変えました」と出すのに、アドレスは変わらない。

1. DB の移行を番号の順に流す(`v2_29` がまだなら `v2_29` → `v2_30` → `v2_31` → `v2_32` → `v2_33` → `v2_34` → `v2_35` → `v2_36` → `v2_37` → `v2_38` → `v2_39` → `v2_40` → `v2_41` → `v2_42` → `v2_43` → `v2_44` → `v2_45` → `v2_46` → `v2_47` → `v2_48` → `v2_49` → `v2_50` → `v2_51` → `v2_52` → `v2_53`)。先にアプリを出すと、相談を取り消せず(`v2_30`)、個人の支え手の電話番号の確認も保存できず(`v2_31`)、支える側のホームとやりとりの一覧が開かず(`v2_34`)、相談・書き足し・やりとり・代理の登録・お問い合わせを保存できず(`v2_35`)、申し出を取り下げも見送りもできず(`v2_36`)、団体への招待を受けられず(`v2_37`)、運営が指標を仕分けられず(`v2_39`)、「マイページ」から社会貢献の記録を開けず、記録の公開もできず(`v2_40`)、「マイページ」の通知設定が開かず(`v2_42`)、個人の支え手の申し出がある相談と、運営の相談の画面が開かず、退会で消すファイルも消えず(`v2_43`)、支援団体のページと公開ページが開かず(`v2_44`)、手伝いの募集の画面が動かず、退会・停止のあとと毎日の処理のログに誤りが残り(`v2_45`)、「わたしの社会貢献」・証明書・公開した記録が開かず(`v2_46`)、支える側のホームと相談の画面が開かず(`v2_47`)、運営が団体に伝えたことが相談者に知らされず(`v2_48`)、相談の画面が開かず、分類・提案・要約も作れず(`v2_49`)、解決のあとに別の文が送られるたびに運営への知らせが届き(`v2_50`)、支援団体のメンバーの画面が開かない(`v2_51`)。`v2_52` は、流していなくても画面は動く(会社が出ず、`COMPANY_LISTINGS_ENABLED` が `true` ならログに誤りが残る)。`v2_53` も、流していなくても画面は動く(「わたしの社会貢献」で、届いた解決と「ありがとう」が流れない)。前の版のアプリは、どれを流したあともそのまま動く。`v2_32` は、流す人に `auth.identities` の TRIGGER 権限があるかを先に見る(`SELECT has_table_privilege('auth.identities', 'TRIGGER');`)。`v2_38` と `v2_41` はアプリとの前後が決まっていない(どちらが先でも動く)。`v2_38` は、流す人の権限と、そろえる行の件数を、ファイルの冒頭の SQL で先に見る。人の少ない時刻に流し、`lock timeout` で止まったら(何も変わっていない)もう一度流す
2. アプリを出す。新しい画面は、Auth の設定が古いままでもメールアドレスを変えられる(そのあいだは今までどおり、新しいアドレスのコードだけで確定する)
3. Auth の設定を入れる。`ops/supabase-auth/<環境>` で先に `config diff` を見て、変わるのが `auth.email.double_confirm_changes`・`auth.email.enable_confirmations`・`auth.rate_limit.email_sent`・`auth.email.template.email_change` だけなのを確かめてから push する(これは Staging の場合。本番は切り替えの日が初めての push なので、ほかの項目も変わる。§5.6 の「当日の 4 で渡す値と、変わる項目」と照らす)。**文面の中身は diff に出ない**ので、`login-code.html` と `email-changed-notification.html` が変わっていないことを git で見る
   - 本番の `config.toml` には送信(smtp)を書いていないので、`email_sent` は CLI では流れない。**push の前に** Supabase の画面(Authentication → Rate Limits)で、1 時間のメールの数を 300 以上にする
4. 設定が入ったかを確かめる。反映は数十秒遅れる
   - どちらの環境でも: もう一度 `config diff` をして、`auth.email.double_confirm_changes` の差が消えている
   - Staging では、下のコマンドで `false` と出るのも見る(`true` なら、両方のコードを求める設定が働いていない。すぐ 3 を見直す)。**本番は push の前から `false` なので、これでは入ったかを判定できない**

   ```bash
   curl -s -H "apikey: $(gh variable get NEXT_PUBLIC_SUPABASE_ANON_KEY --env staging)" https://fzawgdmqewmwdqjsqjwt.supabase.co/auth/v1/settings | jq .mailer_autoconfirm
   ```
5. 画面で確かめる: 初めてのアドレスでログインのコードが届き、入れる。確認用のアカウントで変える。今のアドレスと新しいアドレスに、違う文面で別のコードが届く。今のアドレスのコードだけ・新しいアドレスのコードだけでは変わらない。変わったあと、今までのアドレスに知らせが届く。LINE でログインし直した人は、新しいアドレスのコードだけで変えられ、今までのアドレスに知らせが届く。LINE をつないで外せる。Google で入る人がアドレスを変えたあと、同じ Google で同じアカウントに入れる

今のアドレスのメールを見られない人(画面の「今のメールアドレスが使えなくなった方」が、当てはまる 1 つを出す):

| その人 | 行き先 |
|---|---|
| 追加して 7 日以上たった Google・LINE、または使い始めて 7 日以上たった電話番号(個人の支え手)がある | ログアウトしてその方法でログインし直し、30 分以内に、新しいアドレスのコードだけで変える(`/api/me/email`)。記録は `audit_logs` の `person.email_change_by_relogin` |
| 支援団体のメンバー | お問い合わせ。運営が団体の管理者に本人か確かめてから、運営の画面で変える。今までのアドレスにも、変わったことの知らせが届く(送れなかったときは、運営の画面にそう出る) |
| 方法を追加したばかり | 7 日たつまで待つ |
| どれもない(メールだけの相談者など) | ログインできているうちに「マイページ」で LINE を追加してもらう。LINE も使わない人は変えられないので、退会して新しいアドレスで登録し直してもらう。**本人と確かめる方法がないので、お問い合わせが来ても運営は変えない**(利用規約 第2条3項、2026-12-25 に代表と決めた) |

電話番号をいつから使っているかは `supporter_profiles.phone_key_at`(`v2_31`)で見る。`v2_31` より前に確かめた人と、サーバーの鍵(`SUPABASE_SERVICE_ROLE_KEY`)を替えたあとの人は、その人がメールアドレスを変える欄を開いたときから 7 日を数え直す。

ログインし直した人へのコードと知らせのメール、運営が変えたときの知らせのメールは、Auth でなくアプリが送る(Workers の `send_email`)。Workers でない環境(手元・Vercel)では送れず、コードは画面に「送れませんでした」と出る。

**戻すとき**: `double_confirm_changes = false` だけを push する(`enable_confirmations` と `email_sent` はそのまま)。画面のデプロイは要らない。戻す前に変更を途中でやめた人には、画面が「今のアドレスに届いたコード」を聞くことがあるが、コードは届かない。その人は、同じ画面の「コードが届かない方は、新しいアドレスのコードを先に」で終えられる。

## 3. ローカル開発

```bash
# 初回
git clone git@github.com:samasama20260101/sdgs-matching-platform.git ~/samasama/sdgs-matching-platform
cd ~/samasama/sdgs-matching-platform
git checkout dev
source ~/.nvm/nvm.sh     # Node は nvm で管理(WSL のターミナルで実行する)
npm install

# 起動
npm run dev
```

`.env.local`(Git に入れない)には **Staging の値だけ** を入れる:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://fzawgdmqewmwdqjsqjwt.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
ANTHROPIC_API_KEY=...
CRON_SECRET=...
DEV_PASSWORD=...
# 本番の読み取りが必要な人だけ(アプリは使わない。調査用)
SUPABASE_PROD_READONLY_DATABASE_URL=postgresql://app_prod_readonly:...
```

よく使うコマンド:

| コマンド | 内容 |
|---|---|
| `npm run build` | 本番ビルド(型チェックを含む) |
| `npx tsc --noEmit` | 型チェックだけ |
| `npm run lint` | ESLint |
| `npm run test:units` | 単体テスト(`scripts/tests/`) |
| `npm run check:i18n` | 全言語の翻訳キーが日本語と一致するか |

- GitHub は SSH で接続し、`gh` CLI も使う。
- Supabase CLI はリポジトリの devDependency(v3)を `npx supabase` で使う。v3 は既定で手元の DB を指すので、Staging を指すときは `--remote=fzawgdmqewmwdqjsqjwt` を付ける。ホストを変える操作は `--yes` がないと止まる(本番に誤って流さないための作り)。`supabase/.temp/` は Git に入れない。
- 初回はターミナルのアプリで `npx supabase login`(`!` からは TTY がなく通らない)。CLI を上げたあとに止まって見えるときは、Mac の画面にキーチェーンの許可が出ていないかを見る。
- Staging のスキーマを書き出す(Docker なし): `npx supabase db dump --remote=fzawgdmqewmwdqjsqjwt --schema public --dry-run > dump.sh` で手順を出し、`PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH bash dump.sh > out.sql`(pg_dump は 17 以上。dump.sh には一時ロールのパスワードが入るので使ったら消す)。v1 の全体は `migrations/000_baseline_schema_20261105.sql`。
- CI(`.github/workflows/ci.yml`)が PR と dev・main への push で、型チェック・単体テスト・翻訳キー・Workers 向けのビルドを通す。単体テストは `scripts/tests/*.test.ts` を全部拾う(足すときに package.json を直さなくてよい)。
- Playwright はプロジェクトに入れていない。画面の撮影は `~/samasama/.qa-tools/` の道具を使う。
- `docs/assets/` はファビコンの元の SVG。共有画像 `public/og-image.png` は `npx tsx scripts/og-image.mts` で描く(題と説明は messages/ja/app.json の entry から読む。入口の題・説明や対応する言語を変えたら描き直す)。v2 の Auth のメール(ログインのコード・アドレス変更のコード・変わったことの知らせ)は `ops/supabase-auth/staging/supabase/templates/`。`docs/email_templates/change_email.html` は v1(本番)だけのもので、v1.0.0 を出したら消す。 Supabase の Authentication → Emails → Change Email Address に貼るメール本文(件名と注意点はファイル先頭のコメント)。

## 4. ブランチとリリース

```
作業ブランチ(dev から分ける)→ dev へ PR → Staging に自動デプロイ → 確認
→ dev から main へ PR(GitHub の画面で代表者が作ってマージ)→ 本番に自動デプロイ
```

- `main` は PR 必須。**dev → main はユーザー(代表者)が GitHub の画面で行う。** https://github.com/samasama20260101/sdgs-matching-platform/compare/main...dev から作り、「Create a merge commit」でマージする。
- 本番 DB の変更があるときは、**先に本番 DB に SQL を流してから** dev → main をマージする(新しいテーブルは、古いコードには影響しないため)。
- デプロイの結果は Discord に通知される(本番と、dev の Staging)。状態は `gh api repos/samasama20260101/sdgs-matching-platform/commits/<sha>/status` でも見られる。
- 使わなくなった機能は本番に入れず、`archive/<名前>-<年月>` のタグに残して消す。再開するときはマージせず、タグから取り出して作り直す。今あるタグ:
  - `archive/i18n-phase2-2026-07`(チャットなどの動的翻訳)
  - `archive/case-concerns-2026-09`(お困りごとラベル)
  - `archive/news-note-article-2026-10`(お知らせの note 記事ワークフロー)
  - `archive/sdgs-impact-dashboard-2026-10`(SDGs インパクトダッシュボードの設計書)
  - `archive/i18n-design-doc-2026-10`(多言語の設計書)
  - `archive/consult-indicator-picker-2026-11`(相談者が困りごとの候補「近いもの」を選ぶ段と、その API。#133 で外した)
  - 中身を見るとき: `git show <タグ>:<ファイル>` または `git switch --detach <タグ>`
- 本番に反映したら確かめること: `/`・`/trial`・`/api/health` が 200、セキュリティヘッダー 4 つ、変えた画面のブラウザ確認、翌朝の cron。

### 4.1 規約 3 冊の文と版(#190)

| 文書 | 画面 | 文の置き場所 |
|---|---|---|
| 利用規約 | `/terms` | `src/content/legal/terms.ts` |
| 支え手向け利用規約 | `/supporter-terms` | `src/content/legal/supporterTerms.ts` |
| プライバシーポリシー | `/privacy` | `src/content/legal/privacy.ts` |

文は Word の 1 段落を 1 つの文字列のまま置く。「1　」(半角の数字と全角の空白)で始まると項、「・」で始まる行は箇条書きになり、表は `columns` と `rows` で書く(読み取りは `src/lib/domain/legalText.ts`)。ほかの 2 冊の名前と条の番号・お問い合わせフォーム・URL は、画面で自動でリンクになる。日本語だけを置く。

いまの版は `2027-01-04`(2026-12-25 に代表が確定。施行は 2027-01-04)。次に改めるときは、案のあいだは版を `<施行日>-draft` にし、案を直すたびに `-draft2` のように番号を上げる。**確定の日にやること:**

1. `src/content/legal/` の文を直す。項を足す・消すときは番号を振り直し、3 冊の中でその項を指している所(「第6条4項」など)も直す。施行日が変わるときは、3 つのファイルの `dates`・`closing` と、次の版の日付も直す
2. `src/lib/validation/person.ts` の `CURRENT_*_VERSION` を 3 つとも施行日にする(`-draft` を外す)。Staging で案に同意した人にも、もう一度同意の画面が出る
3. 確定した Word(変更履歴をすべて反映した形)の本文と、データの文を、空白を除いて突き合わせ、差が 0 になるのを確かめる
4. 文に合わせて、同意の画面の要点(`messages/<言語>/app.json` の `consent`・`support.json` の `terms`)と「変更あり」の印(`src/components/app/ConsentPanel.tsx` の `CHANGED_POINTS`。前の版と比べる)と、Google アナリティクスを使う画面の一覧(`src/lib/domain/analytics.ts`。ポリシー第8条の表と同じにする)を確かめる
5. `npm run test:units` を通す(番号の続き・リンク先の条・作業用の書き込みの残り・版と施行日の一致は `scripts/tests/legalText.test.ts` が見る)
6. Staging で 3 つの画面を目で見て、今までのアカウントで入ると同意の画面が出て、同意すると先へ進めるのを確かめる

## 5. DB の扱い

### 5.1 変更の進め方
1. `migrations/<内容>.sql` を書く(先頭のコメントに: 目的・実行場所・影響・戻し方)。何度流しても同じ結果になる書き方(`IF NOT EXISTS` など)にする。
2. Staging に流す。Staging は Supabase の SQL Editor か、CLI v3 の `npx supabase db query --remote=fzawgdmqewmwdqjsqjwt -f migrations/<内容>.sql`(書き込むときは確認が出る。`--yes` で飛ばせる)。読むだけなら `--read-only`。
3. Staging で動作を確かめる。
4. 本番の移行は、代表の了承と、当日の岡本さんの OK をもらってから、Claude が Supabase の CLI で流す(`npx supabase db query --remote=vxcoivgulfkpblqrawif -f migrations/<内容>.sql`。2026-12-28 岡本さん)。その前に project ref・SQL 全文・影響・戻し方を確かめる。大きな変更ではメンテナンスモードとバックアップを使う。
5. 流したあと、読み取りだけの確認 SQL で結果を確かめる(テーブル・制約・RLS など)。

関数には `SET search_path = public` を付ける(Supabase の Security Advisor の警告対策)。

### 5.2 本番の読み取り
- 読み取り専用のユーザー(`app_prod_readonly`)か、Supabase の画面で SELECT だけ。
- 本文や個人情報を大量に出さない。`count(*)`、状態ごとの集計、`limit 5` を優先する。`select * from messages` などはしない。
- `auth`・`storage` のスキーマは読み取り専用ユーザーでは読めない。必要なら SQL Editor で。

### 5.3 テーブルの一覧
| テーブル | 中身 |
|---|---|
| `users` | ログインする個人(ロール・表示番号・地域・停止など) |
| `organizations` | サポーター団体(物理削除せず ARCHIVED にする) |
| `organization_memberships` | 個人と団体の所属(v2 は OWNER / MEMBER。ADMIN は v2_13 でなくした。v1 は 1 人 1 団体) |
| `supporter_service_areas` | 団体の活動地域(全国と個別地域は混ぜられない) |
| `cases` | 相談(選んだ選択肢・災害の情報・写真は `intake_qna`、AI の結果は `ai_sdg_suggestion`) |
| `cases.consultee_withdrawn_at` | 相談者が退会した日時(#224)。やりとりは消え、題・本文・地域は残る(本人が消すと選んだ相談と、今の規約に同意していなかった人の相談は、どれも空)。読めるのは運営だけ |
| `pending_file_deletions` | 退会や、顔写真の変更・削除で消すと決まり、まだ Storage に残っているファイルの控え(#224・#178)。消せたら行が消えるので、ふだんは空。置いている途中の顔写真も入り、`delete_after`(1 時間後)を過ぎても登録に結び付いていなければ消す。行が残り続けていたら、毎日の処理のログ `[withdraw] file delete` を見る |
| `offers` | 申し出。`accepted_order` が 1 の支え手が中心。中心が移ると番号も替わるので、選ばれた順は `accepted_at` で見る(移した記録は `audit_logs` の `case.lead_handover`)。`lead_handed_at` は引き継いだ時刻、`lead_notified_at` は知らせた時刻(`v2_47`。選び直された申し出には古い `lead_handed_at` が残るので、`accepted_at` より後のときだけ使う) |
| `messages` | チャット(`__SYSTEM__` で始まるものはシステムメッセージ) |
| `case_internal_notes` | 団体内の内部メモ |
| `supporter_badges` | 相談者が団体に贈るバッジ |
| `inquiries` | お問い合わせ |
| `news_posts` | お知らせ |
| `regions` | 地域の一覧 |
| `audit_logs` | 監査ログ。運営が相談の本文を開いた記録(`admin.case_view`・`admin.case_excerpts_view`)もここに残る |
| `coordinator_plans`・`coordinator_contracts`・`coordinator_invoices` | コーディネーターの契約の種類(料金・月数)・契約・請求と入金の記録(#212)。契約には、終えた理由 `end_reason`・同意した約款(`terms_*`)・終わりを知らせた時刻 `end_notice_sent_at` も持つ(`v2_51`) |
| `coordinator_teams`・`coordinator_team_members` | 担当(名前のない行が団体全体)とチームのメンバー |
| `coordinator_nudges`・`coordinator_recruits`・`coordinator_invites`・`coordinator_invite_uses` | 声かけ・未登録の団体への連絡の頼まれごと・招待リンクと、そこから申し込んだ団体 |
| `case_match_notices` | 合う相談のメールの処理が通った相談。`noticed_at` が空なのは、この仕組みの前からあった相談。**行を消さない**(次の朝に、新しい相談として知らせてしまう) |
| `organization_invitations` | 団体への招待。14 日で切れ、管理の人が取り消せる。出した人が管理でなくなると DB が取り消す(`v2_37`) |
| `recruitments` | 手伝いの募集(#242)。「締め切り」「満員」「終わり」は保存せず、日付と人数から決める(`src/lib/domain/recruitment.ts`) |
| `recruitment_applications` | 応募と、応募した時点で団体に渡した写し(`shared_*`。本名と、本人が選んだ項目だけ)。状態を変えるのは DB の関数だけ。`notice_due` は、まだ送っていない知らせの印 |
| `recruitment_messages` | 参加が決まった人と団体のやりとり。読むコードは `src/lib/server/recruitmentThread.ts` だけ。手伝いの日から 90 日で、応募の写しと一緒に消える(`v2_46`) |
| `company_listings` | 相談の提案に添える会社の一覧(#207、`v2_52`)。1 行 = 種類 × 地域(都道府県か全国)× 会社。出すのは `unlisted_at`(取り込んだ一覧から無くなった)と `hidden_at`(運営が掲載をやめた)がどちらも空の行だけ。支援団体・掲載台帳とは別の物 |
| `case_company_needs` | 相談ごとに AI が選んだ、必要なサービスの種類(`v2_52`)。決まった相談だけに行がある。相談の中身と同じに扱う |
| `case_shown_suggestions` | 種類が決まった相談で、相談者の画面に実際に出した支援団体と会社(`v2_52`)。一度出した団体を会社に替えないためと、苦情のときに追うため |

- 保存場所: 非公開の `case-photos`(相談の写真)と `supporter-face-photos`(個人の支え手の顔写真、#178)、公開の `supporter-photos`(支援団体の写真)。顔写真のバケットは公開にせず、ポリシーも足さない(見てよい人かは API が確かめる)。
- RLS は有効。アプリはサーバーから `service_role` で読み書きするので、**認可は API のコードで行う**(§7)。
- テスト用ユーザーは SQL で直接入れず、`supabaseAdmin.auth.admin.createUser()` で作る(Auth の identities ができないとログインできない)。
- 地域(`regions`)は外部キーの JOIN を使わず、2 回に分けて取る。

### 5.3.1 コーディネーターの契約(#212)
- `migrations/v2_26_coordinator.sql` を流してから、このコードを出す(団体に入っている人の `/api/me` が契約の表を読むので、先にコードを出すと、その人たちの画面が開かなくなる)
- 本契約の年額(税別)は、公開のリポジトリに書かずに DB へ直接入れる: `update coordinator_plans set fee_yen = <年額>, updated_at = now() where plan = 'ANNUAL';`。空のあいだは、申し込みの画面に「金額は運営からご案内します」と出る
- **新しい申し込みは、既定で閉じている**(2026-12-28 岡本さん。2027-01-04 の公開では「準備中」にし、契約の約款ができて代表の確認が済んだら開く)。決めるのは `COORDINATOR_APPLICATIONS_OPEN` と約款の 2 つの値(`COORDINATOR_TERMS_VERSION`・`COORDINATOR_TERMS_URL`)で、`true` で約款もそろったときだけ開く(`src/lib/coordinatorApplications.ts`)。画面は `/api/me` で同じ値を受け取る
  - 閉じているあいだ止まるもの: `/api/coordinator/application`(403 `APPLICATIONS_CLOSED`)と、そこへの入口。`/support/join/coordinator` は「準備中」と問い合わせの案内になる。契約が終わった団体の申し込み直しも同じ API なので止まる(続けたいときは問い合わせてもらう)
  - 止まらないもの: 契約中の団体の画面と、約款の 2 つの値があるときの本契約の申し込み(`/api/support/coordinator/contract`。なければ 403 `APPLICATIONS_CLOSED`)、運営の契約の確認・更新・終了(`/admin/coordinators`)、受け付け済みの申し込み
  - **本番で開く**: 上の年額を入れたかを見てから、確定した約款の版と URL を `npx wrangler secret put COORDINATOR_TERMS_VERSION --env production`・`COORDINATOR_TERMS_URL` で入れ、最後に `npx wrangler secret put COORDINATOR_APPLICATIONS_OPEN --env production`(値は `true`)。約款を改めたら版も変える(申し込みに、同意した版・URL・時刻が残る)。デプロイし直さなくてよい。`/support/join` の下に入口が出れば開いている(開いたままの画面は読み込み直す)
  - **本番で閉じる**: `npx wrangler secret delete COORDINATOR_APPLICATIONS_OPEN --env production`
  - Staging は `wrangler.jsonc` の vars で開けてある。閉じた画面を見るときは、そこを `false` にして出す。production の vars には書かない(同じ名前の Secret とぶつかる)
- お試し契約の月数は `coordinator_plans.months`(TRIAL)。運営が契約を確認するときの終了日の初期値になり、日付は 1 件ずつ変えられる。お試しは 1 つの団体に 1 回・6 か月まで(`trialBlocker` と、DB の索引・制約 `v2_51`)
- 契約を終えるときは理由を選ぶ。**満了・都合**なら、支援中の相談と、代理で登録して本人がまだ引き継いでいない相談は続けて開ける。**違反**なら利用も停止し、支援中の相談の支援も終わる(ほかに支え手がいれば、その支え手が続けて主担当も移る。いなければ受付中に戻り、申し出がなければ運営に知らせる)。相談者には「支援を続けられなくなりました」と、やりとりとメールで知らせる(理由は書かない。メールを送れなかった相談は、番号が運営に届く)。審査の画面からの停止では、支援は終わらず、相談者にも知らせない。引き継ぎ前の代理の相談の本人には知らせが届かないので、問い合わせがあったら、本人だと確かめてから `/admin/cases/[id]` で引き継ぎコードを発行する
- 終わりの 90 日前から、契約の窓口のメールに 1 通だけ知らせる(毎日 JST 8:00 の `/api/cron/contract-notices`。次の契約が決まっている団体には送らない。終了日を変えると印が外れ、もう一度送る)。終わって 90 日を過ぎても引き継がれていない代理の相談がある団体は、`/admin/coordinators` に印が付く
- 申し込みと更新の知らせは「サポーター申請」、未登録の団体への連絡の頼まれごとは「新着sos」に出る。契約の確認・請求と入金の記録・更新・終了は `/admin/coordinators` で行い、`audit_logs` に残る。集計のレポート(`/support/coordinator/report`)と CSV は、作った人・期間・範囲だけを `audit_logs` に残し(`coordinator.report`・`coordinator.stats_csv`)、件数も紙そのものも残さない。請求書そのものは会計のソフトで出す

### 5.4 掲載台帳の埋め込み(#148・#198 の 5)
支援団体の提案の候補は、指標の重なりと、相談文と団体の要約の意味の近さ(埋め込み)で引く。団体の側の埋め込みは `scripts/embed-directory-entries.mts` で作り、`directory_entries.consult_embedding`(`vector(1024)`)・`consult_embedding_model`・`consult_embedding_hash` に持つ。

- 埋め込むのは、民間の団体で公開中・相談を受けている(YES)・要約がある行の「名前 + 改行 + 相談の受け方の要約」。モデルは `wrangler.jsonc` の `--env` の vars の `AI_EMBEDDING_MODEL`(今は `@cf/baai/bge-m3`)で、アプリが相談文に使うモデルと同じ
- Cloudflare Workers AI の REST(`POST https://api.cloudflare.com/client/v4/accounts/<アカウント>/ai/run/<モデル>`、1 回 100 件)で作る。モデルと文の指紋が変わった行だけを作り直すので、取り込みのあとに流しても作り直すのは変わった行だけ。モデルを替えると全件
- 流すとき: 掲載台帳を取り込んだあと(`scripts/import-directory-entries.mts`)、モデルを替えたあと、`migrations/v2_23` を流したあと(列を作り直したので全件)
- 要るもの
  - その環境の `NEXT_PUBLIC_SUPABASE_URL`・`SUPABASE_SERVICE_ROLE_KEY`
  - `--apply` のときだけ `CLOUDFLARE_API_TOKEN`: samasama のアカウントだけに絞り、権限は Workers AI の Read と Edit だけを付けた API トークン(Workers AI の画面の「Use REST API」→「Create a Workers AI API Token」のテンプレートと同じ)。アカウントの API トークンは Super Administrator しか作れないので、ユーザーの API トークンで作る。GitHub のデプロイ用のトークンとは別に作り、コミットしない。samasama のアカウントに入れる人が wrangler でログインしていれば、トークンを作らずに `CLOUDFLARE_API_TOKEN="$(npx wrangler auth token | tail -1)"` で流せる(ログインの権限に `ai (write)` があること。`npx wrangler whoami` で見る。2026-12-15 に Staging で確かめた)
  - アカウントは `wrangler.jsonc` の `account_id`(`CLOUDFLARE_ACCOUNT_ID` で上書きできる)

```bash
# ドライラン(件数だけ。Workers AI は呼ばず、DB は読むだけ)
NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/embed-directory-entries.mts --env staging
# 書き込む(本番は明示の OK のあと --env production で)
NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... CLOUDFLARE_API_TOKEN=... npx tsx scripts/embed-directory-entries.mts --env staging --apply
# 確かめる(読むだけ): モデルごとの行数が、上の「対象」の行数と同じになる
#   select consult_embedding_model, count(*) from directory_entries where consult_embedding is not null group by 1;
```

- Workers AI の答えの数や次元が合わないときは、書き込まずに止まる(途中までのバッチは書き込み済み。流し直すと残りだけを作る)
- 費用: bge-m3 は入力 100 万トークンあたり 0.0118 USD(2026-12 の Cloudflare のモデルのページ)。Workers AI は 1 日 1 万 Neurons まで無料で、Staging の台帳(1,791 行)を作り直しても 1 円に届かない
- 手元の `next dev` には AI の binding がないので、埋め込みを使わない(候補は指標の重なりだけ)。`npx wrangler dev --env staging` では AI の binding が Cloudflare の本物を呼ぶ(手元でまねる仕組みはなく、料金がかかる)

### 5.5 本番の DB を v1 から v2 に移す(#191。切り替えの日に 1 回だけ)

**切り替えの日より前に流さない。** `v2_01` が `users.role` の `SOS`・`SUPPORTER` を `PERSON` に書き換えるので、v1 の画面(main)はログインのあとの行き先を決められなくなる。v1 を止めてから流し、v2 を出す。
流すのは Claude(Supabase の CLI。§5.1 の 4)。前もって代表の了承をもらい、当日は時刻とこの節の内容を見せて、直前に岡本さんの明示の OK をもらう(`AGENTS.md`)。

確かめてあること(2026-12-15):
- 本番の表の形は `000_baseline_schema_20261105.sql` と同じ(違いは `users.member_approved_at`・`users.parent_supporter_id` の 2 列が本番に無いことだけ。移行の SQL も v2 のコードも使わない)
- 本番と同じ形の作り物のデータに `v2_01`〜`v2_24` を手元の Postgres 17 で通しで流し、24 本で 1 秒、エラーなし。出来上がりの形は Staging と同じ。もう 1 回流しても同じ結果
- 2026-12-23 に、本番と同じ形の作り物のデータへ `v2_01`〜`v2_28` を手元の Postgres 17 で通しで流した。28 本で 2 秒、エラーなし。役割・相談・申し出・団体の件数は移行の前後で合い、もう 1 回流しても表・関数・トリガーの形は同じ。手元に pgvector がないので、`v2_18` と `v2_23` のベクトルの型と索引だけは仮のものに置き換えた(この 2 本は Staging で本物を流してある)。退会(`v2_28`)は、作り物のデータで、消えるもの・残るものを確かめた。番号が増えたら、流し直して確かめる
- 2026-12-25 に、`v2_29` までの 29 本を同じやり方で 2 回通して流した。エラーなし、件数と表・関数・トリガーの形は 2 回とも同じ。退会(`v2_29`)は、同意していない人・「相談の内容も消す」を選んだ人・選ばない人の 3 通りで、消えるもの・残るものを確かめた
- 2026-12-25 に、`v2_32` までの 32 本を同じやり方で 2 回通して流した。エラーなし、表・関数・トリガーの形は 2 回とも同じ。取り消した理由(`v2_30`)は、理由のない取り消し(前の版のアプリ)が通ること、退会で題・本文と同じに残る・消えることを確かめた。`v2_32` の通すもの・断るものは `scripts/tests/loginIdentity.test.ts` が毎回確かめる
- 2026-12-27 に、`v2_34` までの 34 本を同じやり方で 2 回通して流した。エラーなし、件数と表・関数・トリガーの形は 2 回とも同じ。`v2_34` の数え方と、2 通送らないことは `scripts/tests/replyAndNewsMailDb.test.ts` が毎回確かめる
- 2026-12-28 に、`v2_37` までの 37 本を空の DB に同じやり方で 2 回通して流した。エラーなし。`v2_35`〜`v2_37` の働きは `scripts/tests/submissionOnce.test.ts`・`offersAndMembersDb.test.ts` が毎回確かめる。`v2_36` と `v2_37` は、すでにずれている行を直すので、流す前にファイルの冒頭の SQL で件数を見る(見る時点は手順 4)
- `v2_38` は、Supabase と同じ形・同じ権限の auth の表を作り、2 回流して同じ結果になることと、そろえるもの・断るもの・妨げないものを `scripts/tests/identityEmail.test.ts` が毎回確かめる
- 2026-12-28 に、本番と同じ形の作り物のデータへ `v2_39` までの 39 本を 2 回通して流した。1 回 10 秒かからず、エラーなし。件数は移行の前後で合い、表・関数・トリガーの形と中身は 2 回とも同じ。今回は pgvector も本物を入れ、`v2_18` と `v2_23` もそのまま流した
- 同じ日に、`v2_40` までの 40 本を同じやり方で 2 回通して流した。エラーなし、件数と表・関数・トリガーの形と中身は 2 回とも同じ。記録の公開(`v2_40`)が、本人の操作・退会・利用の停止・18歳未満への変更で止まることは `scripts/tests/recordPublicationDb.test.ts` が毎回確かめる
- 同じ日に、`v2_41` までの 41 本を同じやり方で 2 回通して流した。エラーなし、件数と表・関数・トリガーの形と中身は 2 回とも同じ。中心の支え手の引き継ぎ(`v2_41`)が、取り下げ・退会・停止と、それらが選ぶのと重なったときに、中心を 1 人にすることは `scripts/tests/offersAndMembersDb.test.ts` が毎回確かめる
- 同じ日に、`v2_42` までの 42 本も同じやり方で 2 回通して流した。エラーなし、件数と形と中身は 2 回とも同じ。合う相談のメールの印(`v2_42`)が、同時に 2 回動いても 2 通にならないことは `scripts/tests/matchMail.test.ts` が毎回確かめる
- 2026-12-29 に、`v2_44` までの 44 本も同じやり方で 2 回通して流した。エラーなし、件数と形と中身は 2 回とも同じ。本物の `withdraw_person` で、顔写真(`v2_43`)が消すファイルの控えに入り、公開ページの名前(`v2_44`)が消えることも見た。見られる人・消えるときは `scripts/tests/facePhotoDb.test.ts`・`publicMemberNameDb.test.ts` が毎回確かめる
- 同じ日に、`v2_45` までの 45 本も同じやり方で 2 回通して流した。エラーなし、件数と形と中身は 2 回とも同じ。募集が 0 件のときに退会・停止の結果が変わらないこと、応募があるときに取り消す物・消す物は `scripts/tests/recruitmentWithdrawalDb.test.ts` が毎回確かめる
- 同じ日に、`v2_46` までの 46 本も同じやり方で 2 回通して流した。エラーなし、件数と形と中身は 2 回とも同じ。確定・記録の取り消し・90 日の片付けの境目と続きは `scripts/tests/recruitmentRecordsDb.test.ts` が毎回確かめる
- 同じ日に、`v2_48` までの 48 本のうち、手元に pgvector がなくて流せない `v2_18`・`v2_23` を除く 46 本を、行のない DB に 2 回通して流した。2 回とも、形と行の中身は同じ。主担当の知らせと、`v2_47`・`v2_48` を戻したあとの選ぶ・取り下げ・退会は `scripts/tests/offersAndMembersDb.test.ts`・`everydayOperationsDb.test.ts` が毎回確かめる
- 同じ日に、`v2_51` までの 51 本のうち、`v2_18`・`v2_23` を除く 49 本を、行のない DB に 2 回通して流した。2 回とも、形と行の中身は同じ。契約の終わりと、お試しの決まりに合わない行があるときの流し方は `scripts/tests/contractEndDb.test.ts` が毎回確かめる
- 掲載台帳の取り込み(36,818 行)と埋め込み(1,790 行ほど)は、合わせて数分の見込み。DB は 70〜100 MB ほど増える(2026-12-28。手元の予行で 67 MB、何度も取り込み直した Staging の表は索引と合わせて 98 MB)
- 自動のバックアップは毎日 1:56 JST、7 日分。PITR(時刻を選んで戻す)は無効

リポジトリが公開なので、本番の件数はここに書かない(手順 1 で数え、手元に控える)。

| 変わるもの | 戻せるか |
|---|---|
| `users.role` の `SOS`・`SUPPORTER` が `PERSON` に(`ADMIN` はそのまま) | 前の値が残らない → 手順 3 で写しを取る |
| `users.city`(自由入力)を消す(`v2_20`) | 戻らない(「住所は持たない」の決まり。`v2_19` が一覧の市区町村に当たるものをコードに移す) |
| 団体のメンバーの `ADMIN` を `OWNER` に(`v2_13`) | 監査ログに残る |
| 今ある団体がすべて承認済み(`APPROVED`)になる | 列を足すだけ |
| 相談・申し出・やり取り | 行は消えない(列と指標の表を足すだけ) |

手順:
1. 読み取りで、役割・相談の状態・申し出の状態・団体のメンバーの役割ごとの件数を控え、次の 2 つを見る。**18 歳未満の持ち主の相談が 1 件でもあれば止める**(`v2_02` は「生年月日を持つ人は 0 人」を前提に 18 歳未満の印を写さないが、本番には生年月日を持つ人がいる。2026-12-15 は 18 歳未満 0 人)
   ```sql
   select count(*) from cases c join users u on u.id = c.owner_user_id
   where u.birth_date is not null and age(c.created_at::date, u.birth_date) < interval '18 years';  -- 0 であること
   select count(*) from users where locale not in ('ja','en','es','zh','ko','vi','id');             -- 0 であること
   ```
2. メンテナンスモードにする(§6)。その日の 1:56 のバックアップが `COMPLETED` かを Supabase の画面(Database → Backups)で見る。バックアップのあとに増えた行があるか(`created_at` の件数)も見る
3. 役割の写しを取る
   ```sql
   create table public.v1_users_role_backup as select id, role from public.users;
   alter table public.v1_users_role_backup enable row level security;
   ```
4. `migrations/v2_01`〜`v2_53` を番号の順に 1 本ずつ流す(流す前に `migrations/` を見て、番号が増えていれば最後の番号まで)。1 本ずつトランザクションなので、エラーが出たらそこで止めて先に進まない。**v2 のコードより先に、すべて流し終える**(`v2_26` と `v2_27` の前にコードを出すと、`/api/me` が落ちて、ログインした人の画面が開かない。`v2_28` の前に出すと、相談の画面が開かず、退会もできない。`v2_29` の前に出すと、退会ができない。`v2_30` の前に出すと、相談を取り消せない。`v2_31` の前に出すと、支え手の電話番号の確認を保存できない)。`v2_32` は `auth.identities` の TRIGGER 権限が要る(§2.5)。`v2_33` の前に出すと、前からの相談のうち命や暴力のことを書いたものが、2段階認証なしで読めてしまう。`v2_34` の前に出すと、支える側のホームとやりとりの一覧が開かない。`v2_35` の前に出すと、相談・書き足し・やりとり・代理の登録・お問い合わせを保存できない。`v2_36` の前に出すと、申し出を取り下げも見送りもできない。`v2_37` の前に出すと、団体への招待を受けられない。`v2_39` の前に出すと、運営が指標を仕分けられない。`v2_42` の前に出すと、「マイページ」の通知設定が開かない。`v2_43` の前に出すと、個人の支え手の申し出がある相談と、運営の相談の画面が開かず、退会で消すファイルも消えない。`v2_44` の前に出すと、支援団体のページと公開ページが開かない。`v2_46` の前に出すと、「わたしの社会貢献」・証明書・公開した記録が開かない。`v2_47` の前に出すと、支える側のホームと相談の画面が開かない。`v2_48` の前に出すと、運営が団体に伝えたことが相談者に知らされない。`v2_49` の前に出すと、相談の画面が開かず、分類・提案・要約も作れない。`v2_50` の前に出すと、解決のあとに別の文が送られるたびに運営への知らせが届く。`v2_51` の前に出すと、支援団体のメンバーの画面が開かない。`v2_51` は、流したときに `WARNING` が出ていないかを見る(出たら、合わない行を直して流し直す)。`v2_38` は、流す人の権限と、そろえる行の件数を、ファイルの冒頭の SQL で先に見る。人の少ない時刻に流し、`lock timeout` で止まったら(何も変わっていない)もう一度流す。**`v2_36`・`v2_37` の冒頭の件数の SQL は、v1 の形の DB では列がなくてエラーになる。`v2_35` まで流したところで見る**(2026-12-28 に手元で確かめた)。`v2_41` の冒頭の件数の SQL も同じで、`v2_40` まで流したところで見る
5. 確かめる
   ```sql
   select role, count(*) from users group by 1;                    -- PERSON = 手順 1 の SOS + SUPPORTER、ADMIN は同じ
   select status, count(*) from cases group by 1;                  -- 手順 1 と同じ
   select count(*) from cases where not is_sensitive;                 -- 0(v1 の相談はすべて機微。v2_33)
   select vetting_status, count(*) from organizations group by 1;  -- APPROVED だけ。数は手順 1 の団体と同じ
   select count(*) from municipalities;                            -- 1912
   ```
6. 掲載台帳を入れる。ドライランの件数(新規 = 公開可、更新 0)を見てから `--apply`。`directory_entries.jsonl` は directory-data の main で `npx tsx scripts/export/build.ts` を流して作り直したもの。本番の秘密キーは環境変数でその場だけ渡し、ファイルに残さない
   ```bash
   npx tsx scripts/import-directory-entries.mts <directory_entries.jsonl> [--apply]
   ```
7. 埋め込みを作る(§5.4、`--env production`)。ドライランの「作り直す」が 0 行になるまで
8. v2 を出す(§5.6 の当日の 3 から)。画面を確かめてからメンテナンスモードを外す

戻し方:
- 手順 4 の途中で止まった・v2 を出す前に取りやめる: Supabase の画面でその日のバックアップに戻す(v1 の関数・制約も v2 が置き換えているので、SQL で 1 つずつ戻さない)。手順 2 で見た、バックアップのあとに増えた行は失われる
- v2 を出したあと: 戻すと v2 で入った相談が消えるので、戻さずに直す
- 切り替えから 1 か月たって問題がなければ `drop table public.v1_users_role_backup;`

### 5.6 切り替え当日の通しの手順(#191)

DB の中の手順は §5.5、規約の確定は §4.1、ボットよけは §2.3。ここは、それらを当日にどの順でつなぐかを書く。
**本番に触る手順(前日までの 6 と、当日の全部)は、内容と時刻を見せて、明示の OK をもらってから始める。** 2027-01-04 の分は、前日の夜に岡本さんからまとめて OK をもらい、Claude が進める(2026-12-31 岡本さん)。OK をもらった手順に無い操作が要るときは、止めて聞く。

- **DB の移行を流す人**: 代表の了承と、当日の岡本さんの OK をもらってから、Claude が Supabase の CLI で流す(§5.1 の 4)
- **時刻の目安**(2027-01-04、JST): 6:00 に当日の 1 を始め、8:00 ごろに 11 の公開。1 時間のメールの数の上限(当日の 4 の中)は、前日の夜に済ませておく。**確かめることが 1 つでも通らなければ公開せず、メンテナンスのまま止めて、直して公開するか v1 に戻すかを岡本さんが決める**(戻し方は「うまくいかないとき」)

考え方:
- 本番の Worker は、秘密の値 `MAINTENANCE_MODE=true` を入れたまま先に出しておく。Worker の Secret は入れる・消すとすぐに変わるので、公開はこの値を消すだけになる(デプロイし直さない)
- `CRON_SECRET` を入れるまで、毎日の処理は動かない(`worker/index.ts`)。DB を移す前に毎日の処理が古い DB に触るのを、これで止める
- 本番のルート(`app.samasama.site/*`)は `wrangler.jsonc` にあるが、DNS が Vercel 向きのあいだは通らない

#### 前日までに済ませること

1. GitHub の Environment `production` の変数: `NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_ANON_KEY`(本番の公開キー)・`NEXT_PUBLIC_TURNSTILE_SITE_KEY`(本番用の部品)。`NEXT_PUBLIC_LINE_LOGIN_ENABLED` は本番の LINE のチャネルができたら `true`。`NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED`(`true`)と `NEXT_PUBLIC_GOOGLE_CLIENT_ID`(`ops/supabase-auth/production` の `client_id` と同じ値)は、ポリシーを直したら入れる(§2.4。本番用のクライアントは 2026-12-28 に作った。ブランドの確認は待たなくてよい)。どちらも、間に合わなければ入れない(ボタンが出ないだけで、メールのコードで入れる)
2. Worker の Secret(`npx wrangler secret put <名前> --env production`): `SUPABASE_SERVICE_ROLE_KEY`・`ANTHROPIC_API_KEY`・`DISCORD_OPS_WEBHOOK_URL`・`DISCORD_OPS_APPLICATION_WEBHOOK_URL`・`MAINTENANCE_MODE`(`true`)・`MAINTENANCE_BYPASS_TOKEN`(長い乱数)。LINE を使うなら `LINE_LOGIN_CHANNEL_SECRET`(ID は `wrangler.jsonc` の production の vars)。**`CRON_SECRET` と `TURNSTILE_SECRET_KEY` はまだ入れない。`DEV_PASSWORD` は入れない**
3. Vercel の Production の環境変数に `MAINTENANCE_BYPASS_TOKEN` があるかを見る(`MAINTENANCE_MODE` はもう入っている。当日に `true` に書き換える)
4. `migrations/` の `v2_01` から最後の番号までを、本番と同じ形の作り物のデータに手元で通しで流す(§5.5)
5. 規約 3 冊を確定させる(§4.1)
6. 試しに本番の Worker を出す: リポジトリの変数 `CF_PRODUCTION_DEPLOY` を `true` にし、`gh workflow run deploy-cloudflare.yml --ref dev -f target=production -R samasama20260101/sdgs-matching-platform` で動かす(**`--ref dev` を必ず付ける。** 付けないと main を見に行くが、切り替えの前の main にはこのワークフローがない)。`https://samasama-app-production.samasama.workers.dev/api/health` が `maintenance: true` を返し、ほかの画面がメンテナンスの案内になるのを見る。見たら `CF_PRODUCTION_DEPLOY` を `false` に戻す(当日より前に main を動かしても出ないように)。ルートの作成で権限のエラーが出たら、`CLOUDFLARE_API_TOKEN` に samasama.site の Workers Routes の Edit を足す

#### 当日の順番

| | すること | 済んだと言える状態 |
|---|---|---|
| 1 | v1 を止める: Vercel の Production の `MAINTENANCE_MODE`(もう入っている)を `true` に書き換えて再デプロイ | `https://app.samasama.site/api/health` が `maintenance: true` |
| 2 | DB を移す: §5.5 の手順 1〜7(件数 → 写し → `v2_01` から最後まで → 確かめ → 掲載台帳 → 埋め込み) | §5.5 の確かめの件数が合う |
| 3 | DB に 2 つ入れる: コーディネーターの本契約の年額(§5.3.1)と、岡本さんの運営アカウント(先に代表の了承をもらう。管理 API の `auth.admin.createUser()` で作り、`users` に `role = 'ADMIN'` の行を足す。SQL だけで作らない。認証アプリの登録は、6 で初めて入ったとき) | `coordinator_plans` の `ANNUAL` に値がある。`users` の `ADMIN` が 1 つ増えている |
| 4 | Auth を v2 にする: `config diff` で変わる項目を見てから `config push --workdir ops/supabase-auth/production`(captcha は `false` のまま。渡す値と変わる項目は下)。先に Supabase の画面で 1 時間のメールの数を 300 以上にする(§2.5)。LINE を使うなら `line-provider.mjs` を本番の値で流す | もう一度 `config diff` をして、書いた項目の差がない(`double_confirm_changes` も。`mailer_autoconfirm` は push の前から `false` なので、判定に使わない。§2.5)。**文面の中身は diff に出ない**ので、6 で届いたメールを目で見る |
| 5 | `CF_PRODUCTION_DEPLOY` を `true` にし、dev → main の PR をマージする(2027-01-04 の 1 回だけ、岡本さんに任された Claude が行う。ふだんは代表か岡本さんが GitHub の画面で) | Actions の production のデプロイが成功。Vercel も main を拾って出し直すが、`MAINTENANCE_MODE` のままなので表には出ない |
| 6 | DNS を替える前に確かめる: `https://samasama-app-production.samasama.workers.dev/api/maintenance-bypass?token=<値>&redirect=/` を開き、下の「確かめること」の 1〜5 を見る | 1〜5 が通る。**Google のボタンとボットよけの部品は、ここでは動かなくて正しい**(どちらも `app.samasama.site` だけを登録しているため。コードは印なしで届く)。この 2 つは 8 と 9 で見る |
| 7 | DNS を替える: Cloudflare の samasama.site の `app` を、同じレコードのまま `AAAA` `100::`(プロキシ済み)に書き換える(消して作り直さない。消すと、その間に引いた人が 30 分ほど開けなくなる)。前の値(CNAME の向き先・TTL)は控えておく | `curl -sI https://app.samasama.site/` の `server` が `cloudflare` |
| 8 | `app.samasama.site` で「確かめること」を全部見る(通り抜けの Cookie はアドレスごとなので、開き直す)。Google でも入る | 全部通る。Google で入れて、Google の画面に `supabase.co` が出ない |
| 9 | ボットよけ: ログインの送信に `captcha_token` が入っているのを見てから、`TURNSTILE_SECRET_KEY` を Worker に入れ、`config.toml` の `[auth.captcha]` を `true` にして push する(§2.3。環境変数は 4 と同じ 5 つ)。**同じ変更を、その日のうちに PR で dev に入れる**(忘れると、次にだれかが push したときにボットよけが切れる) | メールのコードがふつうに届く。印のない送信は断られる。dev の `config.toml` も `true` |
| 10 | 毎日の処理を動かす: `CRON_SECRET` を Worker に入れ、**間を空けずに 11 へ進む**(止めているあいだは `/api/cron/*` も 503 を返すので、処理は動かない) | `npx wrangler secret list --env production` に `CRON_SECRET` がある。動いたかは公開のあとに見る |
| 11 | 公開する: `npx wrangler secret delete MAINTENANCE_MODE --env production` | Cookie のないブラウザで入口が開き、`/api/health` が `maintenance: false` |

**当日の 4 で渡す値と、変わる項目**

`config.toml` の `env()` は 5 つ。captcha が `false` のままでも、**5 つとも環境変数で渡す**。シークレット 3 つ(`TURNSTILE_SECRET_KEY`・`GOOGLE_OAUTH_CLIENT_SECRET`・`TWILIO_AUTH_TOKEN`)は、欠けていても違っていても `config diff` に出ないので、push の前に自分で確かめる。

| 変数 | 値 |
|---|---|
| `TURNSTILE_SECRET_KEY` | 本番用の部品のもの |
| `GOOGLE_OAUTH_CLIENT_SECRET` | 本番用のクライアントのもの(§2.4 の 8) |
| `TWILIO_ACCOUNT_SID`・`TWILIO_VERIFY_SERVICE_SID`・`TWILIO_AUTH_TOKEN` | Staging と同じ |

**`.env.workers-staging.local` を丸ごと読み込まない。** `TURNSTILE_SECRET_KEY` と `GOOGLE_OAUTH_CLIENT_SECRET` は同じ名前で Staging の値が入っているので、本番のボットよけと Google のログインが動かなくなる。

初めての push で変わるのは次の 18 項目(2026-12-28 の `config diff` で `declared: true` のもの)。ほかの項目が出たら、push せずに理由を調べる。`declared: false` の差は、`config.toml` に書いていない項目なので書き換わらない。
- `auth` の `site_url`・`additional_redirect_urls`・`enable_manual_linking`
- `auth.email` の `otp_length`・`otp_expiry`・`double_confirm_changes`、`notification.email_changed` の `enabled`・`subject`、`template` の `confirmation`・`magic_link`・`email_change` の `subject`
- `auth.external.google` の `enabled`・`client_id`・`skip_nonce_check`
- `auth.sms` の `enable_signup`、`twilio_verify` の `enabled`・`account_sid`・`message_service_sid`

**確かめること**
1. 入口・規約 3 冊・お知らせ・体験ページが、3 言語で開く。セキュリティヘッダー 4 つがある
2. メールのコードでログインでき、6 けたのコードと新しい文面が届く。LINE(使うなら)で入れる
3. 前からの利用者のアカウントで入ると、同意の画面が出て、同意すると相談の一覧が前と同じに見える
4. 運営のアカウントで入り、認証アプリを登録して、相談と審査の画面が開く
5. 確認用のアカウントで相談を 1 件届け、別の確認用のアカウントで申し出て、選び、やりとりを 1 通ずつ送る。運営への知らせが Discord に届く。終わったら、相談を取り下げ、2 つのアカウントを退会して消す
6. 電話番号の確認の SMS が届く(1 通だけ)

#### うまくいかないとき

| いつ | 戻し方 |
|---|---|
| 1〜4 の途中 | §5.5 の「戻し方」(その日のバックアップに戻す)→ Auth を v1 の値に戻す(4 の前の `config diff` の結果を控えておく)→ Vercel の `MAINTENANCE_MODE` を `false` に戻して再デプロイ |
| 5〜8 | メンテナンスのまま直す。DNS だけ戻しても、DB が v2 なので v1 の画面は動かない。岡本さんが戻すと決めたら、上の行と同じに全部戻し、main は `git revert` の PR で v1 に戻す(DNS は控えた CNAME に書き戻す) |
| 11 のあと | 戻すと v2 で入った相談が消えるので、戻さずに直す。急ぐときは `MAINTENANCE_MODE` を入れ直して止める |

#### 公開のあと
- 手伝いの募集(#242)を開ける日を決めて、`RECRUITMENTS_OPEN` を Secret で入れる(§5.9)。公開の日に開けなくてもよく、開けるまでは画面に何も出ない。`v2_45`・`v2_46` は、開けなくても当日の 2 で流す
- 次の毎時(JST 8:00〜20:00): Workers Logs に `/api/cron/reply-reminders` と `/api/cron/news-mail` の `[cron] … status=200` が出る。翌朝を待たずに、毎日の処理が動くことを確かめられる
- **2027-02-03 まで: v1 で取得した氏名・電話番号・住所・性別・生年月日を消す。** プライバシーポリシー第1条で、施行日(2027-01-04)から 30 日以内に削除すると約束している。消す移行 `v2_90_drop_pii.sql` はまだない。作って Staging で確かめてから、本番に流す(§5.1)
- 翌朝: 毎日の処理のログ(JST 2:00 と 8:00)、運営への知らせ、Workers Logs のエラーを見る
- 1 週間: Vercel はメンテナンスのまま残し、問題がなければ止める。`workers_dev` を `false` にし、`additional_redirect_urls` から workers.dev を外す
- この文書の §2(環境の表)・§6(メンテナンスのかけ方)・§9 を、Workers だけの形に直す

### 5.7 退会した人から、残した相談を消してほしいと言われたとき(#224)

プライバシーポリシーで、削除の求めに応じると約束している。退会でメールアドレスも呼び名も消えているので、本人しか知らないことを聞いて確かめる。

1. お問い合わせの返信で、相談を届けた時期・住んでいた地域・相談の内容・退会した時期を聞く。**こちらから相談の内容や候補を言わない**
2. 退会した相談を時期で絞り、題で当たりを付ける(読み取りだけ)。本文は運営の画面 `/admin/cases/<id>` で読む(開いた記録が残る)

   ```sql
   SELECT id, display_id, created_at, consultee_withdrawn_at, region_code, title FROM cases
   WHERE consultee_withdrawn_at IS NOT NULL AND title <> '' AND created_at >= '2027-01-01' AND created_at < '2027-02-01'
   ORDER BY created_at LIMIT 20;
   ```

3. 聞いたことがどれも合い、1 件に決まったら消す。食い違う・決めきれないときは消さず、もう少し聞く。会社・地域の相談では、所属していたことも聞く
4. SQL Editor で流す(消すと戻せない。本番は代表者が内容を確かめて流す)

   ```sql
   SELECT erase_withdrawn_case('<相談の id>');
   ```

   `ok` が返れば、題・本文・書き足し・訳・地域・分類・提案・評価の言葉・取り消した理由が消えている。`NOT_WITHDRAWN` は退会していない相談で、何も変わらない。消したことは `audit_logs`(`case.erase_withdrawn`)に残る
5. 消したことを返信する。番号・状態・日時・指標と、だれの相談か分からない形の要約は残ることも伝える

### 5.8 利用者の 1 人を止める・戻す

規約違反などで 1 人の利用を止めるときの手順。運営の画面はまだないので、SQL で行う。根拠は利用規約 第7条1項(違反したときの利用停止)と第11条(反社会的勢力)。団体ごと止めるときは、この節でなく `/admin/vetting` の「停止する」を使う。

- 本番の DB を変えるので、代表者の許可をもらい(§1)、project ref が本番(`vxcoivgulfkpblqrawif`)なのを見てから流す。SQL Editor で、`<…>` を書き換えて 1 つずつ流す
- **`users` の行は消さない**

#### 止める前に確かめる

1. 本人を 1 人に決める。1 行だけ返り、番号とメールアドレス(LINE だけの人は空)が違反した人のものと合い、`role` が `PERSON`、`withdrawn_at` が空、`is_suspended` が `false` なら進む。以下はここで出た `id` を使う

   ```sql
   SELECT u.id, u.display_id, u.display_name, u.role, u.is_suspended, u.withdrawn_at, a.email
   FROM users u LEFT JOIN auth.users a ON a.id = u.auth_user_id
   WHERE u.display_id = '<USR-番号>' OR a.email = '<メールアドレス>';
   ```

2. 入っている団体を見る。`other_owners` は、本人のほかに退会も停止もしていない管理者の数、`others` は同じ条件のメンバーの数(管理者を含む)。0 行なら 3 に進む

   ```sql
   SELECT g.id AS organization_id, g.name, g.contact_email, m.role,
     count(o.id) FILTER (WHERE o.role = 'OWNER') AS other_owners, count(o.id) AS others
   FROM organization_memberships m JOIN organizations g ON g.id = m.organization_id AND g.status = 'ACTIVE'
   LEFT JOIN (SELECT x.* FROM organization_memberships x JOIN users u ON u.id = x.user_id
     WHERE x.status = 'ACTIVE' AND u.withdrawn_at IS NULL AND u.is_suspended IS NOT TRUE) o
     ON o.organization_id = m.organization_id AND o.user_id <> m.user_id
   WHERE m.user_id = '<利用者の id>' AND m.status = 'ACTIVE'
   GROUP BY g.id, g.name, g.contact_email, m.role;
   ```

   `role` が `OWNER`(管理者)で `other_owners` が 0 なら、止めると団体を管理する人がいなくなる。先に、`others` の数に当てはまるほうを済ませる。
   - `others` が 1 以上: 引き受けるメンバーを決め、その人の了解をもらって管理者にする

     ```sql
     UPDATE organization_memberships SET role = 'OWNER'
     WHERE organization_id = '<団体の id>' AND user_id = '<引き受ける人の id>' AND status = 'ACTIVE' RETURNING id, role;
     ```

   - `others` も 0: 団体も `/admin/vetting` で止める

   団体を止めないときに `contact_email` が本人のアドレスなら、残る管理者に、団体のページで替えてもらう(団体への知らせが届き続けるため)
3. 進んでいる相談を見る

   ```sql
   SELECT '相談した' AS side, c.id, c.display_id, c.status FROM cases c
   WHERE '<利用者の id>' IN (c.owner_user_id, c.assignee_user_id) AND c.status IN ('OPEN', 'MATCHED')
   UNION ALL
   SELECT CASE o.status WHEN 'ACCEPTED' THEN '支援中' ELSE '申し出中' END, c.id, c.display_id, c.status FROM offers o JOIN cases c ON c.id = o.case_id
   WHERE o.supporter_user_id = '<利用者の id>' AND o.status IN ('PENDING', 'ACCEPTED') AND c.status IN ('OPEN', 'MATCHED');
   ```

   「支援中」「申し出中」は、止めると相談者が待たされる相談(6・7 で片付ける)。「相談した」の行があれば、中身を `/admin/cases/<相談の id>` で見る(開いた記録が残る)。命や安全にかかわるときは、窓口につながっているかを代表者と確かめてから止める

#### 止めると起きること

| だれ・何 | どうなるか |
|---|---|
| 本人 | 次の操作から、すべて断られる。画面を開き直すと「このアカウントは、いま使えなくなっています。お問い合わせから運営にご連絡ください」と出る。開いたままの画面には、読み込み済みの内容が残る。退会も自分ではできないので、求められたら問い合わせで受ける |
| 相手(相談者・支え手) | 止めたことは知らされない。やりとりと名前は残り、返事が来なくなる。個人の支え手の、まだ選ばれていない申し出は、相談者の画面から消え、申し出の数にも入らない(戻すと、また出る)。もう戻さないと決めて支援中の相談から外すと(手順 7)、「支え手が申し出を取り下げました」とやりとりに出る |
| 支援中の相談の中心 | 止めた個人の支え手か、動ける人(退会も停止もしていない人)がいなくなった団体が中心なら、ほかの動ける支え手のうち、いちばん早く選ばれた人に移る。いなければ、そのまま |
| 社会貢献の記録 | 公開が止まり、公開ページは開けなくなる。記録そのものは残る |
| 手伝いの応募(#242) | 手伝いの日が今日よりあとのもの(今日を含む)は取り消しになる。参加が決まっていた募集の団体には、参加の取り消しをメールで知らせる(団体の連絡先と、「メール」の通知をオンにしている担当者。件名と本文に名前は書かない。SQL で止めたときに届くのは、次の朝 2 時の処理のとき)。団体に渡した写しは消さない |
| 本人が相談した支援中の相談 | そのまま続き、支え手は書き込める。動きが 30 日なければ自動で終わる |
| メール | 本人への知らせは止まる(ログインのコードは届く)。団体の連絡先のメールへの知らせは止まらない |

#### 止める

4. 止めて、記録を残す。1 行返れば止まっている。0 行なら何も変わっていないので、1 に戻る

   ```sql
   WITH stopped AS (
     UPDATE users SET is_suspended = true, updated_at = now()
     WHERE id = '<利用者の id>' AND role = 'PERSON' AND withdrawn_at IS NULL AND is_suspended IS NOT TRUE RETURNING id
   ), cancelled AS (
     UPDATE organization_invitations SET status = 'CANCELLED', updated_at = now()
     WHERE invited_by_user_id IN (SELECT id FROM stopped) AND status = 'PENDING' RETURNING id
   )
   INSERT INTO audit_logs (action, target_table, target_id, metadata)
   SELECT 'person.suspend', 'users', id, jsonb_build_object('reason', '<条番号だけ。例: 利用規約 第7条1項>', 'approved_by', '<許可した人>', 'inquiry', '<問い合わせの番号>',
     'cancelled_invitations', (SELECT count(*) FROM cancelled))
   FROM stopped RETURNING target_id, metadata;
   ```

5. 本人が個人として出した受付中の相談を、支え手の一覧から外す。相談していなければ 0 行

   ```sql
   WITH hidden AS (
     UPDATE cases SET visibility = 'UNLISTED', updated_at = now()
     WHERE owner_user_id = '<利用者の id>' AND subject_type = 'PERSON' AND status = 'OPEN' AND visibility = 'LISTED' RETURNING id
   )
   INSERT INTO audit_logs (action, target_table, target_id, metadata)
   SELECT 'case.unlist', 'cases', id, jsonb_build_object('user_id', '<利用者の id>') FROM hidden RETURNING target_id;
   ```

6. 確かめる。`is_suspended` が `true`、`public_records` が 0。`stuck_cases`(動ける支え手がいなくなった支援中の相談の数)が 1 以上なら、相談者を待たせないよう、戻すかどうかを早めに決める

   ```sql
   SELECT u.is_suspended,
     (SELECT count(*) FROM record_publications r WHERE r.user_id = u.id) AS public_records,
     (SELECT count(DISTINCT o.case_id) FROM offers o JOIN cases c ON c.id = o.case_id AND c.status = 'MATCHED' AND c.consultee_withdrawn_at IS NULL
       WHERE o.status = 'ACCEPTED' AND (o.supporter_user_id = u.id OR o.supporter_organization_id IN (SELECT organization_id FROM organization_memberships WHERE user_id = u.id AND status = 'ACTIVE'))
         AND NOT EXISTS (SELECT 1 FROM offers x WHERE x.case_id = o.case_id AND x.status = 'ACCEPTED' AND offer_is_active(x))) AS stuck_cases
   FROM users u WHERE u.id = '<利用者の id>';
   ```

#### もう戻さないと決めたとき

止めただけでは、本人は支援中の相談から外れず、団体での受け持ちも移らない。次の 2 つを流すと、**利用を戻しても受け持ちは元に戻らない**ので、調べているあいだは流さない。

7. 個人の支え手としての申し出を取り下げ、支援中の相談から外す。ほかに支え手がいなければ、相談は受付中に戻る。`{"ok": true}` が返れば外れている。`REPORT_PENDING` は、解決の報告への相談者の返事を待っている相談なので、そのままでよい

   ```sql
   SELECT o.case_id, withdraw_offer(o.id, o.supporter_user_id, '運営が利用を止めたため') FROM offers o JOIN cases c ON c.id = o.case_id
   WHERE o.supporter_kind = 'INDIVIDUAL' AND o.supporter_user_id = '<利用者の id>' AND o.status IN ('PENDING', 'ACCEPTED') AND c.status IN ('OPEN', 'MATCHED');
   ```

8. 団体で受け持っていた相談と申し出を、いちばん前からいる動ける管理者に移す(団体ごとに流す)。移ったものがあれば、`audit_logs` に `organization.work_handover` が残る

   ```sql
   SELECT hand_over_member_work('<団体の id>', '<利用者の id>');
   ```

#### 戻す

9. 戻して、記録を残す。`id` は 1 の SQL で調べる。1 行返れば戻っている。退会した人は戻せず、0 行になる

    ```sql
    WITH restored AS (
      UPDATE users SET is_suspended = false, updated_at = now()
      WHERE id = '<利用者の id>' AND withdrawn_at IS NULL AND is_suspended RETURNING id
    ), listed AS (
      UPDATE cases SET visibility = 'LISTED', updated_at = now()
      WHERE owner_user_id IN (SELECT id FROM restored) AND visibility = 'UNLISTED'
        AND id IN (SELECT target_id FROM audit_logs WHERE action = 'case.unlist' AND metadata ->> 'user_id' = '<利用者の id>') RETURNING id
    )
    INSERT INTO audit_logs (action, target_table, target_id, metadata)
    SELECT 'person.unsuspend', 'users', id, jsonb_build_object('reason', '<戻す理由>', 'approved_by', '<許可した人>', 'listed_cases', (SELECT count(*) FROM listed))
    FROM restored RETURNING target_id, metadata;
    ```

本人はそのまま使えるようになり、一覧から外した相談も戻る。次のものは戻らない。

- 社会貢献の記録の公開: 本人が公開し直す。URL は変わる
- 中心の支え手: 移った先のまま(`audit_logs` の `case.lead_handover`)
- 7 で取り下げた申し出: 本人がもう一度申し出る
- 取り消した団体への招待: 出し直す
- 取り消しになった手伝いの応募: 参加が決まっていた募集には応募し直せない。返事を待っていた募集には、締め切りの前なら本人がもう一度応募できる
- 8 で移した受け持ち: 支えている相談は、団体の管理者が相談の画面で受け持つ人を替える。団体として相談した側の担当は画面で替えられないので、`audit_logs` の `organization.work_handover` にある id で戻す
- 2 で管理者にした人: 元の役割に戻すなら、団体の管理者が団体の画面で変える
- 2 で止めた団体: `/admin/vetting` で停止を解く

この人を止めた・戻した・受け持ちを移した記録は、次で読める。

```sql
SELECT created_at AT TIME ZONE 'Asia/Tokyo' AS jst, action, metadata FROM audit_logs
WHERE target_id = '<利用者の id>' AND action IN ('person.suspend', 'person.unsuspend', 'organization.work_handover') ORDER BY created_at;
```

### 5.9 手伝いの募集と応募(#242)

`migrations/v2_45_recruitments.sql`・`v2_46_recruitment_records.sql` を流してから、コードを出す。流しただけ・出しただけでは、画面には何も出ない。`v2_46` の前にコードを出すと、手伝いを使っていない人も「わたしの社会貢献」・証明書・公開した記録を開けない。

**開ける・閉じる**。決めるのは `RECRUITMENTS_OPEN` だけで、`true` のときだけ開く(`src/lib/recruitmentsOpen.ts`)。

- Staging: `wrangler.jsonc` の vars に `true` を書いてあり、デプロイすると開く。閉じるときは、その行を消してデプロイする
- 本番を開ける: `npx wrangler secret put RECRUITMENTS_OPEN --env production`(値は `true`)。デプロイし直さなくてよい。支える側の「探す」に「手伝いの募集」が出れば開いている(開いたままの画面は読み込み直す)
- 閉じているあいだに募集の画面の URL を直接開くと、「手伝いの募集は準備中です」と出る(`RecruitmentGate`・`/admin/recruitments`)
- 本番を閉じる: `npx wrangler secret delete RECRUITMENTS_OPEN --env production`。募集・応募は消えずに残る。応募した本人だけは、自分の応募とやりとりを見て、取り下げと参加の取り消しができる(支え手向け利用規約 第5条4項)。やりとりを書くこと・応募・確定はできず、団体と運営には何も見えない。参加が決まっている人がいるときは、先に団体と本人に知らせる
- Staging に同じ名前の Secret を入れない。本番の vars に書かない(vars と Secret の両方にあるとぶつかり、デプロイか Secret の登録が失敗する)
- 閉じているあいだも、退会・利用停止・団体の停止で応募と募集を片付ける DB の trigger と、90 日の片付けは動く。社会貢献の記録に入った手伝いも、「わたしの社会貢献」・証明書・公開した記録に出たまま

**参加が決まったあと**。
- 確定(「来てくれた」「来なかった」)は、団体のメンバーが手伝いの日から行う。確定すると団体は変えられず(誤りは、運営が下の手順で直す)、操作は `audit_logs`(`recruitment.settle`)に残る。手伝いの日から 90 日のうちに確定しなかった人には、記録が付かない
- 手伝いの日から 3 日たっても、参加が決まった人の確定が残っている募集は、毎日の処理が団体に 1 度だけメールで知らせる(`take_settle_reminders`。送った印は `recruitments.settle_reminded_at`)。宛先は募集を出した人で、もうメンバーでなければ管理者全員(「メール」の通知をオンにしている人にだけ届く)と、団体の連絡先のメール。応募が来た知らせと同じ。入口が閉じているあいだは送らず、開けたあとに送る。ログの `settleReminders` が、その日に取り出した募集の数
- 90 日の片付けは、毎日の処理(`/api/cron/auto-close-cases`)が行う。手伝いの日(期限までの手伝いは期限の日)から 90 日目の日本時間の日に、団体に渡した写しとやりとりを消す。募集・応募の状態・社会貢献の記録は残る。1 日に最大 1 万件で、残りは次の日に続ける。ログの `erasedRecruitments` が、その日に片付けた募集の数

**1 件の募集を止める**。`/admin/recruitments` の「この募集を停止する」。元に戻せない。応募した人には、アプリで中止と出る。「メール」の通知をオンにしている人には、メールも届く。理由は `audit_logs`(`admin.recruitment_stop`)にだけ残る。運営の画面には、応募した人の名前も内容も出さない。

**退会・利用停止・年齢の変更・団体の停止が失敗するようになったとき**。`v2_45` のファイルの冒頭にある 3 行(`DROP TRIGGER`)を流すと、元の動きに戻る。原因を直したら `v2_45` を流し直し、続けて次を流す。外していたあいだに退会した人の写しを消し、支えられなくなった人の応募と、止めた団体の募集を片付ける。何度流しても同じ結果になる。

```sql
UPDATE users u SET is_suspended = is_suspended WHERE id IN (SELECT user_id FROM recruitment_applications) AND NOT person_may_support(u);
UPDATE supporter_profiles SET status = status WHERE user_id IN (SELECT user_id FROM recruitment_applications) AND status <> 'ACTIVE';
SELECT cancel_open_applications(a.user_id, false) FROM (SELECT DISTINCT user_id FROM recruitment_applications) a WHERE NOT EXISTS (SELECT 1 FROM supporter_profiles p WHERE p.user_id = a.user_id);
UPDATE organizations g SET status = status WHERE id IN (SELECT organization_id FROM recruitments) AND NOT is_listed_supporter(g);
```

**手伝いの記録を取り消す**(虚偽だったとき。支え手向け利用規約 第6条6項)。画面はない。元に戻せないので、本番では対象と理由を見せて、直前に明示の OK をもらう。応募の番号を次で調べる。名前を出さずに、募集と人の番号で確かめる。

```sql
SELECT a.id AS application_id, a.user_id, a.settled_at, r.title FROM recruitment_applications a JOIN recruitments r ON r.id = a.recruitment_id WHERE a.recruitment_id = '<募集の番号>' AND a.status = 'ATTENDED';
SELECT revoke_help_record('<application_id>', '<運営の users.id>', '<理由>');
```

`{"ok": true}` が返れば済み(2 回流しても 1 回分)。記録の行は消さず、取り消しの行を足す。本人の「わたしの社会貢献」・証明書・公開した記録の回数から外れ、本人の応募の画面には、運営が取り消したと出る。理由は `audit_logs`(`admin.help_record_revoke`)にだけ残る。渡し済みの証明書は、紙や PDF では変わらない。

**「来なかった」の誤りを直す**(団体が押し間違えたとき)。画面はない。本人からのお問い合わせだけで直さず、団体に事実を確かめてから流す。本番では対象と理由を見せて、直前に明示の OK をもらう。

```sql
SELECT a.id AS application_id, a.user_id, a.settled_at, r.title FROM recruitment_applications a JOIN recruitments r ON r.id = a.recruitment_id WHERE a.recruitment_id = '<募集の番号>' AND a.status = 'ABSENT';
SELECT correct_absence('<application_id>', '<運営の users.id>', '<理由>');
```

`{"ok": true}` が返れば済み(2 回流しても 1 回分)。応募は「来てくれた」になり、本人の記録に 1 回加わる。本人にはメールで知らせない。理由は `audit_logs`(`admin.absence_correct`)にだけ残る。退会した人(`WITHDRAWN`)・90 日の片付けのあと(`FINISHED`)・取り消した記録(`REVOKED`)は断る。

**`v2_46` を戻す**。先にアプリを前の版に戻してから、ファイルの冒頭の「戻し方」を流す。手伝いの記録は消え、確定した応募の状態は残る。`v2_45` も戻すときは、`v2_46` を先に戻す。

### 5.10 スマホへの通知(Web Push)

決めるのは、鍵の 3 つ(`WEB_PUSH_VAPID_*`)があるかだけ(`src/lib/webPushKeys.ts`)。DB の移行はない(`push_subscriptions` と `notification_prefs.push_enabled` は `v2_01` からある)。

**ホーム画面に追加したときの開き方**。iOS 26 からは、鍵がなく manifest の `display` が `browser` でも、ホーム画面に追加したサイトは既定でアプリとして開く(「Web アプリとして開く」が初めからオン)。iOS 18 までの iPhone と Android では、鍵を入れて `display` が `standalone` になった環境でだけ、アプリとして開く。どちらも、通知を使わない人を含む。

iPhone のホーム画面のアプリを終了してアイコンから開き直したあとは、通知を押したことが `public/sw.js` に届かず、前に見ていた画面のまま開く(iPhone 16・iOS 27.2 の実機、2026-12-30)。行き先を通知に書く方式(Declarative Web Push)でも移らなかった。そこで、`public/sw.js` が最後に出した通知の行き先と時刻を端末の中(IndexedDB の `notice`)に控え、画面の側(`src/lib/client/tappedNotice.ts`)が前に出たときに、その通知が端末の一覧から消えていれば「押された」とみて行き先へ移す。通知を押さずに一覧から消してアプリを開いたときも、行き先へ移る。控えはログアウトすると消える。Cache には置かない(通知を受ける `public/sw.js` と画面が別々に動いていて、開いたままの画面から新しい控えが見えないことがある)。

iPhone・iPad では、アプリとして開くと、端末の中の保存が Safari と分かれるので(Android では分かれない)、ログインは同じ窓の中で終える必要がある。LINE には、LINE のアプリに切り替えない指定(`disable_auto_login=true`)を、iPhone・iPad のアプリでだけ付ける。LINE のメールアドレスとパスワードを登録していない人は、Google かメールでログインする(`src/lib/client/homeScreen.ts`・`src/lib/domain/lineLogin.ts`)。**ログインの作りを変えたら、鍵の有無と関係なく、iPhone の実機で、ホーム画面から開いて LINE・Google・メールのコードのログインを確かめる。**

**開ける**。鍵は環境ごとに別の 1 組を作る。値を画面に出さず、3 つを 1 回で Secret に入れる(`<アプリの URL>` は、その環境の `APP_ORIGIN`)。デプロイし直さなくてよい。

```bash
node -e '
const j = require("crypto").generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" })
const b = (s) => Buffer.from(s, "base64url")
console.log(JSON.stringify({ WEB_PUSH_VAPID_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), b(j.x), b(j.y)]).toString("base64url"), WEB_PUSH_VAPID_PRIVATE_KEY: j.d, WEB_PUSH_VAPID_SUBJECT: process.argv[1] }))
' '<アプリの URL>/contact' | npx wrangler secret bulk --env staging
```

`/site.webmanifest` の `display` が `standalone` になり、「マイページ」に「この端末への通知」が出れば開いている。出ないときは、3 つのどれかの形が違うか、公開鍵と秘密鍵が組でない(Workers Logs に `[webPush] 鍵がそろっていないか…` が出る)。

**閉じる**。`npx wrangler secret delete WEB_PUSH_VAPID_PUBLIC_KEY --env <環境>`(ほかの 2 つも消す)。送信も画面の行も止まり、manifest も元に戻る。登録した端末の行は残る。すでにホーム画面に追加した人の開き方は、追加し直すまで変わらないことがある。

**鍵を替える**。前の鍵で登録した端末には届かなくなる(送ると 403)。替えたあとに `DELETE FROM push_subscriptions;` で空にする。端末の側の登録は、本人が次にアプリを開いたときに外れ、もう一度オンにすると届く。本番では、替える前に明示の OK をもらう。

**ログ**(Workers Logs の `[webPush]`)。`refused 403` は鍵が合っていない、`refused 429`・`refused 5xx` はブラウザの会社の側の都合(送り直さない)、`send failed TimeoutError` は 5 秒で返事がない、`時間の上限で打ち切った` は 1 回の送信が全体で 10 秒を超えた(残りの端末には送らない。メールは先に送り終えている)。404・410(端末が受け取りをやめた)は、行を消すだけで何も書かない。宛先の URL は書かない。

### 5.11 解決したあとの経過の記入

決めるのは `CASE_OUTCOME_OPEN` だけで、`true` のときだけ開く(`src/lib/caseOutcomeOpen.ts`)。`migrations/v2_49`・`v2_50` は、開けなくても流す。

**本番を開けるのは、規約の改定のあと。** 今のプライバシーポリシー第2条7項は、解決した相談の要約を「相談の内容のみから作成」すると書いていて、経過を要約に使えない(2026-12-29 岡本さん)。順番は次のとおり。
1. プライバシーポリシー第2条7項に、相談者が書いた経過も要約に使うことを足し、版を上げる(§4.1。利用者への知らせと同意の取り直しが要る)
2. 改定した版が施行されたら、`npx wrangler secret put CASE_OUTCOME_OPEN --env production`(値は `true`)。デプロイし直さなくてよい
3. 解決した相談の画面に「どう解決したかを書く」が出れば開いている(開いたままの画面は読み込み直す)

閉じるときは `npx wrangler secret delete CASE_OUTCOME_OPEN --env production`。書く欄・保存・要約への利用・運営への知らせが止まる。前に書かれた経過は消えず、相談者・選ばれた支え手・運営の画面に出たまま。Staging に同じ名前の Secret を入れない(vars とぶつかる)。

### 5.12 相談の提案に会社を添える(#207)

決めるのは `COMPANY_LISTINGS_ENABLED` だけで、`true` のときだけ動く(`src/lib/companyListingsEnabled.ts`)。会社の一覧の正本は directory-data(非公開)の `data/company-listings/listings.json`。**会社の名前や所在地を、このリポジトリ・PR・ログに書かない。**

開ける順番(Staging は 3 が済んでいるので、1 と 2 だけ):
1. `migrations/v2_52_company_listings.sql` を流す。`v2_29`・`v2_30` を流し直したら、これも流し直す(退会のときに、選んだ種類が消えなくなるため)
2. 一覧を入れる。ドライランの件数を見てから `--apply`。本番の秘密キーは環境変数でその場だけ渡し、ファイルに残さない
   ```bash
   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
     npx tsx scripts/import-company-listings.mts <listings.json> [--apply]
   ```
3. `npx wrangler secret put COMPANY_LISTINGS_ENABLED --env production`(値は `true`)。デプロイし直さなくてよい。Staging に同じ名前の Secret を入れない(vars とぶつかる)
4. 運営の画面に「会社の一覧」が出て、件数が合えば動いている。会社が出るのは、このあとに提案を作った相談だけ

- **一覧を新しくするとき**は 2 だけを流す。同じ一覧を何度流しても同じ結果。一覧から無くなった会社は消さずに出なくなり、運営が掲載をやめた会社は戻らない。新しく足した会社は、足したあとに提案を作った相談から出る
- **間違いや苦情の報告を受けたとき**は、運営の「会社の一覧」で「掲載を停止する」。すぐに、その会社のすべての種類・地域で出なくなり、理由と操作した人が `audit_logs`(`admin.company_hide`・`admin.company_show`)に残る(記録に失敗したときは、止めたうえで画面に出る)。どの会社を見せた相談かは、運営の相談の画面の「相談者の画面に表示した会社」で分かる
- **まとめて止めるとき**は `npx wrangler secret delete COMPANY_LISTINGS_ENABLED --env production`。会社が消え、支援団体の提案は会社のなかったときと同じに戻る。止めるだけなら DB は触らない
- **出てはいけない相談に会社が出たとき**は、`src/lib/domain/companyWords.ts` に言葉を足す(デプロイすると、もう出ていた相談からも、次に開いたときに消える)。言葉で分けられないときは、種類を選ぶ AI の指示(`chooseCompanyService.ts`)を直す。こちらは、直したあとに提案を作った相談から変わる
- 種類を足す・変えるときは、`src/lib/domain/companyServices.ts` を直して出してから、一覧を取り込む(知らない種類のある一覧は、取り込みが断る)

---

### 5.13 v1 の URL の転送

v1 にだけあった画面の URL は、`src/proxy.ts` が v2 のいちばん近い画面へ送る(表は `src/lib/domain/v1Paths.ts`)。戻せるように一時的な転送(307)にしてある。落ち着いたら 308 に替えるか、消すかを決める。
どの画面にも当たらない URL は、3 言語の「ページが見つかりません」(404)になる。

## 6. メンテナンスモード

本番 DB の作業中に、利用者の書き込みを止めるために使う。ログアウトはさせない。

**Workers では**、`npx wrangler secret put MAINTENANCE_MODE --env production`(値は `true`)で止まり、`npx wrangler secret delete MAINTENANCE_MODE --env production` で戻る。デプロイし直さなくてよい(2026-12-23 に Staging で試し、どちらも 5 秒以内に変わった)。下は v1(Vercel)の手順。

有効にする:
1. Vercel の Production 環境変数に `MAINTENANCE_MODE=true` を入れて再デプロイ
2. 通常のブラウザで `/maintenance` に飛ばされること、`/api/health` が `maintenance: true` を返すことを確かめる
3. 運営だけ通すときは `MAINTENANCE_BYPASS_TOKEN` を設定しておき、`/api/maintenance-bypass?token=<値>&redirect=/` を開く(そのブラウザだけ 1 時間通れる)

作業:
4. project ref を確かめる → バックアップ → SQL を 1 本ずつ → 確認 SQL → 通れるブラウザで画面を確かめる

戻す:
5. `MAINTENANCE_MODE` を消すか `false` にして再デプロイ

メンテナンスモードはバックアップや戻し方の代わりにはならない。

## 7. API を作るとき

- **ブラウザから DB を直接読み書きしない。** ブラウザの Supabase は認証(ログイン・セッション)だけに使い、DB は API ルート経由。
- API ルートは `supabaseAdmin`(`src/lib/supabase/server.ts`、RLS を通らない)を使う。**DB に触る前に認証・認可をする。**
- サーバー専用のファイルには `import 'server-only'` を入れる(`src/lib/supabase/server.ts`・`src/lib/gemini.ts`・`src/lib/api/*` など)。

チェックリスト:
- [ ] ログインが必要なら `requireActiveAppUser(request, { roles })`(`src/lib/api/auth.ts`)を使う。停止中のアカウントも断られる
- [ ] ロールだけでなく、対象データの持ち主・所属団体を確かめる(団体は `getActiveOrganizationForUser`、`src/lib/organizations.ts`)
- [ ] クライアントが送る `user_id`・`organization_id`・状態・日時を信用しない
- [ ] ID は DB に渡す前に `isUuid()` / `normalizeUuidList()`(`src/lib/api/validation.ts`)で確かめる。空文字を UUID の列に渡さない
- [ ] 公開 API は返す列を明示し、個人の連絡先・相談本文・内部メモ・デバッグ情報を返さない
- [ ] 一覧は件数を絞る。`select('*')` を避ける
- [ ] 定期更新は 60 秒以上で、タブが見えていないときは止める。管理画面は自動更新しない
- [ ] AI を使うなら、ロール・対象データ・文字数の上限・回数の上限・保存先を決め、相談文は `maskPii` と `fenceConsultation` を通す
- [ ] cron は `isValidCronAuthorization`(`src/lib/api/cronAuth.ts`)で守る
- [ ] Next.js 16 の `params` は Promise(`const { id } = await params`)
- [ ] `'use client'` はファイルの先頭(import より前)

Supabase Realtime の直接購読は使わない(機微な情報が多く、設定漏れがそのまま漏洩になるため)。更新は API の再取得で行う。

## 8. Supabase の負荷(Disk IO の警告が来たら)

すぐにプランを上げず、次の順に確かめる。
1. Staging か本番か。期間と、Database / Auth / Storage / Realtime のどれが増えているか
2. グラフが山型(移行・テストなど一時的)か、平ら(開きっぱなしの画面のポーリング・定期処理)か
3. アプリ側: `grep -rn "setInterval" src` で短い間隔の更新や、見えていないタブで動く更新がないか
4. DB 側(SQL Editor): `pg_stat_statements` で読み込みの多いクエリ、`pg_stat_user_tables` で Seq Scan の多いテーブル、`pg_stat_activity` で実行中のクエリ

索引は、同じ条件の検索が多く Seq Scan が多いときに検討する(書き込みが重くなるので万能ではない)。無駄を減らしても警告が続くなら、利用が増えた結果としてプランを上げる。

## 9. 定期処理と監視

- cron: 毎日 JST 2:00 に `/api/cron/auto-close-cases`、毎日 JST 8:00 に `/api/cron/coordinator-mail`(コーディネーターの朝のメール、#212)と `/api/cron/match-mail`(合う相談の件数のメール)と `/api/cron/contract-notices`(契約の終わりの知らせ)、JST 8:00〜20:00 の毎時に `/api/cron/reply-reminders`(返事のリマインド)・`/api/cron/news-mail`(送りきれなかったお知らせのメールの続き)(#241)・`/api/cron/lead-notices`(主担当を引き継いだ支え手への知らせ。取り下げ・退会・団体の停止ではその場で送り、残りを拾う。ログの `handovers` が件数)。`wrangler.jsonc` の `triggers.crons` と `worker/index.ts` の `CRON_ROUTES` の両方に書く。Vercel では動かさない(2026-12-23 に `vercel.json` から外した。切り替えのあとに 2 か所で動いて、朝のメールが 2 通届くのを防ぐ)。切り替えまでの本番(v1)は、main の `vercel.json` で動いている。結果は Workers Logs の `[cron]` の行で見る。
- `CRON_SECRET` を変えるときは `npx wrangler secret put CRON_SECRET --env <環境>`(デプロイし直さなくてよい)。次の日のログで `status=200` を確かめる。`CRON_SECRET` がないと、その環境の毎日の処理は動かない。
- 返事のリマインド(#241)は、送った・失敗した件数だけを Workers Logs に出す。1 日に送れる数の上限に当たった分(`E_DAILY_LIMIT_EXCEEDED`)は次の毎時に送り直し、届いたか分からない分は送り直さない。
- 合う相談のメールは、その朝に見た相談の数(`cases`)・合う相談があった人の数(`targets`)・送れた数(`sent`)を Workers Logs の `[cron] match-mail` の行に出す。知らせる相談があった日は、同じ日にもう一度動かしても 0 件になる(1 日 1 通まで)。送れなかった分は送り直さない。急に止めたいときは `worker/index.ts` の `CRON_ROUTES` から外して出す。
- お知らせのメールの送り具合は `news_mail_recipients` の `state` で見る(`PENDING` = まだ、`SENDING` のまま 5 分以上 = 途中で止まり届いたか分からない)。**行を消したり `PENDING` に戻したりしない**(2 通目が届く)。
- `/api/health` は `{ ok, maintenance, timestamp }` を返す(メンテナンス中も動く)。

## 10. AI アシスタント(Codex・Claude)に頼むとき

権限の境界は人と同じ。頼むときに範囲をはっきり書く。
- 「Staging だけ見てください。本番 DB は見ないでください。」
- 「本番は読み取りだけ許可します。project ref は vxcoivgulfkpblqrawif。SELECT だけで、本文や個人情報を大量に出さないでください。」
- 「本番 DB に SQL を流すことを検討します。project ref・SQL 全文・影響・戻し方を出してください。私が許可するまで実行しないでください。」

## 11. よくある間違い

- 違うブランチで作業している → `git branch --show-current`。普段は `dev` から分けたブランチ
- Staging と本番の URL・キーを混ぜる → `.env.local` の URL と秘密キーは同じ環境のものにする
- `invalid input syntax for type uuid: ""` → 空文字の ID が DB に渡っている。§7 の ID 確認を入れる
- 本番で `supabase db push` をいきなり使う → 使わない。§5.1 の手順で 1 本ずつ流す
- `/ja` を開くと 307 → 日本語は URL に `/ja` を付けない設定なので正常
- Staging を curl で開くと `/dev-login` に飛ぶ → cookie `dev-auth=<DEV_PASSWORD>` を付ける(API も同じ)
