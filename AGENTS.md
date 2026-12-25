# AGENTS.md — 明日もsamasama | SDGs Match

Codex / ClaudeCode がこのプロジェクトで作業するときに必ず読む文書。作業ルールと、知らないと事故になることだけを書く。
2026-11 から少人数で運営する。開発を続けるかは未定。今の状況は `HANDOFF.md` にある。

| 知りたいこと | 見る文書 |
|---|---|
| サービスが今何をしているか | `docs/service_specification.md` |
| 環境・リリース・DB・API の作り方 | `docs/operations.md` |
| 相談フォームの選択肢(正本) | `docs/intake_indicators.md` |
| お知らせ欄の設計・決定ログ | `docs/news_section_design.md` |
| 今の状況・次の担当者への申し送り | `HANDOFF.md` |
| v2.0 で何をどう作るか(決まり・データ・未決) | `docs/v2_design.md` |
| 画面の見た目の決まり(色・文字・余白・部品の選び方) | `docs/ui_rules.md` |

---

## サービスの考え方(変えない)

- **SDGs はサービスの言語であって、相談者の言語ではない。** 相談者に SDGs を意識させない。分類はサービス側が裏で行う。
- **サポーター側には SDGs を前に出す**ことで注目を集め、より多くの人が助かるようにする。
- **行政・NPO・企業が混在する意味**: 行政は制度の枠でしか動けない。NPO はその枠の外を救う。両方がいることに意味がある。
- **最後のセーフティネット**: 何度マッチングが失敗しても運営につながれる道を残す。
- 利用者向けの文言では「管理者」でなく「運営」と書く。

## 作業ルール(最重要)

- 普段の作業は **`dev` ブランチ(から分けたブランチ)+ Staging Supabase** で行う。
- **本番 Supabase への変更操作は、ユーザーの明示の許可なしに実行しない。** SQL 実行・データ更新・RLS・Auth・環境変数を勝手に変えない。本番の確認は読み取りだけ。
- **DB の変更は `migrations/` に SQL として残し、Staging で確かめてから本番を検討する。** 本番に流す前に project ref・SQL 全文・影響・戻し方を示す。
- **dev → main(本番反映)はユーザーが GitHub の画面で行う。** dev へのマージは CI が green なら承認を待たずに行ってよい(2026-12-09 岡本さん。dev は Staging に出るだけで、本番には出ない)。
- 使わなくなった機能・止めた構想は本番に入れず、`archive/<名前>-<年月>` タグに残して消す。
- 秘密情報(`.env.local`、キー)をコミット・出力しない。`docs/staging_users_*.csv` はコミットしない。

## 知らないと事故になること

