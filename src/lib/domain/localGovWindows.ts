// 相談に合う支援団体の提案に出す、地域の公的な窓口(自治体の窓口と、都道府県・国が地域ごとに置く窓口)の種類(#173、純粋)。
// 11/19 定例では「市区町村まで分からないと提案しにくい」ので出さないと決めたが、10/30 に市区町村まで聞くと代表と
// 合意済みだったため、2026-11-27 に岡本さんが見直した。相談者の市区町村(と都道府県)の窓口だけを出す。
// 種類の名前は directory_entries.categories と同じ(正本は directory-data の mappings/window-types.yaml)。
// 説明は AI が相談と見比べるために渡す(窓口には団体の調べ = consult_summary が無いため)。相談の主体(個人・地域・会社)ごとに持ち、
// その主体の相談に出さない種類は null にする。会社の相談には事業者向けの窓口だけを出し、個人の相談には事業者向けの窓口を出さない
// (2026-11-06 代表のメモ)。迷う種類は null(合わない窓口を AI に見せない)。
// directory-data#6 で、地域の相談に合う窓口 7 種類(市区町村の公害苦情・環境の担当課・市民活動の支援センター・商工会議所・商工会・
// 地域国際化協会・地方運輸局・都道府県の鳥獣被害対策)を足した(#193、2026-12-11 岡本さん「地域の相談でも提案 3 つを必須にする」)。
// 説明はそれぞれの出典(directory-data の sources.yaml)の一節に沿って書く
import type { SubjectType } from './intake'

// 民間の支援団体で合うものが 3 つあるとき、地域の公的な窓口は 3 つのうち 1 つまで。民間の支援団体の後ろに置く
// (行政は制度の枠で動き、NPO はその枠の外を救う。両方がいることに意味がある = AGENTS.md のサービスの考え方)。
// 民間が 3 つに足りないときは、AI が選んだ公的な窓口で 3 つまで埋める(#193。pickSuggestions)
export const LOCAL_GOV_WINDOW_LIMIT = 1

export type LocalGovWindowType = {
  // 個人の相談で AI に渡す説明。個人の相談に出さない種類(地域の活動・事業者の窓口)は null(#193)
  person: string | null
  // 地域(町内会・自治体の課など)の相談で AI に渡す説明。地域の相談に出さない種類は null(#193)。
  // 出すのは、地域の活動や住民どうしの支え合いを受け持つ窓口と、住民が地域の人のことで相談できる窓口だけ。
  // 本人の危機の窓口(DV・児童相談所・生活保護・精神保健・性暴力・犯罪被害・自殺対策・住まいを失った人)と、
  // 本人と家族の相談だけを受ける窓口(自立相談支援・障害・ひきこもり・若者・ひとり親・労働・仕事探し・子どもの権利・
  // 教育相談)は、町内会や自治体の課が地域として相談する先ではないので出さない。中身の分からない「その他の専門」も出さない。
  // 地域の環境の困りごとを受ける公害苦情相談窓口は出す(#193)
  community: string | null
  // 会社(相談者の会社)の相談で AI に渡す説明。会社の相談に出さない種類は null(#193)。
  // 出すのは、事業者や団体の運営の相談を受ける窓口(商工会議所・商工会・市民活動の支援センター)だけ
  company: string | null
}

