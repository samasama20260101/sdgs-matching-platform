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

// 「生きたくない」と同じ形で、住まいの話をしている文を外すための言葉。**はっきり住まいの話と分かるときだけ外し、迷う文は当てる**
//   - 場所(in this flat・en esta ciudad)は外す。ただし、世界・痛み・恐れなどの言葉が続けば(in this world・en este mundo)外さない
//   - 一緒に住む人(with my parents・con mis padres)と、暮らしの設備(without heating・sin agua)は、並べた言葉だけを外す
const EN_DESPAIR = '(?:world|life|pain|hurt|fear|terror|body|skin|misery|hell|dark|darkness|shame|guilt|sadness|sorrow|grief|despair|suffering|agony|poverty|debt|loneliness|silence|war|danger)'
const EN_PEOPLE = '(?:husband|wife|spouse|partner|boyfriend|girlfriend|ex|mother|father|mom|mum|dad|parents?|family|brothers?|sisters?|sons?|daughters?|child|children|kids|in-laws|relatives|uncle|aunt|cousins?|grandparents|grandmother|grandfather|friends?|(?:room|house|flat)mates?|landlord|people|strangers|others|cats?|dogs?)'
const EN_UTILITIES = '(?:heat|heating|water|electricity|power|gas|internet|wifi|wi-fi|air conditioning|car|kitchen|bathroom|toilet|shower|fridge|furniture|elevator|lift)'
const EN_HOME = [
  `(?:in|at|on|near|by|next to|under|close to)\\b(?!(?: [a-z']+){0,3} ${EN_DESPAIR}\\b)`,
  '(?:here|there|alone|together|far from|away from)\\b',
  `with (?:him|her|them|you|someone|anyone)\\b(?! ${EN_DESPAIR})(?! [a-z]+ ${EN_DESPAIR})`, `with (?:[a-z']+ ){0,2}${EN_PEOPLE}\\b`,
  `without (?:[a-z']+ ){0,2}${EN_UTILITIES}\\b`,
].join('|')
const ES_DESPAIR = '(?:mundo|vida|dolor|miedo|terror|infierno|miseria|pobreza|oscuridad|sufrimiento|agonía|agonia|cuerpo|piel|angustia|tristeza|soledad|vergüenza|culpa|desesperación|deudas?|guerra|peligro|silencio)'
const ES_PEOPLE = '(?:él|ella|ellos|ellas|ustedes|alguien|nadie|gente|extraños|desconocidos|otros|otras|marido|esposo|esposa|mujer|pareja|novio|novia|ex|madre|padre|mamá|papá|padres|familia|familiares|hermanos?|hermanas?|hijos?|hijas?|suegros?|suegra|tíos?|tías?|primos?|abuelos?|abuela|amigos?|amigas?|compañer[oa]s?|vecinos?|gatos?|perros?)'
const ES_UTILITIES = '(?:calefacción|calefaccion|agua|luz|electricidad|gas|internet|wifi|aire acondicionado|coche|carro|cocina|baño|ducha|nevera|muebles|ascensor)'
const ES_WORD = '[a-záéíóúüñ]+'
const ES_END = '(?![a-záéíóúüñ])'
const ES_HOME = [
  `(?:en|cerca de|junto a|al lado de)${ES_END}(?!(?: ${ES_WORD}){0,3} ${ES_DESPAIR}${ES_END})`,
  `(?:aquí|aqui|allí|alli|allá|alla|ahí|ahi|lejos|junt[oa]s|sol[oa]s?)${ES_END}`,
  `con (?:${ES_WORD} ){0,2}${ES_PEOPLE}${ES_END}`, `sin (?:${ES_WORD} ){0,2}${ES_UTILITIES}${ES_END}`,
].join('|')

// 続く言葉で意味が変わるもの。「わたしにたいして」「死んだ方がいます」のような文にも当てない
const URGENT_PATTERNS = [
  /しにたい(?!し[てま]|する|せつ)/,
  /死んだ(?:ほう|方)が(?:まし|マシ|い(?!ま|る|た)|よ|良|楽|らく)/,
  new RegExp(`(?:don't|dont|do not|no longer) want to (?:live|be alive)(?!(?: anymore| any more)? (?:${EN_HOME}))`),
  new RegExp(`no quiero (?:vivir|seguir viviendo)(?!(?: más| mas)? (?:${ES_HOME}))`),
]
// 「この町からいなくなりたい」は引っ越しの話。「この世から」「学校から」「ここから」は外さない
const LEAVING_TOWN = /(?:町|街|村|市|区|県|国|島|地域|土地|田舎|都会)から(?:は|も)?、?(?:もう|早く|はやく|すぐに?|今すぐ)?いなくなりたい/g

export function detectUrgency(text: string): boolean {
  // スマホの入力では、英語の ' が ’ になる
  const normalizedText = text.toLowerCase().replace(/[’‘]/g, "'").replace(LEAVING_TOWN, '');
  return URGENT_PATTERNS.some((pattern) => pattern.test(normalizedText)) || URGENT_PHRASES.some(phrase => normalizedText.includes(phrase.toLowerCase()));
}
