// 相談文にあれば会社を出さない言葉(#207。純粋関数)。種類を選ぶ AI の答えによらず止める、2 つ目の決まり。
// 引っ越し・鍵・修理の相談の裏に、お金・病気・暴力・もめごとなどの事情があるときに、会社だけを見せて済ませないため。
// 迷う言葉は止める側に入れる(止めても、支援団体の提案はこれまでどおり出る)。外すのは、同じ字で別の意味になると分かる言葉だけ
// (「差別化」「監視カメラ」「請求書のソフト」「だけが」「sin embargo」など)。緊急の言葉(src/lib/urgency.ts)は、届けたときに緊急として先に止まる。
// 見るのは、画面の言語と同じ日本語・英語・スペイン語だけ。ネイティブ/専門家の確認が必要な暫定リスト
import type { SubjectType } from './intake'

// 大文字・全角・アクセント記号・カタカナの書き分けで抜けないように、表と相談文を同じ形にそろえる
const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
// 見えない空白(書式の文字・ハングルと点字の空白)
const INVISIBLE = /[\p{Cf}\u034f\u115f\u1160\u2800\u3164\ufe00-\ufe0f]/gu
function fold(text: string): string {
  const plain = text.replace(INVISIBLE, '').normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").normalize('NFD').replace(/([a-z])[\u0300-\u036f]+/g, '$1').normalize('NFC')
  return toHiragana(plain).replace(/\s+/g, ' ')
}