export const LOCAL_GOV_WINDOW_TYPES: Readonly<Record<string, LocalGovWindowType>> = {
  // 市区町村の窓口
  SELF_RELIANCE_SUPPORT: { person: '自立相談支援機関。仕事・お金・住まいなど、暮らしに困ったときの相談(生活困窮者自立支援制度)', community: null, company: null },
  WELFARE_OFFICE: { person: '福祉事務所。生活保護など、暮らしが立ち行かないときの相談', community: null, company: null },
  // 地域包括支援センターは、地域の高齢者の見守りや、住民から気になる高齢者についての相談も受ける(介護保険法の総合相談支援)
  COMMUNITY_GENERAL_SUPPORT_CENTER: {
    person: '地域包括支援センター。高齢者の介護・暮らしの総合相談(本人と家族)',
    community: '地域包括支援センター。高齢者の介護・暮らしの総合相談。地域の高齢者の見守りや、住民からの気になる高齢者についての相談も受ける',
    company: null,
  },
  CHILD_FAMILY_CENTER: {
    person: 'こども家庭センター。子育て・妊娠・家庭の相談',
    community: 'こども家庭センター。子育て・妊娠・家庭の相談を受け、地域の子育て支援の活動ともつながっている',
    company: null,
  },
  // 社会福祉協議会は地域福祉の推進を役目とする団体(社会福祉法 109 条)。ボランティアセンターや地域の活動の立ち上げの相談を受ける
  MUNICIPAL_SOCIAL_WELFARE_COUNCIL: {
    person: '市区町村の社会福祉協議会。暮らしの困りごとの相談や、お金の貸し付けの相談',
    community: '市区町村の社会福祉協議会。地域の支え合いの活動(見守り・サロン・子ども食堂など)やボランティア活動の立ち上げ・運営の相談',
    company: null,
  },
  DISABILITY_CORE_CONSULTATION_CENTER: { person: '基幹相談支援センター。障害のある人と家族の相談', community: null, company: null },
  HIKIKOMORI_MUNICIPAL_WINDOW: { person: 'ひきこもりの相談窓口(本人と家族)', community: null, company: null },
  WOMEN_DV_MUNICIPAL_WINDOW: { person: '女性相談・DV 相談の窓口', community: null, company: null },
  FOREIGN_RESIDENT_CONSULTATION: {
    person: '外国人住民の相談窓口(暮らし・手続き・言葉)',
    community: '外国人住民の相談窓口(暮らし・手続き・言葉)。地域に住む外国人を手助けするときの相談先にもなる',
    company: null,
  },
  // 重層的支援体制整備事業(社会福祉法 106 条の 4)の窓口。分野を問わない相談と、地域づくりへの支援を受け持つ
  COMPREHENSIVE_WELFARE_CONSULTATION: {
    person: '福祉の総合相談窓口。分野を問わず、どこに相談すればよいか分からない困りごとを受ける',
    community: '福祉の総合相談窓口。分野を問わず、どこに相談すればよいか分からない困りごとを受け、地域の支え合いの取り組みにもつなぐ',
    company: null,
  },
  // 消費生活センターは、地域で高齢者などを消費者被害から守る見守り(消費者安全法の地域協議会)や出前講座も受け持つ
  CONSUMER_CENTER: {
    person: '消費生活センター。契約・買い物・悪質な勧誘や詐欺のトラブルの相談',
    community: '消費生活センター。契約・悪質な勧誘や詐欺のトラブルの相談。地域で高齢者などを消費者被害から守る見守りや出前講座の相談にも応じる',
    company: null,
  },
  // 都道府県などが地域ごとに置く窓口
  CHILD_GUIDANCE_CENTER: { person: '児童相談所。子どもの虐待・養育・非行の相談', community: null, company: null },
  SPOUSAL_VIOLENCE_CENTER: { person: '配偶者暴力相談支援センター。配偶者やパートナーからの暴力の相談', community: null, company: null },
  WOMEN_SUPPORT_CENTER: { person: '女性相談支援センター。DV・性暴力・生活に困った女性の相談', community: null, company: null },
  MENTAL_HEALTH_WELFARE_CENTER: { person: '精神保健福祉センター。こころの病気や依存症の相談', community: null, company: null },
  MENTAL_HEALTH_DIAL_WINDOW: { person: 'こころの健康相談の電話窓口', community: null, company: null },
  HIKIKOMORI_SUPPORT_CENTER: { person: 'ひきこもり地域支援センター(本人と家族)', community: null, company: null },
  YOUTH_SUPPORT_STATION: { person: '地域若者サポートステーション。15〜49歳の、働くことに踏み出す相談', community: null, company: null },
  PREF_YOUTH_CONSULTATION: { person: '若者の総合相談', community: null, company: null },
  PREF_HOUSING_LOSS_SUPPORT: { person: '住まいを失った人・失いそうな人の相談', community: null, company: null },
  PREF_FOREIGN_RESIDENT_CONSULTATION: {
    person: '外国人の相談',
    community: '都道府県の外国人の相談窓口(暮らし・手続き・言葉)。地域に住む外国人を手助けするときの相談先にもなる',
    company: null,
  },
  PREF_SUICIDE_PREVENTION: { person: '死にたい気持ち・こころの電話相談', community: null, company: null },
  PREF_SINGLE_PARENT_SUPPORT: { person: 'ひとり親家庭の相談', community: null, company: null },
  PREF_CRIME_VICTIM_SUPPORT: { person: '犯罪被害者の相談', community: null, company: null },
  PREF_SEXUAL_VIOLENCE_ONESTOP: { person: '性犯罪・性暴力の被害の相談(ワンストップ支援センター)', community: null, company: null },
  PREF_DEVELOPMENTAL_DISABILITY_CENTER: { person: '発達障害者支援センター', community: null, company: null },
  PREF_LABOR_CONSULTATION: { person: '労働相談(解雇・賃金の未払い・ハラスメントなど)', community: null, company: null },
  PREF_EMPLOYMENT_SUPPORT: { person: '仕事探しの相談', community: null, company: null },
  PREF_CHILD_RIGHTS_CONSULTATION: { person: '子どもの権利・子ども向けの相談', community: null, company: null },
  PREF_EDUCATION_CONSULTATION: { person: '教育相談・いじめの相談', community: null, company: null },
  PREF_OTHER_SPECIALIZED: { person: '都道府県の専門の相談窓口', community: null, company: null },
  // 都道府県の公害苦情相談窓口(公害紛争処理法 49 条。directory-data#4)。地域ごとに置く県では、出先の窓口ごとに行がある(受け持ちは行の担当メモ)。
  // 住民本人の苦情も、町内会や自治体の課がまとめて相談するときも受ける(#193)
  POLLUTION_COMPLAINT_WINDOW: {
    person: '都道府県の公害苦情相談窓口。騒音・振動・悪臭・大気や水・土壌の汚染など、公害の苦情の相談',
    community: '都道府県の公害苦情相談窓口。地域の騒音・振動・悪臭・大気や水・土壌の汚染など、公害の苦情の相談を受け、調べや助言につなぐ',
    company: null,
  },

  // ---- directory-data#6 で足した、地域の相談に合う窓口(#193) ----
  // 市区町村の公害苦情・環境の担当課(総務省公害等調整委員会「公害苦情相談窓口」の市区町村の表)。行の名前は課・係の名前
  // (「…市市民課戸籍住民係」など)で種類が分からないので、説明の頭に種類を書く。住民本人の苦情も、地域としての相談も受ける
  MUNICIPAL_POLLUTION_COMPLAINT_WINDOW: {
    person: '市区町村の公害苦情・環境の担当課。騒音・振動・悪臭・大気や水・土の汚染・不法投棄など、身の回りの公害の苦情の相談',
    community: '市区町村の公害苦情・環境の担当課。地域の騒音・振動・悪臭・大気や水・土の汚染・不法投棄など、公害の苦情の相談を受け、調べや助言につなぐ',
    company: null,
  },
  // 市民活動・NPO の支援センター(日本NPOセンター「NPO支援センター一覧」。掲載の条件は「NPOの組織相談に対応できるスタッフが常勤している」)。
  // 地域の活動と、NPO など団体の運営の相談を受ける。個人の暮らしの相談の窓口ではない
  CIVIC_ACTIVITY_SUPPORT_CENTER: {
    person: null,
    community: '市民活動・NPO の支援センター。地域の活動(子ども食堂・祭り・防災・住民の乗り合いなど)の立ち上げ・運営・担い手・資金の相談',
    company: '市民活動・NPO の支援センター。NPO など市民活動の団体の立ち上げ・運営(組織・担い手・資金)の相談',
  },
  // 商工会議所(日本商工会議所「商工会議所検索」)と商工会(全国商工会連合会「商工会WEBサーチ」)。市の中心は商工会議所、
  // 町村は商工会と受け持ちが分かれる。会社の経営の相談と、商店街・地域の経済の相談を受ける。個人には出さない(事業者向け)
  CHAMBER_OF_COMMERCE: {
    person: null,
    community: '商工会議所。商店街・観光など、地域の経済・商工業の振興の相談',
    company: '商工会議所。地域の中小企業・小規模事業者の経営(資金繰り・販路・創業など)の相談',
  },
  SHOKOKAI: {
    person: null,
    community: '商工会。町村の商店街・観光など、地域の経済・商工業の振興の相談',
    company: '商工会。町村など地域の小規模事業者の経営(資金繰り・販路・創業など)の相談',
  },
  // 地域国際化協会(自治体国際化協会「地域国際化協会ダイレクトリー」。「様々な生活相談や専門相談を多言語でお受けしています」)。
  // 都道府県と政令市に 1 つ。会社の外国人の雇用の相談は外国人在留総合インフォメーションセンター(referrals.ts)が受ける
  REGIONAL_INTERNATIONAL_ASSOCIATION: {
    person: '地域国際化協会(国際交流協会)。外国人住民の暮らしの相談を多言語で受ける',
    community: '地域国際化協会(国際交流協会)。地域に住む外国人との共生(多文化共生)の取り組みや、外国人住民の手助けの相談',
    company: null,
  },
  // 地方運輸局(沖縄は沖縄総合事務局)の地域公共交通の担当(国土交通省「地域公共交通に関して、もっとお聞きになりたい場合は、
  // お住まいの地域の運輸局にお尋ねください」)。受け持ちは複数の都道府県(service_codes)
  TRANSPORT_BUREAU_PUBLIC_TRANSIT: {
    person: null,
    community: '地方運輸局の地域公共交通の担当。路線バスの廃止・減便や住民の移動手段の確保など、地域公共交通の制度の相談',
    company: null,
  },
  // 都道府県の鳥獣被害対策の担当部署(農林水産省「都道府県における鳥獣被害対策担当部署一覧」)
  PREF_WILDLIFE_DAMAGE_WINDOW: {
    person: null,
    community: '都道府県の鳥獣被害対策の担当部署。イノシシ・シカ・サルなどによる農作物などの被害の対策の相談',
    company: null,
  },

  // ---- 市区町村の役所の担当課(#193。directory-data#6 のやること 3 で、市区町村ごとに公式サイトを調べたもの) ----
  // 地域の相談のうち、津波の避難・路線バス・祭りの担い手・獣害・空き家は、都道府県や国の窓口しか無く 3 つに届かなかった。
  // 説明は directory-data の mappings/window-types.yaml の hint(その仕事の担当としてページに載っている課だけを挙げる)に沿って書く。
  // 地域づくりと防災の担当課は、町内会・自主防災会などの活動を支える窓口なので個人の相談には出さない
  MUNICIPAL_COMMUNITY_DEVELOPMENT_WINDOW: {
    person: null,
    community: '市区町村の役所の、地域づくり・市民協働の担当課。自治会・町内会や地域の団体の活動(行事・祭り・集会所・担い手づくりなど)への助成や支援の相談',
    company: null,
  },
  MUNICIPAL_DISASTER_PREVENTION_WINDOW: {
    person: null,
    community: '市区町村の役所の防災の担当課。自主防災組織(自主防災会)の活動への支援、地区の避難の計画・訓練、避難場所の相談',
    company: null,
  },
  MUNICIPAL_PUBLIC_TRANSIT_WINDOW: {
    person: '市区町村の役所の地域公共交通の担当課。コミュニティバスや乗り合いタクシーなど、車を運転できない人の移動手段の相談',
    community: '市区町村の役所の地域公共交通の担当課。路線バスの廃止・減便、コミュニティバス、住民による乗り合いなど、地域の移動手段の確保の相談',
    company: null,
  },
  MUNICIPAL_WILDLIFE_DAMAGE_WINDOW: {
    person: '市区町村の役所の鳥獣被害対策の担当課。イノシシ・シカ・サル・クマなどの被害や出没、電気柵などの補助の相談',
    community: '市区町村の役所の鳥獣被害対策の担当課。イノシシ・シカ・サル・クマなどの被害や出没、電気柵などの補助、捕獲の相談',
    company: null,
  },
  MUNICIPAL_VACANT_HOUSE_WINDOW: {
    person: '市区町村の役所の空き家の担当課。近所の管理されていない空き家や、自分や親の空き家の管理・活用の相談',
    community: '市区町村の役所の空き家の担当課。管理されていない危険な空き家への対応や、空き家の活用(空き家バンクなど)の相談',
    company: null,
  },

  // ---- 農林の担当と教育委員会(#193、2026-12-16 岡本さん「足してみてください」。directory-data#6 で同じように調べたもの) ----
  // 30 自治体の外の市区町村で測ると、山の境界・田んぼの担い手・部活動の地域移行・神楽の後継者の相談は、受け持つ窓口の種類が
  // 台帳に無く 3 つに届かなかった。農地と山林は、相続した農地や山をどうするかという個人の相談も受ける。
  // 部活動と文化財の担当課は、保護者会・クラブ・保存会などの活動を支える窓口なので個人の相談には出さない
  MUNICIPAL_AGRICULTURE_WINDOW: {
    person: '市区町村の役所の農業の担当課(農業委員会を含む)。続けられなくなった田畑や相続した農地の貸し借り・管理の相談',
    community: '市区町村の役所の農業の担当課(農業委員会を含む)。田畑の担い手不足・耕作放棄地・農地の貸し借り、草刈りや水路・ため池の共同の手入れへの交付金の相談',
    company: null,
  },
  MUNICIPAL_FORESTRY_WINDOW: {
    person: '市区町村の役所の山林・林業の担当課。相続した山や手入れできない山林の管理、山林の境界や持ち主の相談',
    community: '市区町村の役所の山林・林業の担当課。地域の山林の境界や持ち主、間伐や竹林の手入れ、手入れできない山林の管理の相談',
    company: null,
  },
  MUNICIPAL_SCHOOL_CLUB_SPORTS_WINDOW: {
    person: null,
    community: '市区町村の部活動の地域移行・スポーツの担当課(教育委員会など)。中学校の部活動を地域のクラブで続けることや、子どもと地域のスポーツ活動の相談',
    company: null,
  },
  MUNICIPAL_CULTURAL_HERITAGE_WINDOW: {
    person: null,
    community: '市区町村の文化財・伝統芸能の担当課(教育委員会など)。祭り・神楽・囃子などの伝統芸能や、地域の歴史・記録の保存と後継者の育成の相談',
    company: null,
  },

  // ---- 都道府県ごとの農地・山林・動物・空き家の窓口(#193、2026-12-16 岡本さん「A かな」。directory-data#6 で全国の一覧から取ったもの) ----
  // 田んぼの担い手・山の境界・竹林・野良猫・空き家の相談では、合う窓口が市区町村に 1〜2 つしか無く、2 つ目・3 つ目が足りなかった。
  // 説明は出典の一覧(農林水産省・林野庁・全国森林組合連合会・環境省・全国宅地建物取引業協会連合会)の表題に沿って書く
  PREF_FARMLAND_BANK: {
    person: '農地中間管理機構(農地バンク。都道府県に 1 つ)。相続した農地や、続けられなくなった田畑を担い手に貸す仲立ちの相談',
    community: '農地中間管理機構(農地バンク。都道府県に 1 つ)。耕し手のいなくなる農地を貸したい・借りたいときの、貸し借りの仲立ちの相談',
    company: null,
  },
  PREF_FORESTRY_WINDOW: {
    person: '都道府県の森林整備の担当課。持っている山の間伐・植え替えなどの手入れと、その補助の相談',
    community: '都道府県の森林整備の担当課。地域の山林の間伐・植え替えなどの手入れと、その補助の相談',
    company: null,
  },
  PREF_FOREST_VOLUNTEER_WINDOW: {
    person: null,
    community: '都道府県の森林ボランティアの相談窓口。住民の団体で里山・竹林・森林の手入れをするときの相談',
    company: null,
  },
  PREF_FOREST_OWNERS_FEDERATION: {
    person: '森林組合の都道府県の組織。持っている山の手入れや間伐を森林組合に頼むときの相談',
    community: '森林組合の都道府県の組織。地域の山の手入れや間伐を森林組合に頼むときの相談',
    company: null,
  },
  // 指定都市・中核市には市の窓口がある。種類ごとに市区町村の窓口を先に 1 つ出すので(pickLocalGovWindows)、都道府県の窓口は重ねて出ない
  ANIMAL_WELFARE_WINDOW: {
    person: '動物愛護管理の担当部署(都道府県か市)。犬や猫の飼い方・飼えなくなったとき・多頭飼育・飼い主のいない猫の相談',
    community: '動物愛護管理の担当部署(都道府県か市)。飼い主のいない猫の餌やり・ふん・繁殖や多頭飼育など、地域の犬や猫の困りごとの相談',
    company: null,
  },
  VACANT_HOUSE_CONSULTATION: {
    person: '宅建協会などの空き家相談窓口(都道府県に 1 つ)。空き家・空き地を売る・貸す・管理する相談',
    community: '宅建協会などの空き家相談窓口(都道府県に 1 つ)。地域の空き家・空き地を売る・貸す・管理することの、不動産の面からの相談',
    company: null,
  },

  // ---- 都道府県の文化財と部活動の担当課(#193、2026-12-23。全国の一覧が無いので 47 都道府県のサイトを 1 つずつ調べたもの。directory-data#6) ----
  // 神楽などの伝統芸能と部活動の相談では、合う窓口が市区町村の担当課 1 つしか無かった
  PREF_CULTURAL_HERITAGE_WINDOW: {
    person: null,
    community: '都道府県の文化財の担当課。祭り・神楽・囃子などの伝統芸能や、地域の文化財の保存・継承と、その補助の相談',
    company: null,
  },
  PREF_SCHOOL_CLUB_WINDOW: {
    person: null,
    community: '都道府県の部活動の地域移行の担当課(教育委員会など)。中学校の部活動を地域のクラブで続けることの相談',
    company: null,
  },
}

