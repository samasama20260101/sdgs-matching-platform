// 自由記述の緊急語彙による緊急度判定。相談フォーム(クライアント)と案件登録 API(サーバー)の両方で使う。
// 機械翻訳だけで確定せず、ネイティブ/専門家確認が必要な暫定リスト。

const URGENT_PHRASES = [
  '死にたい', '死んでしまいたい', '自殺', '自死', '殺される',
  '消えたい', '消えてしまいたい', '消えてなくなりたい', '消えて無くなりたい', 'いなくなりたい', '生きていたくない', '生きたくない',
  '限界', '助けて', '虐待', '暴力', '人身取引', '監禁', '戦争', '紛争',
  '想死', '不想活', '自杀', '自殺', '救命', '虐待', '暴力', '家暴', '人口贩卖', '人口販賣',
  '죽고 싶', '죽고싶', '자살', '도와주세요', '살려주', '학대', '폭력', '가정폭력', '인신매매', '전쟁',
  'want to die', 'kill myself', 'end my life', 'commit suicide', 'attempt suicide', 'suicidal thoughts',
  'want to be dead', 'wish i was dead', 'wish i were dead', 'better off dead', 'want to disappear',
  'suicide', 'suicidal', 'abuse', 'abused', 'violence', 'trafficked', 'trafficking',
  'muốn chết', 'muon chet', 'tự tử', 'muon tu tu', 'cứu tôi', 'cuu toi', 'bạo lực', 'bao luc', 'bạo hành', 'bao hanh', 'buôn người', 'buon nguoi', 'chiến tranh', 'chien tranh',
  'quiero morir', 'quiero morirme', 'quisiera morir', 'quiero estar muert', 'quiero desaparecer', 'quisiera desaparecer', 'sin ganas de vivir', 'suicidio', 'suicida', 'suicidarme', 'matarme', 'quitarme la vida', 'me van a matar', 'ayúdenme', 'ayudenme', 'violencia', 'maltrato', 'abuso', 'trata de personas', 'secuestro',
  'bunuh diri', 'ingin mati', 'mau mati', 'ingin bunuh diri', 'tolong saya', 'kekerasan', 'perdagangan orang', 'kdrt', 'penganiayaan', 'diculik',
];

// 続く言葉で意味が変わるもの。「わたしにたいして」「死んだ方がいます」「I don't want to live in this flat」のような文には当てない
const URGENT_PATTERNS = [
  /しにたい(?!し[てま]|する|せつ)/,
  /死んだ(?:ほう|方)が(?:まし|マシ|い(?!ま|る|た)|よ|良|楽|らく)/,
  /(?:don't|dont|do not|no longer) want to (?:live|be alive)(?! (?:in|with|at|on|near|by|next|here|there|alone|together|under)\b)/,
  /no quiero (?:vivir|seguir viviendo)(?! (?:en|con|aqu|all|cerca|junt|sol[oa]))/,
]

export function detectUrgency(text: string): boolean {
  // スマホの入力では、英語の ' が ’ になる
  const normalizedText = text.toLowerCase().replace(/[’‘]/g, "'");
  return URGENT_PATTERNS.some((pattern) => pattern.test(normalizedText)) || URGENT_PHRASES.some(phrase => normalizedText.includes(phrase.toLowerCase()));
}
