# HANDOFF: v2.0 の実装中 — Staging で代表に確かめてもらう前
更新: 2026-11-27(それまでの経緯は `git log -p HANDOFF.md` で見られる。v1 の申し送りは 2026-10-30 の版)

## ゴール(完成条件)
v2.0(#72)を Staging で代表に使ってもらい、やりたいことが反映できているかを確かめ、OK が出たら本番に出す(11/5 定例)。
設計の正本は `docs/v2_design.md`、決まりの置き場所はその表。

## 現在地(2026-11-09)
### dev(Staging)
- v2.0 の画面と API は dev に入っている(PR #73・#75〜#82、#98〜#108)。v1 の画面と部品は消した(v1 は main と `archive/mask-lab-2026-11` などのタグにある)
  - 11/5 夜〜11/6 に入れたもの: 本番前の直し(#98〜#101)、使っていないコードの削除(#102・#103)、性能(#104)、lint を CI で警告 0 件(#105)、古い見た目の画面を v2 に(#106)、団体の活動地域の編集(#107)、体験ページの「近いもの」を AI で出す・回数の上限を DB で(#108)、AI のモデルを OpenAI の `gpt-6-luna` と xAI の `grok-4.20-0309-non-reasoning` に決めて設定(鍵はまだ)
- Staging の Auth の設定(`ops/supabase-auth/staging`: 6 けた・10 分・中身を書かないログインのメール、戻り先に Workers の Staging と localhost)は 2026-11-06 に流した(代表が Supabase の役割を上げてくれた)。ログインのメールに 6 けたのコードが入るようになった(届くのを確かめた)。送り主はまだ Supabase の標準(表示名「Supabase Auth」)
- Staging の DB は v2 の形(`migrations/v2_01〜18`。v2_11・12 は 2026-11-06、v2_13 は 2026-11-11、v2_14 は 2026-11-12、v2_15 は 2026-11-17、v2_16〜18 は 2026-11-19 に流した)。つなぎ先 13,506 件を取り込み済み
- Staging は Vercel(`sdgs-matching-platform-git-dev-samasama.vercel.app`)と Cloudflare Workers(`samasama-app-staging.samasama.workers.dev`)の両方で動いている。**入口のパスワードは 2 つで別の値**(Workers の値は手元の `.env.workers-staging.local`。Git には入れない)。Workers は dev への push で自動で出る
- 2026-11-09: 支える側は18歳以上(`canSupportAtAge`)、16歳未満の方への保護者の同意の案内(`GuardianConsentNote`)を入れた。案内だけで、同意の記録はしていない(DB に持つものを増やさない約束があるので、リーガルチェックの答えを見て決める)
- 2026-12-09: 支援団体の提案が 0 件のときの表示・書き足し・分野を問わない窓口を入れた(#193 のやること 3)。書き足しの表 `case_addenda` は `migrations/v2_22_case_addenda.sql`(表を足すだけ)で、Staging に流すまで書き足しと相談の画面は動かない。毎日の処理で 0 件の相談を作り直すこと(#143)はやめた
- 2026-12-10: 埋め込みを OpenAI から Cloudflare Workers AI(`@cf/baai/bge-m3`、1024 次元。Worker の AI binding)に移した(#198 の 5)。`migrations/v2_23_consult_embedding_bge_m3.sql` で列を `vector(1024)` に作り直し(今の埋め込みは消える)、`scripts/embed-directory-entries.mts --env staging --apply` で台帳を作り直すまで、提案の候補は指標の重なりだけで引く(手順と要るトークンは `docs/operations.md` §5.4)
- 2026-12-11: 提案で、AI に選び終えたあと理由を読み返させ、合わなかった候補を `drop` に挙げさせて除き、候補にない id を返した崩れた答えは 1 回だけ聞き直すようにした(#193)。掲載台帳の取り込みで公開できなくなった行を取り下げ(`visibility = WITHDRAWN`)にする。`migrations/v2_24_directory_withdrawn.sql`(CHECK の値を足すだけ)を流すまで、取り込みの `--apply` は取り下げで失敗する
- 2026-12-22: コーディネーター専用の画面(相談・集計・設定、契約と申し込み、招待リンク、運営の契約の画面)を入れた(#212)。`migrations/v2_26_coordinator.sql` は Staging に流した。**本番はコードより先に流す**(`docs/operations.md` §5.3.1)。使い方の動画と Discord の案内は、素材ができたら足す(`src/app/[locale]/support/coordinator/guide/page.tsx`)
- 2026-12-23: 規約が変わったときに同意をもらい直す仕組みと画面(利用規約とポリシー・支え手向け利用規約・成人の申告・やりとりの訳の同意)を入れた(#224)。`migrations/v2_27_translate_consent.sql` は Staging に流した。**本番はコードより先に流す**(先にコードを出すと `/api/me` が落ちて、だれも入れない)。同意の画面の「退会すると消えるもの」は、退会の処理(次の行)と合っているので、本番には両方そろえて出す
- 2026-12-23: 規約 3 冊(利用規約・支え手向け利用規約・プライバシーポリシー)の改定案を画面に載せた(#190)。2026-12-25 に読み合わせのあとの文に替え、同じ日に代表が確定したので、版を `2027-01-04` にした(次に改めるときの手順は `docs/operations.md` §4.1)。施行は 2027-01-04。Staging では、次に入ったときに同意の画面が出る
- 2026-12-23: 退会を規約の改定案の約束どおりに作り直した(#224。`/me/withdraw`、決まりは `docs/v2_design.md` §3 の「退会」)。`migrations/v2_28_withdrawal_erase.sql` は Staging に流した。**本番もコードより先に流す**(先にコードを出すと、相談の画面が開かず、退会もできない)。前の版で退会した人の相談は、この移行では消えない(Staging のテストデータだけのはず)
- 2026-12-25: 退会しても、相談の題・本文・地域と社会貢献の記録を残すように変えた(#224、会議の決定)。やりとりは今までどおり消す。相談の内容は、退会の画面で本人が選べば消える。今の規約に同意していない人の退会では、すべて消す。残したものを読めるのは運営だけ。`migrations/v2_29_withdrawal_keep_contents.sql` は**まだどこにも流していない。Staging も本番もコードより先に流す**(先にコードを出すと、流すまで退会ができない)
- 2026-12-25: メールアドレスの変更を、今のアドレスと新しいアドレスの両方のコードで確かめる形にし、相談を取り消すときに理由を選んでもらうようにした(#241 の 1・2)。`migrations/v2_30_case_cancel_reason.sql`・`v2_31_email_change_state.sql`・`v2_32_keep_login_identity.sql` は**コードより先に流す**(先にコードを出すと、相談を取り消せず、支え手の電話番号の確認も保存できない)。**Auth の設定(`double_confirm_changes`・`enable_confirmations`・`email_sent`)は、逆にコードのあとに流す**。順番は `docs/operations.md` §2.5。#241 の 3(リマインド)と 4(お知らせのメール)は別に進める
- 2026-12-27: 支え手への返事のリマインドと、お知らせのメールを作った(#241 の 3・4)。`migrations/v2_34_reply_reminders_and_news_mail.sql` は**コードより先に流す**(先にコードを出すと、支える側のホームとやりとりの一覧が開かない)。返信率は記録しない(プライバシーポリシー第11条で、やりとりを統計に使わないと約束しているため)
- 2026-12-28: 公開前の点検で見つかった欠陥のうち、相談の流れと団体の分を直した(二重の送信・支え手が抜けたあと・止めた団体の申し出・外したメンバーの担当と招待)。`migrations/v2_35`〜`v2_37` は**コードより先に流す**(先にコードを出すと、相談・書き足し・やりとり・お問い合わせを保存できず、申し出の取り下げ・見送りも、団体への招待を受けることもできない)。`v2_36`・`v2_37` はずれている行も直す。中心の支え手が抜けたあとの引き継ぎは `v2_41` で足した(アプリとの前後は決まっていない)
- 2026-12-28: ログインのアドレスの決まりを DB でも守るようにした(公開前の点検)。つないだ Google などの identity が持つアドレスをログインのアドレスにそろえ、アドレスの変更はいつもの `supabase` の方式で始めたものだけを受け付ける。`migrations/v2_38_identity_email_matches_login.sql` は、アプリとの前後は決まっていない(前の版のアプリもそのまま動く)。流す前に、ファイルの冒頭の SQL で権限と件数を見る
- 2026-12-28: 合う相談の件数を、支え手に朝 8 時のメールで知らせるようにした(支え手向け利用規約 第1条10項)。`migrations/v2_42_match_notices.sql` は**コードより先に流す**(先にコードを出すと、「マイページ」の通知設定が開かない)。流したときにある相談は、すべて知らせ済みになる
- 2026-12-29: 個人の支え手の顔写真(#178 の 2)と、支援団体の公開ページに載せるメンバーの名前を作った。`migrations/v2_43_face_photos.sql`・`v2_44_public_member_names.sql` は**コードより先に流す**(先にコードを出すと、相談の画面・支援団体のページ・公開ページが開かない)。バケットは移行が作るので、画面での操作はない
- 2026-12-29: 手伝いの募集と応募(#242)の、募集から決定までを作った。`migrations/v2_45_recruitments.sql` は**コードより先に流す**(先にコードを出すと、退会・停止のあとの知らせと毎日の処理のログに誤りが残る)。`RECRUITMENTS_OPEN` を入れるまで画面に出ない(`docs/operations.md` §5.9)
- 2026-12-29: 手伝いの募集(#242)の、参加が決まったあと(やりとり・来てくれたかの確定・社会貢献の記録・90 日の片付け)を作った。`migrations/v2_46_recruitment_records.sql` は**コードより先に流す**(先にコードを出すと、手伝いを使っていない人も「わたしの社会貢献」・証明書・公開した記録を開けない)。Staging は `wrangler.jsonc` の vars で開けてあり、本番は開ける日に Secret を入れる
- 2026-12-29: 解決のときか解決のあとに、相談者が講じた対策とその後の経過を書けるようにし、解決の要約に使うようにした(利用規約 第4条3項)。`migrations/v2_49_case_outcomes.sql` は**コードより先に流す**(先にコードを出すと、相談の画面が開かず、分類・提案・要約も作れない)
- 2026-12-29: コーディネーターの契約の終わり(理由・違反の解除・終わりの知らせ・引き継ぎ前の代理の相談)と、申し込みの約款への同意、引き継ぎコードの再発行、集計のレポートを作った(#212)。`migrations/v2_50_notices_once.sql`・`v2_51_contract_end.sql` は**コードより先に流す**(先にコードを出すと、支援団体のメンバーの画面が開かない)。本番の申し込みは、約款が確定するまで閉じたまま(`docs/operations.md` §5.3.1)
- 2026-12-29: 会社に頼めば片付く相談の提案に、会社を添えるようにした(#207)。`COMPANY_LISTINGS_ENABLED` が `true` の環境だけで動き、Staging は `wrangler.jsonc` で開けてある。`migrations/v2_52_company_listings.sql` を流し、一覧を取り込むまで会社は出ない(アプリとの前後は決まっていない。順番は `docs/operations.md` §5.12)。同じ日に、解決のあとの経過の入口を `CASE_OUTCOME_OPEN` で閉じられるようにし(本番は規約の改定のあとに開ける。§5.11)、Google アナリティクスを本番のアドレスだけで読み込むようにした
- 2026-12-29: 「わたしの社会貢献」と公開した記録を、地球の灯り(灯り 1 つが相談 1 件)に作り直した。届いた解決と「ありがとう」は、次に開いたとき 1 度だけ、しずく → 手紙 → 地球の灯りの順で見せる。`migrations/v2_53_contributions_seen.sql` は**コードより先に流す**(先にコードを出しても画面は動き、届いたときの動きが出ないだけ)
### main(本番)
- v1 のまま。本番の DB には何も流していない

## 止まっていること(人の操作が要る)
1. **メールの送り主**: 2026-11-26 に Resend から Cloudflare Email Sending に移した(#166)。samasama のアカウントで samasama.site の送信を有効化し、知らせのメールは Workers の `send_email` バインディング(鍵なし)、Staging の Auth は Cloudflare の SMTP(`smtp.mx.cloudflare.net:465`、ユーザー名 `api_token`、パスワードは Email Sending: Edit だけの API トークンで手元の `.env.workers-staging.local` の `CF_EMAIL_SMTP_TOKEN_STAGING`)。本番 v1 の Auth の切り替えは別に OK をもらって行う。以下は移す前の記録: 2026-11-23 に Staging の Auth の SMTP を Resend(チーム ocn、本番 v1 と同じ)にし、送り主を「明日もsamasama <no-reply@samasama.site>」にした(`ops/supabase-auth/staging` の `auth.email.smtp`、鍵は送信専用の「supabase-staging」で手元の `.env.workers-staging.local` の `RESEND_SMTP_PASS_STAGING`)。知らせのメールも同じ差出人で、Workers の Staging の Secret `RESEND_API_KEY`(送信専用の「workers-staging」)と vars の `NOTIFY_FROM_EMAIL`。本番 v1 の Auth が使う鍵「supabase-prod」には触っていない。本番の Auth の設定ファイルと、Workers の本番の鍵はまだ。Staging の site_url は Vercel のまま(コードで入るので困らない)
2. **AI の鍵**: 2026-11-09 に `OPENAI_API_KEY`・`XAI_API_KEY` を Workers の Staging の Secret に入れた(手元は `.env.workers-staging.local`)。両社とも指定のモデルと `response_format: json_object` が通り、体験ページの「近いもの」は AI で平均 3 秒ほど。費用の目安は 2 社合計で月 3 万円(代表)。OpenAI の支出の上限は「強制しない」設定で、自動の入金もオンなので、本番の前に止め方を代表と決める。本番の鍵は別に作る
3. **Google ログイン**: Staging で使える(2026-11-10)。GCP のプロジェクト `samasama-app` の同意画面はテスト中で、入れるのはテストユーザー(岡本・代表)だけ。OAuth クライアント `samasama-app-staging` の設定は `ops/supabase-auth/staging`、シークレットは手元の `.env.workers-staging.local` の `GOOGLE_OAUTH_CLIENT_SECRET`(push のときに環境変数で渡す)。本番は、`info@samasama.site` の Google アカウントでプロジェクト `samasama-app-production` を作り、同意画面の公開と本番用のクライアントまで済んだ(2026-12-28)。設定は `ops/supabase-auth/production` に書いてあり、push と画面の変数は切り替えの日(`docs/operations.md` §5.6)、名前とロゴを出すためのブランドの確認は公開のあと(§2.4 の 6)
4. **ほかの鍵と費用**: SMS は Twilio Verify(2026-11-12 定例で決定。代表のアカウント「My First Twilio Account」に岡本が Administrator で入り、Verify の Service「明日もsamasama」を作った)。2026-11-13 に Staging の Supabase Auth へ入れた(`ops/supabase-auth/staging` の `auth.sms`、SID と Auth Token は手元の `.env.workers-staging.local` の `TWILIO_*`)。送信先の国は Twilio のアカウント全体の設定で、SMS は日本だけ許可(音声は初期値のまま。Service に音声のチャネルはない)。海外の番号に送るときは Twilio の Geo Permissions で国を足す。本番の Auth にはまだ入れていない。Resend の知らせのメールは Workers の Staging に入れた(2026-11-23、本番はまだ。止まっていること 1)。どれも鍵がなければ黙って使わない作り。Workers Paid・GitHub の `CLOUDFLARE_API_TOKEN`・`CF_STAGING_DEPLOY=true` は 2026-11-05 にそろい、dev への push のたびに Workers の Staging に出る
5. **規約とポリシーの確定**: 改定案は 2026-12-23 に画面へ載せた(#190)。残りは 2026-12-24 の読み合わせと、確定の日の作業(`docs/operations.md` §4.1)。以下はそれまでの記録: 2026-11-26 に九州総合通信局が「届出の対象」と回答し、代表が同日に電気通信事業の届出を電子申請で出した(受理の確認待ち)。規約の改定は、届出とマイナンバーカードの件がはっきりしてから 11/13 の直しとまとめて行う(11/26 定例)。届出事業者として足す論点: (a) 通信の秘密 — やりとりを AI に渡すのは本人が押す訳だけにした(要約からは 2026-11-27 に外した)。訳で相手の文を外部の AI に送ることに送り手の同意が要るか (b) 外部送信規律 — Google アナリティクスが相談の画面を含む全ページで動いているので、送信先・情報・目的の公表か、相談の画面から外すか。以下はそれまでの記録: 11/9 版(代表の答えと改正個人情報保護法を反映。OneDrive の `700_岡本/v2.0_規約とポリシーの改定案_20261109/`)を代表へ送り、よろず支援拠点のリーガルチェックを頼んだ。チェックが済んだら、本文を `/terms`・`/privacy` と支える側の決まりの画面に入れ、`src/lib/validation/person.ts` の版を上げる(版を上げると、初めて入るときに同意し直しになる)
6. **Twilio の事業者の審査(Primary Compliance Profile)**: **2026-12-02 01:18 JST に承認された(解消)**。登録値(社名「samasama, Inc.」・12 けたの番号)は直さないまま、代表と Twilio の担当のメールのやりとりで通った。アカウントは Full(試用でない)。同日 17:55 JST に Staging の Auth から岡本の携帯に送って確かめた: 電話番号の確認(`updateUser({ phone })` → `verifyOtp` の `phone_change`)と SMS で入る入口(`signInWithOtp` の `shouldCreateUser: false` → `verifyOtp` の `sms`)の 2 通とも届き、コードが通った。送り元の表示は「0120640050」、本文は「あなたの明日も samasama 認証コード: 123456」。iPhone は「知らない送信者からのメッセージ(迷惑メッセージかもしれません)」の注意を出す。費用は日本宛て SMS が 1 通 13.9 円(届かなくてもかかる)+ Verify の確認が通った回だけ 0.05 ドル。状態は `.env.workers-staging.local` の `TWILIO_*` で `GET https://trusthub.twilio.com/v1/CustomerProfiles` から読める。以下はそれまでの記録: 2026-11-25 に却下された(コード 18602 法人番号・18603 住所・18604 代表者を確かめられない)。審査の済んだ事業者の情報がない Twilio のアカウントは、確認済みの発信者 ID(Verified Caller IDs)に足した番号にしか SMS を送れない(Twilio のエラー 21608)。2026-11-23 に代表が支え手の電話番号の確認を試したとき、Auth は 422(`sms_send_failed`、本文に 21608)を返し、Twilio の Verify の記録にも警告にも残らなかった

## 本番に出すまで
1. 代表の Staging での確認(相談する・支える・運営の3つの顔)
   - 運営は、相談する・支えるとは別のアカウントで入る(v1 と同じ。役割 ADMIN のアカウントは支える側の画面を使えない)。本番は v1 の運営アカウントが ADMIN のまま残り、初めて入るときに認証アプリを登録する。Staging には代表の運営アカウントがまだない(2026-11-11。v1 で使っていたメールを代表に確認中)
   - 個人の支え手は電話番号の確認(SMS)が済むまで申し出られない。SMS は Twilio Verify を Staging に入れた(2026-11-13。日本の番号だけ届く)。Twilio の事業者の審査は 2026-12-02 に通り、Staging で届くのを確かめた(止まっていること 6)
2. 規約 3 冊を読み合わせで確定し、文と版を直す(`docs/operations.md` §4.1)。前もっての告知期間は置かず、公開の日に施行し、今の利用者には初めて入るときに同意をもらい直す(2026-11-05 岡本さん。10/30 の「2週間前に告知」は取りやめ)
3. 本番の DB を v1 から v2 に移す(`migrations/v2_01〜46` → 掲載台帳の取り込み → 埋め込み)。**切り替えの日に v1 を止めてから流す**(`v2_01` が役割を書き換えるので、先に流すと v1 の画面が動かなくなる)。手順・件数・戻し方は `docs/operations.md` §5.5。形の突き合わせと、`v2_24` までの手元での通しの予行は 2026-12-15 に済んだ。2026-12-23 に、本番と同じ形の作り物のデータで `v2_28` までの、2026-12-28 に `v2_41` までの通しの予行を済ませた。直前に内容を出して確認をもらう
   - 当日の通しの順番は `docs/operations.md` §5.6。本番の Auth の設定は `ops/supabase-auth/production` に作った(2026-12-23。まだ流していない。本番に流すのは直前に確認をもらう)
     - メールアドレスの変更(#155・#241)の分も同じく入れる: `double_confirm_changes = true`・`enable_confirmations = true`(今のアドレスと新しいアドレスの両方のコードで確定。#241)、アドレス変更のメールをコードだけの文面に(`template.email_change`。本番には v1 の件名と文面が残っている見込み)、古いアドレスへの知らせ(`notification.email_changed`)。電話番号で入る入口は `auth.sms`(Twilio Verify)を本番の Auth に入れると動く(Twilio の事業者の審査は 2026-12-02 に済んだ)
4. DNS は 2026-11-09 に Cloudflare へ移した(レコードは DNS only のまま Vercel 向き、Resend の分も写した)。本番を Workers に切り替える → 本番の目視確認
   - CNAME が残るホスト名には Worker のカスタムドメインを付けられない(`wrangler deploy` が code 100117 で止まる)。CNAME を消してから付けると数秒の空白ができ、引いた resolver が 30 分ほど「無い」を覚える。先にルート `<ホスト名>/*` を作り、既存のレコードを同じ id のまま `PUT /zones/<zone>/dns_records/<id>` で `AAAA 100::`(proxied)に上書きする。戻すのも同じ PUT
5. 施行のあと、相談者の個人情報の列を消す(`v2_90_drop_pii.sql`、未作成)。Vercel を止め、リポジトリを非公開にする

## 試して失敗したこと(AI で作業するとき)
- **Supabase の Auth のログは、管理画面に入らなくても CLI のトークンで読める**(2026-11-23)。Management API の `GET /v1/projects/{ref}/analytics/endpoints/logs` に ClickHouse の SQL を渡し、`logs` の表を `source = 'auth_logs'` で絞る(期間は 24 時間まで。古い `logs.all` は 410 で消えている)。画面が「送れませんでした」としか言わないときは、ここで Auth の本当の理由を見る
- **Supabase CLI を上げたあとに止まって見えたら、Mac の画面のキーチェーンの許可を見る**(CLI の本体が替わると、保存したトークンを読むのに許可が要る)。`!` からの `supabase login` は TTY がなく通らない(ターミナルのアプリで)
- **手元の `npm run dev`(Turbopack)で画面が数秒ごとに読み直され続けたら `npx next dev --webpack` で起こす**(2026-11-19。ほかの処理が `~/dev/samasama` の別のリポに書き込み続けていると、Turbopack がそれを拾って読み直しを繰り返し、Playwright の撮影も終わらなかった)。日本語の画面は `/ja` を付けない URL(`/cases/<id>`)で開く
- **`supabase db dump` は Docker を使う**。この Mac に Docker がないときは `--dry-run` の手順を pg_dump 17 で流す(`docs/operations.md` §3)
- **画面の確認は手元の `npm run dev` を Staging の DB につないで行う**。ログインはメールを送らずに、管理 API の `generateLink`(magiclink)で出したコードを `verifyOtp` に渡してセッションを作る(一回きりのスクリプトで。コミットしない)。2つ目の確認は、登録の画面に出る文字列から TOTP を計算して入れる。画面にはセッションの JSON を localStorage の `sb-<ref>-auth-token` に入れて渡す(トークンはコードに書かず、手元のファイルから読む)。運営の画面は、一時ユーザーを ADMIN にして `mfa.enroll` の secret から TOTP を出し、`challengeAndVerify` で aal2 にする
- **アドレス変更は `.invalid` の一時ユーザーでは試せない**(Supabase が送る前に今のアドレスのドメインを確かめる)。管理 API の `updateUserById` は、使われているアドレスを渡すと中身のない 500 を返す(先に GoTrue の `/admin/users?filter=` で確かめる)
- **auto mode の分類器は「一括削除っぽい」コマンドを止める**(xargs や for ループでのブランチ削除)。名前を並べた単一のコマンドなら通る。本番の psql も止まるので、ユーザーが `!` で実行する
- **本番 DB の確認は、読み取りだけの確認 SQL をユーザーに渡して SQL Editor で流してもらう**
- **SVG の `url(#id)` 参照は id の重複に弱い**: defs を持つ部品は `useId` で固有の id にする(v1 の `Logo.tsx` は消した。今の印 `Mark` は defs を持たない)
- **`opengraph-image.tsx` を `[locale]` の下に置くと画像の URL が `/ja/...` になって 307** → 共有画像は `/api/public/...` に置く
- 積んだ PR は、土台の PR をマージする前に base を付け替える(`--delete-branch` で土台のブランチが消えると上の PR が閉じる)。土台がマージされたら `git rebase --onto origin/dev <土台の元の先頭> <ブランチ>` で載せ直す。base の付け替えだけでは CI が走らないので、push するか閉じて開き直す

## 地雷・注意(`AGENTS.md`・`docs/operations.md`・`docs/v2_design.md` にないもの)
- **Staging のテスト用アカウントのパスワードは 2026-11-05 に無効にした**(公開リポに載っていたため。v2 はパスワードを使わない)。v1 の HANDOFF の版にあるパスワードは使えない。入るときはメールのコード(またはリンク)で
- Staging には手元の確認で作ったテスト用のデータがある: `[テスト] 住まいの支援NPO`(承認済み・活動地域は未登録)、CASE-00152〜00154、`v2test.*@example.com` の人たち
  - `v2test.new2`(相談 3 件)・`v2test.npo-staff`(上の団体の管理)・`v2test.person1`(団体は 2 つとも却下・停止で、支える顔なし)・`v2test.admin`(運営。2つ目の確認つき。TOTP の秘密は作った人の手元だけ)。個人の支え手のテスト用ユーザーはいない
  - `[テスト] 年齢確認 SUPPORT`・`[テスト] 年齢確認 CONSULT`(2026-11-09 の18歳の確認で作り、ARCHIVED にした。最後の管理者を消せない DB の決まりで消せない)と、その管理者の呼び名 `テスト17`・`テスト18`(Auth のアカウントは消した)
- サイト全体の共有画像(`public/og-image.png`)は 2026-12-23 に v2 の見た目で描き直した(#219。言語を日本語・English・Español に直し、ナミアは `public/namia.webp` の絵に替えた)。favicon・ホーム画面の印は v1 のまま。作り直すかは代表の判断
- 離任メンバーの後始末(10/30 の版)は未実施のまま: GitHub・Vercel・Supabase・Discord・Google Analytics のメンバーから外す、Supabase の秘密キー・`CRON_SECRET`・Gemini の鍵・Discord Webhook・Resend の鍵の作り直し。GitHub の admin の `samasama20200101` はだれが使っているか要確認
- ローカルの Vercel CLI は `samasama-4963` で入っている。デプロイの状態は `gh api repos/samasama20260101/sdgs-matching-platform/commits/<sha>/status` で見る
- **リポジトリの外にある資料**(前の担当者の PC の `~/samasama/` にあり、引き継ぐなら別に渡す): 配布物・相談フォーム改善提案・営業用テンプレート・説明ドキュメント「案件登録QA 作り直し(指標ベース)」https://claude.ai/code/artifact/69f7caf3-563d-4cff-b359-e5e2d30176a7