export const LOCAL_GOV_WINDOW_CATEGORIES = Object.keys(LOCAL_GOV_WINDOW_TYPES)

// 政令市で、市の全体を受け持つ窓口の種類。台帳の団体コードは建物のある区になるので、区だけで見ると「ほかの区の窓口」に見えて、
// その区の人にしか出なかった(仙台市の社会福祉協議会の本所は青葉区にあり、太白区の人の相談に出なかった。20 の政令市すべてで、
// 消費生活センター・精神保健福祉センター・商工会議所なども同じ。#193)。名前に区の名前が入っている窓口は、この種類でも区の窓口として扱う
// (suggestions.ts の wardOfWindow)。区ごと・地域ごとに置く種類(福祉事務所・こども家庭センター・自立相談支援・基幹相談支援・
// 児童相談所・商工会・福祉の総合相談)は入れない。それらは市に 1 つだけのときに市の窓口とみなす(soleCityWindowIds)
export const CITY_WIDE_WINDOW_CATEGORIES: ReadonlySet<string> = new Set([
  'MUNICIPAL_SOCIAL_WELFARE_COUNCIL', 'CONSUMER_CENTER', 'MENTAL_HEALTH_WELFARE_CENTER', 'MENTAL_HEALTH_DIAL_WINDOW',
  'HIKIKOMORI_SUPPORT_CENTER', 'HIKIKOMORI_MUNICIPAL_WINDOW', 'FOREIGN_RESIDENT_CONSULTATION', 'REGIONAL_INTERNATIONAL_ASSOCIATION',
  'CIVIC_ACTIVITY_SUPPORT_CENTER', 'CHAMBER_OF_COMMERCE', 'MUNICIPAL_POLLUTION_COMPLAINT_WINDOW',
  'MUNICIPAL_COMMUNITY_DEVELOPMENT_WINDOW', 'MUNICIPAL_DISASTER_PREVENTION_WINDOW', 'MUNICIPAL_PUBLIC_TRANSIT_WINDOW',
  'MUNICIPAL_WILDLIFE_DAMAGE_WINDOW', 'MUNICIPAL_VACANT_HOUSE_WINDOW',
  'MUNICIPAL_AGRICULTURE_WINDOW', 'MUNICIPAL_FORESTRY_WINDOW', 'MUNICIPAL_SCHOOL_CLUB_SPORTS_WINDOW', 'MUNICIPAL_CULTURAL_HERITAGE_WINDOW',
  'ANIMAL_WELFARE_WINDOW',
])