// 字のあいだに記号を入れた書き方(「借・金」「s.c.a.m」)でも見る。句点と読点は、別の文どうしをつながないように残す
const PACKED = /[\s・.*_~/|+=^#'"`\u2010-\u2015-]/g
const SPELLED = /(?<![a-z])[a-z](?:[・.*_~/|+=^#-][a-z]){2,}(?![a-z])/g
// 日本語は空白と改行を詰めた文で見る。英語とスペイン語は語の初めから見る(終わりまで見るものは \\b を付ける。アクセント記号なしで書く)
const japanese = (...words: string[]) => new RegExp(words.map(toHiragana).join('|'))
const latin = (...words: string[]) => new RegExp(`(?<![a-z])(?:${words.join('|')})`)
// 「〜してくれない」。「直してくれませんか」「直してくれないでしょうか」は頼みごとなので当てない
const REFUSED = 'くれ(?:ない(?!か|で)|なか|ず|ません(?!か))'

// 「けが」。「だけがはがれた」「きっかけが」「片付けが」などの「〜けが」に当てないように、前の字と続く字で見る
const KEGA = '(?<![だかわつうどぬあ付掛受届助明開抜欠溶焼避砕負続設向])けが'

// どの相談でも止める言葉: 暴力・人の命とけが・差別・もめごと・借金。
// 会社・地域の相談は、業種や商品の話(介護施設・請求書のソフト・子どもの送迎)が多いので、ここにある言葉だけで止める
const JA_ALWAYS = japanese(
  '借金', 'しゃっきん', '破産', '差し押さ', '差押', '滞納', '払え(?:な|ず|ま|ん|そうに)', '払って(?:くれ|もらえ)(?:な|ま|ず)', '払われ(?:な|ま|ず)', '資金繰り', '倒産', '未払い', '不払い',
  '殴', 'なぐられ', 'なぐって', 'なぐる(?!み)', '蹴ら', 'ぼうりょく', '乱暴', '暴行', '暴言', '脅さ', '脅し', '脅迫', 'おどさ', 'おどし', '逃げ', 'にげ(?:た|て|る|ら)', '虐待', '(?<![a-z])dv(?![a-z])', 'ストーカー', 'つきまと', '付きまと', '盗聴', '盗撮', '性被害', '(?<![一-龠])性的', '痴漢',
  '騙', 'だまさ', '(?<!だまし)だまし(?!だまし)', '詐欺', 'ぼったく', 'ぼられ', '訴えら', '訴えたい', '訴える(?:と|ぞ|こと|つもり|しか|べき)', '訴訟', '裁判', '提訴', '弁護士', '司法書士', '賠償', '慰謝料', '示談', '違法', '逮捕',
  '揉め', 'もめ(?:て|た|そう|ごと|事)', '立ち退', '立退', '嫌がらせ', 'いやがらせ', 'ハラスメント', 'パワハラ', 'セクハラ', 'モラハラ', 'カスハラ',
  'いじめ(?!じめ)', '苛め', '虐め', '不登校', '児童労働', '差別(?!化)', '偏見', '外国人だから', '外国人(?:だ|である)?という', '外国人を理由',
  '解雇', '[をがに]クビに', '過労', '労災', '自殺', '死亡', '亡くなった(?:人|方|社員|従業員)', `${KEGA}人`, '怪我人', '重傷', '食中毒(?:が(?:出|起|発生)|を(?:出|起こ)し(?:て|た))',
)
const LATIN_ALWAYS = latin(
  // 英語
  'debts?\\b', 'bankrupt', 'overdue', "(?:can't|cannot|can not|couldn't|could not|unable to) (?:even )?(?:afford|pay)", 'unpaid', 'foreclos', 'evict',
  'beat(?:s|en|ing)? (?:me|us|my)\\b', 'hit(?:s|ting)? me\\b', 'hurt(?:s|ing)? (?:me|us)\\b', 'violen', 'abus', 'threat', 'stalk', 'escape(?! de)', 'escaping', 'flee', 'fled\\b', 'run(?:ning)? away', 'get(?:ting)? away from', 'harass', 'bull(?:y|ie)', 'assault', 'wiretap', 'hidden (?:camera|mic)', 'spy(?:ing)?\\b',
  'scam', 'fraud', 'cheated', 'ripped off', 'rip-?off', 'overcharged', 'sue\\b', 'sued\\b', 'suing\\b', 'lawsuit', 'lawyer', 'attorney', '(?:in|to) court\\b', 'illegal', 'arrest', 'compensation',
  'discriminat', 'racis', 'fired\\b', 'laid off', 'layoffs?\\b', 'injur', 'child labou?r', 'suicid', '(?:workers?|employees?|someone|person|people) died', 'food poisoning (?:case|outbreak|happened|occurred)',
  // スペイン語
  'deudas?\\b', 'bancarrota', 'quiebra', '(?:puedo|podemos|puede|pude|pudimos|alcanza para|poder) pagar', 'no (?:me|nos) alcanza', 'impag', '(?<!sin )embarg', 'desaloj', 'desahuci',
  'me (?:pega|golpea|pego|golpeo|persigue|acosa)\\b', 'a golpes\\b', 'maltrat', 'amenaz', 'acos(?:o|a|ador|ando)\\b', 'huir', 'huyendo', 'escapar', 'agresi', 'microfonos? ocult', 'camaras? ocult', 'espia',
  'estafa', 'fraude', 'engan(?:o|a|aron|ado|ada)\\b', 'demand(?:ar|arme|aron)\\b', 'abogad', 'juicio', 'juzgado', 'tribunal', 'ilegal', 'denunci', 'indemniza',
  'discrimin', 'me (?:han )?despid', 'despido\\b', 'fui despedid', 'herid[oa]s?\\b', 'trabajo infantil', 'intoxicacion',
)

// 「入りこんで」「やっぱりこんな」「シリコンが」などに当てない
const RIKON = ['(?<!し)りこん(?:を|の|は|届|が(?!ら)|し[たてまよ]|す[るれ]|と(?!ろ))']

// 個人の相談だけで止める言葉: お金・病気・介護・子育て・仕事・在留・家族の事情・頼れる人がいないこと
const JA_PERSON = japanese(
  '請求(?!書(?:を|の)?(?:作る|作れる|作成する|作成|発行する|発行)?(?:ための)?(?:ソフト|アプリ|システム))', '返金', '返して(?:くれ|もらえ)', '取られ', '解約(?!(?:と|して)、?(?:新しい|別の|ほかの|他の))', '違約金', 'クーリングオフ', '契約した覚え', '(?:近所|隣|大家|管理会社|業者|家族|親族|金銭|お金の?)[^。]{0,8}トラブル', 'トラブルにな', '隣人', '騒音(?!の(?:少な|小さ))', '苦情', 'クレーム', '敷金', '原状回復', '保証人', '法律', '法的', '相続', '遺産', '遺品', '追い出', '出て(?:い|行)け', `(?:直して|対応して|相手にして|取り合って|応じて)${REFUSED}`, '警察',
  '(?<![クド])ローン', '(?:金|かね)(?:が|も|は)(?:ほとんど|全然|まったく|全く|もう|あまり)?(?:な[いくけ]|無[いくけ]|ありません|足り|底)', 'お金に(?:困|余裕)', '(?:家計|経済|生活)[^。]{0,6}余裕', '払う(?:お金|余裕)', '生活費', '生活保護', '生活が(?:苦|厳)', '貧', '家賃が高', '家賃[をがも][^。]{0,6}(?:ため(?:て|た|こ)|溜|貯め|たまっ|遅れ|待っ)', 'ギャンブル', 'パチンコ',
  '介護', '(?<![0-9一二三四五六七八九十何せきちいっん])かいご(?!はん|とに|ろ|う)', '認知症', '寝たきり', '要支援', 'デイサービス', '(?<!通信|システム|電波|接続|回線|機器|ネット|サーバー)障害(?!物)', '障がい', '車椅子', '車いす', '病(?!院(?:の(?:近く|そば|隣)|に近|が近))', 'びょうき', '入院', '退院', '通院', '手術', '診断(?:され|を受け|書)', '治療', '服薬', '薬を飲', 'うつ(?:で|っぽ|にな|にか)', '鬱', '癌', '抗がん', 'がん(?:と診断|にな|治療|検診|患者)', '発達', '妊娠', '出産', '流産', '骨折', 'けがを', '大けが', 'おおけが', `${KEGA}(?:[はもの]|で(?![きてるな])|し(?:て|た(?!い|く)|ま)|が|、|。|$)`, '怪我', '体調', '具合が悪', '眠れ(?:な|ず|ま)', '寝(?:ら)?れ(?:な|ず|ま)', '食べられ(?:な|ず|ま)', '食欲', '気力', '涙', '泣い', '孤独', '生き(?:る|て)[^。]{0,8}(?:つら|辛|苦し)', '(?<!安)心が(?:折|つら|辛|苦し|疲)', '精神', '依存', '中毒', 'アルコール', '薬物', '(?:父|母|親|夫|妻|主人|祖父|祖母|本人|自分|私)[がは]倒れ',
  '子育て', '育児', '登園', '児童', '転校', '学校に(?:行け|行か|通え)', '親権', '養育費', '一人親', 'ひとり親', 'シングル(?:マザー|ファザー)', '母子家庭', '父子家庭',
  '離婚', ...RIKON, '別居', '(?:夫|妻|主人|旦那|嫁|家内|親|父|母|家族|彼|彼女|兄|姉|弟|妹|両親)に(?:は|も)?(?:内緒|ないしょ|秘密|ひみつ|黙って|だまって)', '亡くな', '亡くし', '他界', '死別', '葬儀', '葬式', '別れた(?:夫|妻|人|相手|彼|恋人|旦那)', '元(?:夫|妻|彼|カレ|カノ|旦那|恋人|交際)', '不倫', '浮気', '束縛', '監視(?!カメラ)', '見張', '後を(?:つけ|付け)', '待ち伏せ', '不審', '(?:勝手に|壊して|こじ開けて|無断で)[^。]{0,8}(?:入っ|入ら|入り|侵入)', '(?:人|男|女|誰か|だれか)[がにの][^。]{0,8}侵入', '(?:空き巣|泥棒)に入', '盗ま', '怒鳴', '叩かれ', 'たたかれ', '家出', '避難(?:し|所|生活)', '被災', '罹災', '火事', '火災(?!報知|警報)',
  '在留', 'ざいりゅう', 'ビザ', '難民', '強制送還', '不法', '入管', '失業', '無職', '仕事を(?:失|やめ|辞め|クビ|なく)', '仕事がな', '給料', '残業', '退職を?(?:迫|強|勧)', '雇い止め', '内定',
  '頼れる(?:人|親|家族|相手|友)', '頼る(?:人|相手)', '身寄り', '引きこも', 'ひきこも', 'ゴミ屋敷', '片付けられ(?:な|ず|ま)', '居場所',
)
const LATIN_PERSON = latin(
  // 英語
  '(?<!(?:make|making|create|creating) (?:my |our )?)invoice(?!s? (?:software|app|program|system|template))', 'bill(?:ed)?\\b', 'charged (?:me|us)', '(?:was|were|got) charged', 'refund', 'money back', 'dispute', 'deposit\\b', 'guarantor', 'legal', 'police', 'inherit', "(?:no|not enough|don't have|do not have|short of|short on|little|run out of|out of) (?:much |any |the |enough )?money", 'loans?\\b', 'low income', 'welfare', "(?:am|are|i'm|we're) poor\\b", 'poverty', 'gambl', 'afford', 'behind on',
  'caregiv', 'caring for', '(?:care|look) (?:for|of|after) my (?:mother|father|parents?|mom|mum|dad|husband|wife|grand|son|daughter|brother|sister)', 'dementia', 'disab', 'wheelchair', 'sick\\b', 'ill\\b', 'illness', 'disease', 'hospital', 'surgery', 'cancer', 'depress', 'anxi', 'pregnan', 'broke my (?:leg|arm|hip|back|foot|ankle|wrist)', 'broken (?:leg|arm|hip|bone)', "(?:can't|cannot) sleep", 'sleepless', 'mental', 'alcohol', 'addict', 'lonely', '(?:nobody|no one) (?:to |can |will )?help',
  'single (?:mother|mom|mum|father|dad|parent)', 'custody', 'child support', 'divorc', 'separated', 'ex-?(?:husband|wife|boyfriend|girlfriend|partner)', 'my ex\\b', '(?:afraid|scared) of (?:my|him|her|them|someone)', 'following me', 'follows me', 'watching me', 'breaks? in(?:to)?\\b', 'broke in(?:to)?\\b', 'breaking in', 'broken into', 'stolen', 'stole\\b', 'robbed', 'burgl', '(?:screams?|yells?) at',
  'visa\\b', 'refugee', 'deport', 'immigration', 'residence (?:card|status)', "because (?:i am|i'm) (?:a )?foreign", 'unemploy', 'lost my job', 'wages?\\b', 'salary', 'quit my job', 'evacuat',
  // スペイン語
  'factura', 'cobr(?:o|ar|aron|an|ado|aban)\\b', 'reembols', 'devol(?:ver|uci|vieron)', 'devuelv', 'fianza', 'aval(?:ista)?\\b', 'policia', 'heren', 'hered', '(?:no|sin|poco|falta de) (?:tengo |tenemos |hay |mucho |suficiente |me queda )?dinero', 'prestamo', '(?:soy|somos) pobre', 'pobreza', 'apuestas',
  'cuid(?:o|a|ar|ando) (?:a|de) mi', 'demencia', 'alzheimer', 'discapa', 'silla de ruedas', 'enferm', 'operacion', 'me operaron', 'cirug', 'depres', 'ansiedad', 'embaraz', 'no (?:puedo dormir|duermo)', 'adicci', 'soledad', 'nadie (?:que )?(?:me |nos )?(?:puede )?ayud',
  'madre soltera', 'padre soltero', 'custodia', 'divorci', '(?:nos separamos|separarme|(?:estoy|me he) separad)', 'ex ?(?:marido|esposo|esposa|pareja|novio|novia)', 'mi ex\\b', 'tengo (?:mucho )?miedo', 'miedo (?:a|de) (?:mi|el|ella)\\b', 'me vigila', 'me sigue(?:n)? (?:por|hasta|cuando|a)\\b', 'alguien (?:que )?entra', 'entra(?:n)? sin permiso', 'entraron a (?:robar|mi)', 'robaron', 'robo\\b', 'me grita',
  'visado', 'refugiad', 'inmigra', '(?:permiso|tarjeta) de residencia', 'por ser extranjer', 'desemple', 'perdi (?:el|mi) (?:trabajo|empleo)', 'sin trabajo', 'sueldo', 'salario', 'evacua', 'incendio',
)

// 会社を出さない言葉が、相談文にあるか
export function hasCompanyStopWord(subject: SubjectType, text: string): boolean {
  const folded = fold(text)
  const packed = folded.replace(PACKED, '')
  const words = folded.replace(SPELLED, (word) => word.replace(PACKED, ''))
  if (JA_ALWAYS.test(packed) || LATIN_ALWAYS.test(words)) return true
  return subject === 'PERSON' && (JA_PERSON.test(packed) || LATIN_PERSON.test(words))
}