- **サーバーの API は `supabaseAdmin`(RLS を通らない)で DB を読み書きする。認可は API のコードで必ず行う。** 新しい API では `requireActiveAppUser()`(`src/lib/api/auth.ts`)を使う。**運営の API は `requireAdmin()`**(2段階認証まで済んだログインだけを通す)。ロールは PERSON と ADMIN だけで、支える側の顔は `src/lib/faces.ts`(所属と個人の支え手の登録)で決まる。ブラウザから DB を直接読まない。詳細は `docs/operations.md` §7。
- **テスト用ユーザーは `supabaseAdmin.auth.admin.createUser()` で作る。** SQL で直接入れると Auth の identities ができずログインできない。消す順番: messages → offers → cases → public.users → auth.users。確かめで作った団体は所属が残っていると DB が消すのを断るので `ARCHIVED` にする。
- **Workers の Staging には運営への知らせの Webhook と本物の宛先が入っている。** 確かめで団体の申し込みを通したり相談を届けたりしない。手元から Staging の DB に作った相談は取り消す。
- **v2.0 はパスワードを持たない**(メールのコードと Google)。相談者について DB に持つのは呼び名・年齢と基準日・国と地域・言語だけで、メールは Auth の中だけ。users に氏名やメールを書き足さない。**地域は国・都道府県と、市区町村の全国地方公共団体コード(`users.municipality_code`、一覧 `municipalities` から選ぶ。#173)まで。市区町村を自由入力に戻さない**(番地まで書けてしまう。「住所は持たない」)。市区町村は選んだ都道府県の中のものだけを受け付ける(`src/lib/server/municipalities.ts`)。
- **ログインのメールアドレスは本人が「わたし」で変える**(#155・#241、2026-12-25 の会議で変えた)。**今のアドレスに届くコードと、新しいアドレスに届くコードの両方で確定する**。確かめるのは画面でなく Auth(`double_confirm_changes = true`)。画面は `true` でも `false` でも動く(古い設定に戻しても、だれも詰まらない)。アドレスがまだない人(LINE だけ)の登録は、新しいアドレスのコードだけ。**今のアドレスで確かめずに変えられるのは、前から追加してある Google・LINE・電話番号(個人の支え手)で入り直したばかりの人だけ**で、判定は `src/lib/domain/accountEmail.ts` の `checkRelogin` だけで行う(入り直して 30 分以内・その方法を足して 7 日以上。足したばかりの方法を通すと、端末を手にした人が自分の LINE をつないでアドレスを奪える)。管理 API(`updateUserById`)でアドレスを変える所を足すときは、本人と確かめる手順を必ず通す。SMS のコードで入り直す入口は `shouldCreateUser: false`(電話番号で新規登録させない)。**相談者のアドレスは運営が変えない**(本人と確かめる手がかりがない)。運営が変えてよい人の判定は `src/lib/domain/accountEmail.ts` の `adminEmailChangeBlocker` だけで行う(入れなくなった人の扱いは同じファイルの冒頭)。ログインとアドレス変更のメールにリンクを載せない(書きかけの相談がリンク先で引き継がれない・会社のメールのセキュリティ機能がリンクを先に開くとコードも無効になる、#154)。
- **LINE でログイン(#181)は Supabase の独自の連携先 `custom:line`(OAuth2 の型。OIDC の型では作らない)。** 受け取るのは LINE の内部の ID だけ(LINE のメールアドレスは使わない)。**退会と「LINE を外す」では LINE に入り直してもらい、権限を取り消す**(LINE ログイン開発ガイドラインの必須事項。アクセストークンは保存しない。最初の質問の前に消す `/api/me/discard-new` は、LINE で入った直後のセッションのトークンで取り消す)。退会の API は、LINE がつながっている人を入り直しなしで通さない(LINE に入れない人だけ `skipLine`)。LINE だけの人はメールアドレスがないので、お問い合わせは返事の宛先を書いてもらい、招待と知らせのメールはアドレスの登録を案内する。決まりは `src/lib/domain/lineLogin.ts` だけで判定する。ボタンは `LineLoginButton` だけを使い、公式のアイコンの画像を変えない(縦横比・色。LINE ログインボタンの利用ガイドライン)。チャネルは環境ごとに分け、本番に出すのは規約の改定と一緒(`docs/operations.md` §2 の `LINE_LOGIN_*`)。
- **Google でログイン(#183)は、公式のボタン(Google Identity Services)で受け取った ID トークンを `signInWithIdToken` に渡す。** `NEXT_PUBLIC_GOOGLE_CLIENT_ID` がない環境では今までの `signInWithOAuth`。決まりは `src/lib/domain/googleLogin.ts` だけで判定する。自作のボタンに替えない・ポップアップの形に戻さない(iOS は redirect が必須)・FedCM を入れない(保護者が管理する Google アカウントで入れなくなる)。受け口 `/api/auth/google` のアドレスは Google の側に登録してあるので、変えるときは両方を直す。Google からの POST には SameSite=Lax の Cookie が届かないので、`src/proxy.ts` のメンテナンスと入口パスワードはこの受け口だけ通す。登録の手順は `docs/operations.md` §2.4。
- **規約の文を変えたら、`src/lib/validation/person.ts` の版(`CURRENT_*_VERSION`)を上げる。** 上げると、次に開いたときに同意の画面が出て、同意するまで画面も API も止まる(利用規約とポリシーは全員、支え手向け利用規約は支える側の画面と API だけ)。判定は `src/lib/domain/consents.ts` だけで行い、API は `requireActiveAppUser` と `requireFace` が止める。同意し直していない人を通す `allowOutdatedConsent` は、同意する・退会する API だけに付ける(単体テストが見る)。毎日の処理が相談を AI に送る前にも、出した人の同意を確かめる(`withCurrentConsent`)。同意の記録は退会しても残るので、解決した相談を送る処理では、退会した人の相談も別に除く(`caseKnowledge.ts`)。
- **AI に渡す相談文は `maskPii` と `fenceConsultation` を通す。**
- **相談者は困りごとを選ばない。相談を届けるとき、保存する前に AI が指標を選ぶ**(#133、2026-11-17 運営了承。`src/lib/server/caseAi.ts` の `classifyConsultation`。代理の登録も同じ)。大項目は AI が選んだ指標からサーバーが決める(AI に大項目を答えさせない)。**緊急度と機微は、書いた言葉の判定(`detectUrgency`)と年齢を下限にし、AI の分類は上げる方向にだけ効かせる。AI が使えない・時間切れ・壊れた応答のときは機微(理由 `AI_UNAVAILABLE`)として届け**、運営は機微を外さない(`/admin/cases/[id]` でできるのは機微にすることだけ。2026-12-24 定例。それより前に運営が外した相談は、AI だけでは戻さない)。判定は `src/lib/domain/intake.ts` の `assessIntake`・`raiseWithAi`・`raiseWithAddendum` と `src/lib/domain/sensitivity.ts` だけで行う。分類できなかった相談は毎日の処理が分類し直す(上げる方向だけ)。相談者が書き足したとき(#193)も、書き足しを合わせて分類し直し、緊急・機微は上げる方向だけ(18歳未満の印は変えない。AI が使えなければ機微)。AI が選んだ指標(`intake_qna.indicator_source = 'AI'`)は相談者の画面に出さない。記録のための指標の確定は、これまでどおり運営の「指標の仕分け」と解決の時点の要約(下の #134 の項)。
- **相談を届けたあとに出すのは「相談に合いそうな支援団体」3 つ**(#138、2026-11-19 定例。v1.0.0 はこれが動いてから公開)。候補・並べ方・埋め草の決まりは `src/lib/domain/suggestions.ts` だけで判定し(窓口の種類と、どの主体の相談に出すかは `localGovWindows.ts`・`referrals.ts`)、作るのは `src/lib/server/suggestions.ts` の `generateSuggestions` だけ(`cases.suggestions_generated_at` を先に付けた処理だけが書く)。**0 件だった相談を作り直すのは、相談者が書き足したときだけ**(毎日の処理で作り直すこと(#143)は 2026-12-09 にやめた。岡本さん)。**地域の公的な窓口(自治体の窓口と、都道府県などが地域ごとに置く窓口)は、相談者の市区町村と都道府県を受け持つものだけを AI に見せる**(#173・#193)。地域・会社の相談には本人の危機の窓口(DV・児童相談所・生活保護など)を出さない。地区ごとの窓口は相談者の地区が分からないので出さない。11/19 定例の「自治体は提案しない」は「市区町村まで分からない」が理由だったが、10/30 に市区町村まで聞くと代表と合意済みだったので、2026-11-27 に岡本さんが見直した。**公的な窓口(自治体でない窓口と地域の公的な窓口)も民間の団体と一緒に AI に見せ、AI が選んだものだけを出す。AI が合わないと見た団体・窓口で 3 つに埋めない**(#193)。**並べ方は民間の団体が先。民間の団体で合うものが 3 つあるときは、地域の公的な窓口は 1 つまでで民間の後ろ。民間が 3 つに足りないときは、AI が選んだ公的な窓口で 3 つまで埋める**(2026-12-09 岡本さん。組むのは `pickSuggestions`)。候補は AI に DB の id でなく短い番号(`c1` から)で見せる(id を写させると作り物の id で形を埋めた。#193、経緯は `src/lib/ai/prompts/suggestOrganizations.ts` の冒頭)。候補にない番号・中身の無い理由がある答えは崩れた答えとし、1 回だけ聞き直す。**空の答え(1 つも選ばない)も 1 回だけ聞き直し、それでも空なら 0 件のままにして決まりの並びで埋めない**(2026-12-23 岡本さん。`src/lib/ai/askSuggestPicks.ts`)。選ぶ前に書かせる相談者の困りごと(`needs`)は相談の言い換えなので、残さず、ログにも出さない。AI が使えないとき(失敗・未設定・聞き直しても崩れた答え)は決まりの並びの上から 3 つで、地域の公的な窓口・緊急の電話窓口・#193 で足した窓口は入れない(`RULE_FALLBACK_PUBLIC_CATEGORIES`)。**全国の電話窓口(DV相談ナビ・189 など)は緊急と判定した個人の相談でだけ AI の候補に入れる。** 候補は全国から(#148): 同じ都道府県・全国の団体は手段を問わず、ほかの都道府県の団体は遠隔の手段で相談を受けているものだけ(地域の会員組織は除く。市区町村を受け持つ会員組織は相談者の市区町村のものだけ、`servesMemberArea`)。候補は指標の重なりと、相談文と団体の要約の埋め込みの近さ(pgvector、`match_directory_by_*`)で引く。**埋め込みは保存したベクトルと同じモデルでしか比べられないので、`AI_EMBEDDING_MODEL` はモデルを明示し、替えるときは `scripts/embed-directory-entries.mts` で全件を作り直してから替える。** 掲載台帳を取り込んだら埋め込みのスクリプトも流す。**取り込みで公開できなくなった行(名寄せで組の key でなくなった行の墓標など)は取り下げ(`visibility = WITHDRAWN`、`migrations/v2_24`)にし、また公開できれば戻す。掲載台帳を読む所は PUBLIC の行だけを読む**(#193。窓口の行は相談の受け方を見ずに引くので、相談の受け方を UNKNOWN に戻すだけでは候補に残る。HIDDEN は人が決める掲載停止で、取り込みは付けも外しもしない。決まりは `src/lib/domain/directoryImport.ts`)。候補は調べが付いた団体(`accepts_consultation = YES`)だけで、調べのない行を推測で候補にしない。団体の相談の受け方は directory-data が出典の引用つきで作る(#139)。
- **提案が 0 件のときは、見つからなかったことと「書き足す」と、分野を問わない窓口を 1 つ出す**(#193、2026-12-09 岡本さん)。**書き足しは追記だけで、元の文は変えない**(DB の `case_addenda`、`migrations/v2_22`。届けたあとは直せない)。書き足せるのは相談を決められる人が、受付中で提案を作り終えて 0 件の相談にだけで、字数 500・回数 3 まで(決まりは `src/lib/domain/caseAddenda.ts` だけ。DB の CHECK も同じ数で、単体テストが突き合わせる)。書き足しは相談の本文と同じく、相談者・相談を見られる支え手・運営の画面にすべて出す(本文を見せる API に書き足すときは `loadAddenda` も渡す)。書き足したら、元の文と合わせて分類し直し(応答の前に待つ。届けるときと同じ)、提案を作り終えた印を外して after で作り直す(Workers は after を 30 秒で打ち切るので、分類と提案の両方を after に入れない)。書き足しで緊急・機微に上がったら運営に知らせる(番号と上がった判定だけ。本文は載せない。`opsNotifyFormat.ts` の `CASE_RAISED`)。**分野を問わない窓口は提案ではないので `case_suggestions` に残さず、画面を開いたときに選ぶ**(どの窓口を選ぶかの決まりは `src/lib/domain/generalWindows.ts` だけ)。札に「運営から伝えてもらう」は出さない。
- **掲載台帳の行と支援団体を結ぶのは運営の承認のときだけ**(#140、2026-11-19 定例)。支援団体の申し込みで「この団体でしょうか」から選んだ行は `application.directoryEntryId` に残すだけで、承認で `claim_status = CLAIMED` にし、行の名前と活動地域を申し込みの内容に合わせる(出典の列は消さない)。決まりは `src/lib/domain/directoryClaim.ts` だけで判定する。DB の `directory_entries.name_key`(v2_17)は `nameKey` と同じ作りで、どちらかを変えるときは両方を直す(単体テストが突き合わせる)。取り込みで結んだ行の名前・活動地域を戻さない。
- **相談の時点の AI の要約は作らない**(#134)。支える側にも運営にも出さない。AI が書くのは題だけ。解決の時点の要約(`caseKnowledge.ts`、運営だけが見る)は別物。
- **相談者と支え手のやりとり(messages の USER)は、運営の要約にも分析にも使わず、AI に渡さない**(2026-11-27。2026-11-26 に電気通信事業の届出をしたので、やりとりは通信の秘密で守る。規約への包括の同意では足りない)。例外は本人が「訳を見る」を押したときの訳(`/api/cases/[id]/messages/translate`)だけで、送り手の同意の要否は規約の改定で弁護士に確かめる。解決の要約は相談の内容だけから作り、`scripts/tests/caseKnowledge.test.ts` が `caseKnowledge.ts` の messages の読み取りを止める。
- **画面の呼び方**(#135、2026-11-17 運営と決定): 相談する側は個人・会社・地域とも「相談者」、支える側の団体は「支援団体」(個人は「個人の支え手」、まとめて「支え手」)。会社・地域として相談するために登録したもの(`application.purpose = CONSULT`)は「相談者の会社・地域」と書き、画面では「会社」「自治体の課・町内会」と呼ぶ。支援団体と取り違えるので、どちらも「団体」だけで書かない。英語は requester / support organization / individual supporter、スペイン語は quien consulta / organización de apoyo。支える側の規約の題は「支え手向け利用規約」(2026-12 の改定案。前の題は「支える人と団体の決まり」)。
- **AI は `src/lib/ai/client.ts` の `generateJson` だけから呼び、提供元の SDK(`@anthropic-ai/sdk`)を import するのは `client.ts` だけ**(単体テスト `aiConfig.test.ts` が見る)。**提供元は Anthropic だけ**(#198、2026-12-09 岡本さん・代表。規約・プライバシーポリシーに書く送り先と一致させるため、鍵の有無でほかの会社に切り替える作りや控えの会社を足さない)。モデルは系統(`AI_ANTHROPIC_MODEL_FAMILY`。提案だけは `AI_ANTHROPIC_SUGGEST_MODEL_FAMILY`、#193)だけを持ち、版はコードにも設定にも書かず Models API からその系統の最新を選ぶ(読めないときだけ `src/lib/ai/config.ts` の既定の版)。指示は system、相談文は user に分け、答えの形は構造化出力(json_schema)で強制し、読み取り(`parse*`)も残す(形は文字数や数を縛れない)。温度は送らない。断りと出力の上限での打ち切りの扱いは `src/lib/ai/reply.ts` と `src/lib/server/caseAi.ts` の冒頭。**埋め込みは Cloudflare Workers AI(`@cf/baai/bge-m3`、1024 次元。#198 の 5)**で、アプリは Worker の AI binding(`AI`)を `client.ts` の `generateEmbeddings` からだけ呼び、掲載台帳の行は `scripts/embed-directory-entries.mts` が REST で作る(OpenAI には何も送らない)。次元は DB の列(`migrations/v2_23` の `vector(1024)`)と `src/lib/ai/embedding.ts` の `EMBEDDING_DIMENSIONS` をそろえる(単体テストが突き合わせる)。named environment は binding を引き継がないので、`wrangler.jsonc` の staging と production の両方に `ai` を書く。
- **体験ページ `/trial` は API・DB・AI を呼ばない。** 書いた文は端末の中だけで伏せ方を見せ、支援団体の画面での見え方は、書いた文と関係のない決まった見本を出す(2026-12-24 定例。11/6 から 12/24 までは、伏せた文を AI に送って題と分類を作っていた)。プライバシーポリシー第1条の「AIのサービスにも送りません」と対になっているので、AI を呼ぶ形に戻すときはポリシーも変える。
- **ボットよけ(Turnstile、#225)は、ログインのコードの送信・ログインしていない人のお問い合わせだけに付ける。** 相談を届けるときには出さない。`signInWithOtp` など Auth の CAPTCHA の対象の呼び出しを足すときは、`useTurnstile` で取った印を `options.captchaToken` で渡す(渡さないとログインできない)。確認が動かないときに人を黙って止めない: 画面は印が取れなくても送り、断るかはサーバーと Auth が決める。お問い合わせは印がない人も少ない別枠(1 日 20 件)で受け、運営への知らせに「ボットの確認なし」と書く(ログインのコードを受け取れない人の最後の行き先なので、断る側に変えない)。偽物・使用済みの印は断る。判定は `src/lib/domain/turnstile.ts` だけ。**画面を出す前に Auth の設定(`[auth.captcha]`)を true で流さない**(だれもログインできなくなる。順番と止め方は `docs/operations.md` §2.3)。
- **相談は先に書き、届けるときにログインする**(2026-11-17 岡本さん。会社・地域の登録も届けるときに求める)。`/consult/new`・`/consult/org` は `OptionalMe` で包む。書いた内容はログインの往復のあいだ端末の sessionStorage に預ける(`src/lib/domain/consultDraft.ts`。サーバーに送らない・届けたら消す)。相談を届ける API(`/api/cases`)は今までどおりログインが要る。
- `src/proxy.ts` が middleware の役(メンテナンスモード・Staging の入口パスワード・言語)。
- Tailwind のクラス名は補間や関数で組まず、完全な文字列で書く(ソースに現れないクラスは CSS が作られない)。Server Component から Client Component に関数を props で渡さない(型検査もビルドも通り、実行時に 500 になる)。
- 地域(`regions`)は外部キーの JOIN を使わず、2 回に分けて取る。
- 画面の言語は ja・en・es(v2.0、11/5 定例。中国語は入れない)。相談する側と支える側の画面は 3 言語、運営の画面は日本語だけ。文言は `messages/<言語>/app|consult|support.json` に足し、`npm run check:i18n` で 3 言語のキーをそろえる。
- 災害SOS(2026-09-16 に受付終了)の画面と処理は v2.0 で外した。再開するときは v1(main の履歴)から取り出して v2 の形で作り直す。
- 支え手は 1 件の相談に 3 者まで(`src/lib/domain/offers.ts`、DB の `accept_sos_offer`)。最初に選ばれた 1 者が中心。中心は相談者の同意を得てほかの支え手を招く(招かれた申し出は INVITED)。
- **支援団体の申し出の `offers.supporter_user_id` は「受け持つメンバー」**(#118)。管理の人と本人が替えられ、知らせ(選ばれた・新しいやりとり)とありがとうの宛先になる(`src/lib/domain/caseMember.ts` の `offerMemberUserId`)。申し出た人は `created_by_user_id` に残る。相談とやりとりは受け持つメンバーに限らず、支援団体の今いるメンバー全員が読める。
- 解決したときの社会貢献の記録は DB の `record_case_resolution` だけで付ける(手で確定・14 日の自動・運営が指標を直したとき、すべて同じ関数)。
- 画面の横スクロール化は、右端が切れて見えるとユーザーに却下されたことがある。
- **文字の大きさは役割の名前で書く**(`text-body` など 6 つ。`globals.css` の `--size-*` と `--text-*`。`text-[13px]` と書かない)。同じ名前でも相談する側と支える側で大きさが変わり、「わたし」で選ぶ倍率も掛かる。運営の画面は支える側と同じ大きさ。単体テスト(`scripts/tests/textSize.test.ts`)が、px の指定と、数字の名前(`text-t13` など。#219 で消した)を見つけると落ちる。
- **支援団体の種類を出すときは `src/lib/domain/orgKind.ts` の 6 つにそろえる**(コーポレートサイトの申し込みと同じ。2026-12-23 代表)。DB の `org_type` は 11 種のままで、画面に英字の値を出さない。コーディネーターになれる種類は `coordinatorKind` で決める(申し込みの選択肢に中間支援団体がないため、NPO/NGO・公的機関・その他も中間支援団体として受ける)。
- 作業の前後に `npm run lint -- --max-warnings 0`・`npx tsc --noEmit`・`npm run test:units`・`npm run check:i18n`・`npm run build` を通す。PR では CI(`.github/workflows/ci.yml`)が同じものと Workers 向けのビルド(`npm run build:cf`)を通す。画面で読み込むデータは `src/lib/client/useLoad.ts`、端末に覚える値は `src/lib/client/storedValue.ts` を使う(副作用の中で同期的に状態を変える書き方は lint が止める)。
- **v2.0 の作業中(#72)。Staging の DB は 2026-11-05 から v2 の形**(`migrations/v2_*.sql`)。dev の v1 の画面と部品は消した(v1 は main と archive のタグにある)。本番(main)は v1 の DB のまま。
- **相談者の会社・地域(相談のための団体、`application.purpose = CONSULT`)は支え手ではない**(#131、2026-11-17 代表了承)。審査は `NOT_APPLIED`(並べない)で、支える側の顔・相談への権限・招く団体・公開の一覧・コーディネーターに出さない。判定は `isSupporterPurpose`・`isListedSupporter`(`src/lib/domain/publicSupporter.ts`)と `src/lib/domain/orgVetting.ts` だけ。支えるときは管理の人が支援団体の申し込みをする(`/api/orgs/[id]/supporter-application`)。DB も `organizations_vetting_matches_purpose` で同じ決まりを持つ。登録の `application` に `purpose` を入れさせない(`newApplication`)。
- **支援団体の写真(#178)は Storage の公開バケット `supporter-photos` に置き、`organizations.photo_path` に置き場所だけを持つ。** 画面で正方形の 512px JPEG に描き直して送り、サーバーは描き直さず(Workers で sharp を使えない)`inspectSupporterPhoto`(`src/lib/domain/supporterPhoto.ts`)で形を確かめて付帯情報(Exif の位置情報など)を外してから置く。置く・外すは `src/lib/server/supporterPhotos.ts` だけ。配信の保存(CDN)は 1 時間で、外した写真もその間は公開のアドレスで見える。**個人の支え手の顔写真は、プライバシーポリシーの改定と一緒に扱うまで足さない**(2026-11-28 岡本さん)。
- **支える側から見える相談の決まりは `src/lib/domain/visibility.ts` だけで判定する。** API ごとに条件を書き直さない(個人の支え手に個人の相談を出さない・機微は2段階認証・自分の相談を出さない・相談者が退会した相談の中身を出さない)。**代理登録の相談を開く団体のメンバーも、支える側と同じ関門を通す**(`proxyCaseAccess`、#229)。相談を開く API は `resolveCaseAccess` が返す `BLOCKED`(支え手向け利用規約への同意・2段階認証がまだ)を `caseBlockedResponse` で返す(単体テストが見る)。
- **相談をさがすの一覧は最初から全国を出し、並べ方は `src/lib/domain/caseRanking.ts` だけで決める**(#211、2026-12-14 代表了承「居住地や困りごとの種類で壁を作らない」)。社会課題と地域の両方が合う → 社会課題だけ → 地域だけ → どちらも合わない、同じ段は待っている時間が長い順。社会課題は団体の `organizations.issue_areas`(v2_25)と個人の `supporter_profiles.skill_areas` で、どちらも `sanitizeSkillAreas` を通して保存する。**社会課題と活動地域は並びにだけ使い、見える範囲に使わない。**
- **コーディネーター(市区町村・中間支援団体)の画面を使えるのは、運営が確認した契約の期間のあいだだけ**(#212、2026-12-22 代表。面談の審査はしない)。使えるかは `src/lib/domain/coordinator.ts` の `supportStanding` だけで判定し、API は `requireCoordinator`(`src/lib/server/coordinator.ts`)を通す。見える相談の範囲は承認済みの支援団体と同じ(`visibility.ts`)で、**担当(地域・社会課題・チーム)は並び・切り替え・朝のメールにだけ使い、見える範囲を狭めない**。契約が終わった団体が開けるのは支援中(MATCHED)の相談だけで、解決・終了した相談は開けない(`keepsOngoing`)。まだ選ばれていない申し出は取り下げ、相談者も選べない(`src/lib/server/offerStanding.ts`)。契約だけの団体(`application.purpose = COORDINATOR`、審査は `NOT_APPLIED`)は、公開の一覧・審査の列・声をかける相手に出さず、「運営と面談済み」と書かない。v2_01 の `coordinator_scopes` は使わない。
- **コーディネーターの集計は `src/lib/domain/coordinatorStats.ts` を通した数だけを API から出す**(#212)。5 件に満たない数は、0 件のときも「5 件未満」と出し、5 件以上の数はそのまま出す(5 件ごとの切り捨ては、増減が見えず報告に使えないのでやめた。2026-12-22)。伏せた数からは割合も出さない。列は `statsLayout` が決め、地方の名前から都道府県ごとの表に切り替わる(`block`)。どの列も同じ伏せ方を通す。相談ごとの行・題・本文は出さない。
- **コーディネーターが団体に伝えてよいのは、相談の社会課題と都道府県だけ。** 声かけと朝のメールには番号と件数だけを書く。契約の金額・団体名・自治体名はこのリポジトリに書かない(公開のため。料金は DB の `coordinator_plans.fee_yen`)。
- **支援団体への知らせは、`src/lib/server/organizationContact.ts` の関数で送る**(#229)。メンバーのメールと、団体の連絡先のメール(`organizations.contact_email`)の両方に送り、送る団体の決まり・2 通送らないこと・止め方の文をここで守る。`notifyUsers` を直接呼ぶのは、やりとりの 1 通ごとの知らせと、団体でなく個人にあてた知らせだけ。連絡先のメールは運営と団体の管理の人にだけ返す。
- **見る人の端末に、外のサイトの画像などを直接読ませない**(#224。IP アドレスが外のサイトに届く)。お知らせのリンクの画像は `src/lib/news/linkImage.ts` を通す。外のサイトへ取りに行く処理は `src/lib/news/publicFetch.ts` を使い(内側のアドレスと転送先を確かめる)、URL を受け取って返すだけの公開の API を作らない。
- **支える側として活動できるのは18歳以上**(2026-11-06 代表。どの国でも同じ)。判定は `src/lib/domain/age.ts` の `canSupportAtAge` だけ。支える側の API は `requireFace` を通し、相談にかかわる API は `caseAccess` を通す(どちらも年齢を見る)。`loadFaces` は会社・地域として相談するときにも使うので、年齢で絞らない。
- **Google アナリティクスに送ってよい画面は `src/lib/domain/analytics.ts` の一覧だけ**(#187。入口と紹介の画面)。プライバシーポリシーの外部送信の表に書いてあるので、一覧を変えるときはポリシーも直す。画面を足しても、一覧に書かないかぎり送らない。gtag は一度読み込むと画面を移っても残り、送らない画面のアドレスを「前に見ていたページ」として送るので、送らない画面を開いたら読み込み直すまで止める(`src/lib/client/analytics.ts`)。GA を別の部品やタグで足さない。
- **運営の API で相談の本文(`cases.description_free`・`case_addenda`)を返すときは、`src/lib/server/caseViewLog.ts` で開いたことを `audit_logs` に残す**(規約で「確認の履歴を記録する」と約束している)。残せなかったら本文を返さない。題と本文は記録に入れない。
- **相談を取り消した理由(`cases.cancel_reason`・`cancel_reason_note`)を読めるのは運営だけ**(#241)。支え手・コーディネーター・相談者の API に返さず、AI にも送らない。支え手には「相談が取り消されました」とだけ伝える。読んでよいファイルは `scripts/tests/cancelReason.test.ts` が見る。
- **`contributions` は追記だけ。** UPDATE は DB が断る。直すときは CORRECTION の行を足す。退会しても消さない(2026-12-25。消すのは、今の規約に同意していない人の退会だけ)。
- **退会しても相談の題・本文・地域などは DB に残る。運営のほかには返さず、AI にも送らない**(#224、2026-12-25)。`cases.consultee_withdrawn_at` のある相談かは `src/lib/domain/visibility.ts` の `consulteeWithdrew` だけで判定する。相談を開く API は `resolveCaseAccess`(入れない相談として 404)か `loadSupportCase`(`caseRow` が null)を通せば止まる。支え手に見せるのは「相談者が退会しました」とだけ。相談の中身のある表(`cases`・`messages`・`offers` など)を読むファイルを足したら、止め方を決めて `scripts/tests/withdrawnCaseHidden.test.ts` の一覧に書く(書かないと落ちる)。
- **退会で消すもの・残すものは、規約とポリシーに書いて約束している**(#224。決まりは `docs/v2_design.md` §3 の「退会」、本体は DB の `withdraw_person`)。相談・利用者に列を足すとき、相談に付く表を足すときは、退会で消すか残すかを決め、消すなら `withdraw_person` を直して `scripts/tests/withdrawalErase.test.ts` に書く(登録情報とやりとりは消し、相談の題・本文などは残す。`cases.intake_qna` の項目も同じ)。相談を取り消した理由(#241)は、選んだ番号を残し、文章は題・本文と同じに扱う。**やりとりは通信の秘密なので、残す側に入れない。** 題・本文などは、本人が退会の画面で選べば消す。今の規約に同意していない人の退会では、社会貢献の記録も含めてすべて消す(どちらも `src/lib/domain/withdraw.ts` の `withdrawErasure` で決める)。`messages.sender_display_name_snapshot` の NULL は退会した人で、画面の言語で「退会した人」と出す。
- Cloudflare Workers への載せ替え中(v2.0、#72)。Vercel と Workers の両方で動く書き方にする: 環境の判定は `src/lib/deployEnv.ts`(`VERCEL_ENV` を直接見ない)、Workers で読めない Node のネイティブ部品(sharp など)を静的に import しない。**手元でビルドした Workers の成果物をデプロイしない**(OpenNext が `.env.local` の秘密キーを Worker のコードに焼き込む。`docs/operations.md` §2.1.1)。Next.js を上げたら Workers の Staging で画面が開くのを確かめる(OpenNext では 16.4.0 で全ページが 500 になった)。Workers の時計は計算中に進まないので、コードで測った時間に CPU は入らない(重さは Workers Logs の `cpuTimeMs` で見る)。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