// その相談で使う説明(個人の相談は person、地域の相談は community、会社の相談は company)。国の相談には出さない
function textFor(type: LocalGovWindowType, subject: SubjectType): string | null {
  switch (subject) {
    case 'PERSON':
      return type.person
    case 'COMMUNITY':
      return type.community
    case 'COMPANY':
      return type.company
    case 'NATION':
      return null
  }
}

// その相談に出せる地域の公的な窓口の種類(DB で引くときの絞り込み)
export function localGovCategoriesFor(subject: SubjectType): string[] {
  return LOCAL_GOV_WINDOW_CATEGORIES.filter((c) => textFor(LOCAL_GOV_WINDOW_TYPES[c], subject) !== null)
}

// 窓口の種類のうち、その相談に出せる最初のもの。無ければ null(その相談には出さない)
export function localGovWindowType(categories: readonly string[], subject: SubjectType): string | null {
  for (const c of categories) {
    const type = LOCAL_GOV_WINDOW_TYPES[c]
    if (type && textFor(type, subject) !== null) return c
  }
  return null
}

// 窓口の種類のうち、その相談に出せるものすべて(行の並びのまま)。小さな町村では 1 つの課が防災・地域づくり・交通を兼ねる
export function localGovWindowTypes(categories: readonly string[], subject: SubjectType): string[] {
  return [...new Set(categories)].filter((c) => LOCAL_GOV_WINDOW_TYPES[c] !== undefined && textFor(LOCAL_GOV_WINDOW_TYPES[c], subject) !== null)
}

// 窓口の説明(その相談に出せる種類の説明をすべて並べる)。出せる種類が無ければ null。
// 最初の種類だけを渡すと、兼ねているほかの仕事(防災と路線バスを受け持つ総務課の路線バス)が AI に伝わらない(#193)
export function localGovWindowDescription(categories: readonly string[], subject: SubjectType): string | null {
  const texts = localGovWindowTypes(categories, subject).map((t) => textFor(LOCAL_GOV_WINDOW_TYPES[t], subject)!)
  return texts.length > 0 ? texts.join(' / ') : null
}

// 相談者の市区町村のコードの並び(政令市の区を選んだ人は、区と市の両方。市の窓口は区の人も受けるため)
export function municipalityCodesOf(code: string | null, parentCode: string | null): string[] {
  if (!code) return []
  return parentCode && parentCode !== code ? [code, parentCode] : [code]
}

// 政令市の区の名前から市の名前を除く(「横浜市港北区」→「港北区」)。窓口の名前に入っている区の名前と見比べるため
export function shortWardName(wardName: string, cityName: string): string {
  return cityName && wardName.startsWith(cityName) ? wardName.slice(cityName.length) : wardName
}
