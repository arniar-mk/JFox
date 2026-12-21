import { Converter } from 'opencc-js/t2cn';
import { getLocale, type Locale } from './index';

const t2sConverter = Converter({ from: 't', to: 'cn' });

/** Converts Traditional Chinese text to Simplified Chinese offline using OpenCC. */
export function toSimplified(text: string): string {
  return text ? t2sConverter(text) : text;
}

const REAL_KANA_RE = /[\u3041-\u3096\u30a1-\u30fa\uff66-\uff6f\uff71-\uff9d]/;
const TRAIL_ACTRESS_RE = /\s+-\s+[^-\s]{1,24}$/;
const CHINESE_MARKER_RE = /[的了这们吗呢吧啊着著個從為與讓給被這們嗎]/;

/** True when a string contains actual Japanese Hiragana or Katakana letters (excludes middot `・` and `ー`). */
export function hasJapaneseKana(text: string): boolean {
  return REAL_KANA_RE.test(text);
}

/** True when a title string contains real Japanese kana outside a trailing ` - <actress>` suffix. */
export function isJapaneseTitle(text: string): boolean {
  const cleaned = text
    .replace(/^(?:[A-Za-z]{2,10}-\d{2,6}(?:-[a-z-]+)*\s*[—–\-:|]?\s*)+/i, '')
    .replace(/\b(?:AV|OL|NTR|VR|SM|JK|HD|4K|3P|4P|M|S|CD\d+)\b/gi, '')
    .trim();
  const trail = TRAIL_ACTRESS_RE.exec(cleaned);
  const body = trail && trail.index >= 10 ? cleaned.slice(0, trail.index).trim() : cleaned;
  return REAL_KANA_RE.test(body);
}

/** True when a string looks like Chinese prose mislabelled as Japanese. */
export function isLikelyChineseText(text: string): boolean {
  if (isJapaneseTitle(text)) return false;
  if (!/[\u4e00-\u9fff]/.test(text)) return false;
  const hanCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return CHINESE_MARKER_RE.test(text) || hanCount >= 6;
}

interface LocalizedEntry {
  readonly 'zh-CN': string;
  readonly en: string;
  readonly es: string;
}

const EDITION_LABELS: Readonly<Record<string, LocalizedEntry>> = {
  中字: { 'zh-CN': '中字', en: 'CN Sub', es: 'Sub CN' },
  英字: { 'zh-CN': '英字', en: 'EN Sub', es: 'Sub EN' },
  无码: { 'zh-CN': '无码', en: 'Uncensored', es: 'Sin censura' },
  无码流出: { 'zh-CN': '无码流出', en: 'Uncensored Leak', es: 'Sin censura (filtrado)' },
  原版: { 'zh-CN': '原版', en: 'Original', es: 'Original' },
};

/** Localizes a release edition label (e.g. `中字`, `无码流出`). */
export function editionLabel(edition: string, locale: Locale = getLocale()): string {
  const simplified = toSimplified(edition.trim());
  return EDITION_LABELS[simplified]?.[locale] ?? (locale === 'zh-CN' ? simplified : edition);
}

/** Localizes a stream quality label (e.g. `原画`). */
export function qualityLabel(quality: string, locale: Locale = getLocale()): string {
  if (quality === '原画') {
    if (locale === 'en') return 'Source';
    if (locale === 'es') return 'Original';
    return '原画';
  }
  return quality;
}

const SHELF_TITLES: Readonly<Record<string, LocalizedEntry>> = {
  'feed:new': { 'zh-CN': '最近更新', en: 'Recently updated', es: 'Actualizados' },
  'feed:chinese': { 'zh-CN': '中文字幕', en: 'Chinese subtitles', es: 'Subtítulos chinos' },
  'feed:release': { 'zh-CN': '最新上市', en: 'New releases', es: 'Estrenos' },
  'feed:recommended': { 'zh-CN': '站内推荐', en: 'Recommended', es: 'Recomendados' },
  'feed:uncensored': { 'zh-CN': '无码精选', en: 'Uncensored picks', es: 'Sin censura' },
  'feed:today-hot': { 'zh-CN': '今日热门', en: 'Popular today', es: 'Popular hoy' },
  'feed:hot': { 'zh-CN': '本周热门', en: 'Popular this week', es: 'Popular esta semana' },
};

/** Localizes a Home shelf heading while mapping category shelves through `genreLabel`. */
export function shelfTitle(id: string, fallback: string, locale: Locale = getLocale()): string {
  return SHELF_TITLES[id]?.[locale] ?? genreLabel(fallback, locale);
}

const GENRE_ENTRIES: ReadonlyArray<readonly [zh: string, en: string, es: string, aliases?: readonly string[]]> = [
  ['角色剧情', 'Roleplay', 'Juego de rol', ['roleplay', 'costume play']],
  ['中出', 'Creampie', 'Eyaculación interna', ['creampie', 'nakadashi', '中出し', '中出シ']],
  ['巨乳', 'Big Breasts', 'Pechos grandes', ['big breasts', 'big tits', 'big boobs', 'huge tits', 'large breasts']],
  ['颜射', 'Facial', 'Facial', ['facial', 'bukkake']],
  ['少女', 'Young Woman', 'Joven', ['young woman', 'girl', 'schoolgirl']],
  ['中文字幕', 'Chinese Subtitles', 'Subtítulos chinos', ['chinese subtitle', 'chinese subtitles', 'cn sub']],
  ['英文字幕', 'English Subtitles', 'Subtítulos en inglés', ['english subtitle', 'english subtitles', 'en sub']],
  ['制服诱惑', 'Uniform', 'Uniforme', ['uniform', 'sailor uniform']],
  ['丝袜美腿', 'Stockings & Legs', 'Medias y piernas', ['stockings & legs', 'pantyhose & legs']],
  ['丝袜', 'Stockings', 'Medias', ['stockings', 'pantyhose', 'tights']],
  ['美腿', 'Beautiful Legs', 'Piernas hermosas', ['beautiful legs', 'long legs']],
  ['人妻', 'Married Woman', 'Casada', ['married woman', 'housewife', 'wife', 'married woman/housewife', '人妻・主婦', '已婚女性/家庭主妇', '已婚妇女']],
  ['黑丝', 'Black Stockings', 'Medias negras', ['black stockings', 'black pantyhose']],
  ['凌辱', 'Humiliation', 'Humillación', ['humiliation', 'abuse']],
  ['熟女', 'Mature', 'Madura', ['mature', 'mature woman', 'milf']],
  ['多P群交', 'Orgy', 'Orgía', ['orgy', 'group sex', '多人运动']],
  ['高清', 'HD', 'Alta definición', ['hd', 'high definition', 'high vision', '高视力', 'hi-def']],
  ['单体作品', 'Solowork', 'En solitario', ['solowork', 'solo work', 'single work', 'individual', '単体作品']],
  ['独家', 'Exclusive', 'Exclusivo', ['exclusive', 'exclusive distribution', '独家的']],
  ['NTR', 'NTR', 'NTR', ['ntr', 'cuckold', 'netorare', '乌龟, 乌龟, ntr']],
  ['多P', 'Threesome / Group', 'Trío / Grupo', ['group', 'threesome / foursome', '3p / 4p', '3p/4p']],
  ['凌辱快感', 'Rough', 'Intenso', ['rough']],
  ['进犯', 'Forced', 'Forzado', ['forced']],
  ['集团进犯', 'Gang', 'En grupo', ['gang']],
  ['学校', 'School', 'Escuela', ['school', 'campus']],
  ['出轨', 'Affair', 'Infidelidad', ['affair', 'cheating', 'unfaithful']],
  ['主奴调教', 'BDSM', 'BDSM', ['bdsm', 'slave']],
  ['调教', 'Training', 'Dominación', ['training', 'domination']],
  ['录像', 'Featured', 'Destacado', ['featured', 'video', 'featured actress']],
  ['OL', 'Office Lady', 'Oficinista', ['ol', 'office lady']],
  ['老师', 'Teacher', 'Profesora', ['teacher']],
  ['女教师', 'Female Teacher', 'Profesora', ['female teacher']],
  ['口交', 'Blowjob', 'Sexo oral', ['blowjob', 'oral']],
  ['3P', '3P', 'Trío', ['3p', 'threesome']],
  ['4P', '4P', 'Cuarteto', ['4p', 'foursome']],
  ['长身', 'Tall', 'Alta', ['tall']],
  ['乳交', 'Paizuri', 'Rusa', ['paizuri', 'titty fuck']],
  ['潮吹', 'Squirting', 'Squirting', ['squirting', 'squirt']],
  ['口爆', 'Cum in Mouth', 'Eyaculación bucal', ['cum in mouth', 'mouthful']],
  ['4K', '4K', '4K', ['4k', 'uhd']],
  ['接吻', 'Kissing', 'Besos', ['kissing', 'kiss', 'deep kiss']],
  ['短发', 'Short Hair', 'Pelo corto', ['short hair']],
  ['脚交', 'Footjob', 'Con los pies', ['footjob']],
  ['大胸部', 'Big Breasts', 'Pechos grandes', ['busty']],
  ['水着', 'Swimsuit', 'Traje de baño', ['swimsuit', 'bikini']],
  ['泳装', 'Swimsuit', 'Traje de baño'],
  ['极限高潮', 'Orgasm', 'Orgasmo', ['orgasm', 'climax']],
  ['高潮', 'Orgasm', 'Orgasmo'],
  ['姐姐', 'Older Sister', 'Hermana mayor', ['older sister', 'big sister']],
  ['空姐', 'Flight Attendant', 'Azafata', ['flight attendant', 'stewardess']],
  ['苗条', 'Slender', 'Delgada', ['slender', 'slim']],
  ['手淫', 'Masturbation', 'Masturbación', ['masturbation', 'handjob']],
  ['M女', 'Submissive', 'Sumisa', ['submissive', 'masochist']],
  ['男友视角', 'POV', 'POV', ['pov', 'subjectivity']],
  ['主观视角', 'POV', 'POV'],
  ['渔网', 'Fishnets', 'Medias de red', ['fishnets', 'fishnet']],
  ['兔女郎', 'Bunny Girl', 'Conejita', ['bunny girl']],
  ['直接开啪', 'Instant Sex', 'Directo al grano', ['instant sex']],
  ['眼镜娘', 'Glasses', 'Con gafas', ['glasses']],
  ['眼镜', 'Glasses', 'Con gafas'],
  ['监狱', 'Prison', 'Prisión', ['prison']],
  ['女优', 'Actress', 'Actriz', ['actress']],
  ['剧情', 'Drama', 'Drama', ['drama']],
  ['痴女', 'Slut', 'Seductora', ['slut', 'femme fatale']],
  ['美少女', 'Pretty Girl', 'Chica guapa', ['pretty girl', 'cute', 'beautiful girl', '美丽的女孩']],
  ['美乳', 'Nice Breasts', 'Busto bonito', ['nice breasts', 'pretty breasts', '美丽的乳房']],
  ['白虎', 'Shaved', 'Depilada', ['shaved', 'smooth']],
  ['后入', 'Doggy Style', 'Por detrás', ['doggy style']],
  ['骑乘', 'Cowgirl', 'Vaquera', ['cowgirl']],
  ['按摩', 'Massage', 'Masaje', ['massage', 'erotic massage']],
  ['温泉', 'Hot Spring', 'Aguas termales', ['hot spring', 'onsen']],
  ['护士', 'Nurse', 'Enfermera', ['nurse']],
  ['女仆', 'Maid', 'Sirvienta', ['maid']],
  ['紧缚', 'Bondage', 'Ataduras', ['bondage']],
  ['拘束', 'Restraint', 'Inmovilización', ['restraint']],
  ['无码', 'Uncensored', 'Sin censura', ['uncensored']],
  ['无码流出', 'Uncensored Leak', 'Filtrado sin censura', ['uncensored leak', 'uncensored-leak']],
  ['无码解放', 'Uncensored', 'Sin censura'],
  ['无码精选', 'Uncensored Picks', 'Sin censura'],
  ['纪录片', 'Documentary', 'Documental', ['documentary']],
  ['合集', 'Compilation', 'Compilación', ['compilation', 'omnibus', 'best']],
  ['精选', 'Best Of', 'Lo mejor'],
  ['出道作品', 'Debut', 'Debut', ['debut', 'debut production']],
  ['单体', 'Solowork', 'En solitario'],
  ['素颜', 'Natural Makeup', 'Sin maquillaje'],
  ['素人', 'Amateur', 'Amateur', ['amateur', '业余']],
  ['自拍', 'Selfie', 'Casero', ['selfie']],
  ['偷拍', 'Voyeur', 'Voyeur', ['voyeur', '盗摄偷拍', '盗摄']],
  ['户外', 'Outdoor', 'Al aire libre', ['outdoor', 'outdoors']],
  ['露出', 'Exhibitionism', 'Exhibicionismo', ['exhibitionism']],
  ['运动装', 'Sportswear', 'Ropa deportiva', ['sportswear']],
  ['女学生', 'Student', 'Estudiante', ['student']],
  ['校服', 'School Uniform', 'Uniforme escolar', ['school uniform']],
  ['秘书', 'Secretary', 'Secretaria', ['secretary']],
  ['医生', 'Doctor', 'Doctora', ['doctor']],
  ['模特', 'Model', 'Modelo', ['model']],
  ['主播', 'Streamer', 'Streamer', ['streamer']],
  ['偶像', 'Idol', 'Idol', ['idol']],
  ['巨臀', 'Big Ass', 'Glúteos grandes', ['big ass', '大屁股']],
  ['美臀', 'Nice Ass', 'Glúteos bonitos', ['nice ass']],
  ['贫乳', 'Small Breasts', 'Pechos pequeños', ['small breasts', 'petite']],
  ['丰满', 'Chubby', 'Curvy', ['chubby', 'curvy']],
  ['娇小', 'Petite', 'Menuda', ['petite']],
  ['色白', 'Fair Skin', 'Piel clara', ['fair skin']],
  ['小麦色', 'Tanned', 'Bronceada', ['tanned']],
  ['纹身', 'Tattoo', 'Tatuajes', ['tattoo']],
  ['双马尾', 'Twin Tails', 'Coletas', ['twin tails']],
  ['长发', 'Long Hair', 'Pelo largo', ['long hair']],
  ['黑发', 'Black Hair', 'Pelo negro', ['black hair']],
  ['金发', 'Blonde', 'Rubia', ['blonde']],
  ['御姐', 'Mature Style', 'Elegante'],
  ['纯爱', 'Romance', 'Romance', ['romance']],
  ['恋爱', 'Romance', 'Romance'],
  ['约会', 'Date', 'Cita', ['date']],
  ['旅行', 'Travel', 'Viaje', ['travel']],
  ['酒店', 'Hotel', 'Hotel', ['hotel']],
  ['办公室', 'Office', 'Oficina', ['office']],
  ['教室', 'Classroom', 'Aula', ['classroom']],
  ['浴室', 'Bathroom', 'Baño', ['bathroom']],
  ['厨房', 'Kitchen', 'Cocina', ['kitchen']],
  ['车震', 'Car', 'Coche', ['car']],
  ['电车', 'Train', 'Tren', ['train']],
  ['泳池', 'Pool', 'Piscina', ['pool']],
  ['沙滩', 'Beach', 'Playa', ['beach']],
  ['内衣', 'Lingerie', 'Lencería', ['lingerie']],
  ['连衣裙', 'Dress', 'Vestido', ['dress']],
  ['和服', 'Kimono', 'Kimono', ['kimono']],
  ['浴衣', 'Yukata', 'Yukata', ['yukata']],
  ['旗袍', 'Cheongsam', 'Qipao', ['cheongsam']],
  ['皮衣', 'Leather', 'Cuero', ['leather']],
  ['手套', 'Gloves', 'Guantes', ['gloves']],
  ['高跟鞋', 'High Heels', 'Tacones', ['high heels']],
  ['短裙', 'Miniskirt', 'Minifalda', ['miniskirt']],
  ['角色扮演', 'Cosplay', 'Cosplay', ['cosplay']],
  ['女同', 'Lesbian', 'Lésbico', ['lesbian', 'girls love']],
  ['百合', 'Girls Love', 'Lésbico'],
  ['跨种族', 'Interracial', 'Interracial', ['interracial']],
  ['外国人', 'Foreigner', 'Extranjero', ['foreigner']],
  ['VR', 'VR', 'VR', ['vr']],
  ['数字马赛克', 'Digital Mosaic', 'Mosaico digital', ['digital mosaic']],
  ['薄码', 'Reduced Mosaic', 'Mosaico ligero', ['reduced mosaic']],
  ['无修正', 'Uncensored', 'Sin censura'],
  ['企划', 'Series Project', 'Especial'],
  ['特别篇', 'Special', 'Especial', ['special']],
  ['幕后花絮', 'Behind the Scenes', 'Detrás de cámaras', ['behind the scenes']],
  ['采访', 'Interview', 'Entrevista', ['interview']],
  ['剧情向', 'Drama', 'Drama'],
  ['日常', 'Slice of Life', 'Cotidiano', ['slice of life']],
  ['催眠', 'Hypnosis', 'Hipnosis', ['hypnosis']],
  ['醉酒', 'Drunk', 'Ebria', ['drunk']],
  ['睡眠', 'Sleep', 'Dormida', ['sleep']],
  ['玩具', 'Toys', 'Juguetes', ['toys', 'sex toys']],
  ['振动棒', 'Vibrator', 'Vibrador', ['vibrator']],
  ['深喉', 'Deepthroat', 'Garganta profunda', ['deepthroat']],
  ['69', '69', '69', ['69']],
  ['双飞', 'Threesome', 'Trío'],
  ['多人', 'Group', 'Grupo'],
  ['母乳', 'Lactation', 'Lactancia', ['lactation']],
  ['孕妇', 'Pregnant', 'Embarazada', ['pregnant']],
  ['巨根', 'Big Dick', 'Grande'],
  ['潮吹女王', 'Squirting Queen', 'Reina del squirting'],
  ['放尿', 'Watersports', 'Lluvia dorada'],
  ['足交', 'Footjob', 'Con los pies'],
  ['舔足', 'Foot Worship', 'Pies'],
  ['SM', 'SM / BDSM', 'SM / BDSM', ['sm']],
  ['束缚', 'Bondage', 'Ataduras'],
  ['眼罩', 'Blindfold', 'Venda en los ojos', ['blindfold']],
  ['项圈', 'Collar', 'Collar', ['collar']],
  ['道具', 'Toys', 'Juguetes'],
  ['摄影', 'Photoshoot', 'Sesión de fotos'],
  ['写真', 'Gravure', 'Gravure', ['gravure']],
  ['健身', 'Fitness', 'Fitness', ['fitness']],
  ['瑜伽', 'Yoga', 'Yoga', ['yoga']],
  ['舞蹈', 'Dance', 'Baile', ['dance']],
  ['新婚', 'Newlywed', 'Recién casada'],
  ['邻家', 'Girl Next Door', 'Vecina'],
  ['上司', 'Boss', 'Jefe', ['boss']],
  ['部下', 'Subordinate', 'Subordinada'],
  ['同学', 'Classmate', 'Compañera de clase'],
  ['家庭教师', 'Tutor', 'Profesora particular', ['tutor']],
  ['家政', 'Housekeeper', 'Empleada del hogar'],
  ['嫂子', 'Sister-in-law', 'Cuñada'],
  ['母亲', 'Mother', 'Madre'],
  ['阿姨', 'Aunt', 'Tía'],
  ['继母', 'Stepmother', 'Madrastra'],
  ['继女', 'Stepdaughter', 'Hijastra'],
  ['姐妹', 'Sisters', 'Hermanas'],
  ['初恋', 'First Love', 'Primer amor'],
  ['复仇', 'Revenge', 'Venganza'],
  ['悬疑', 'Suspense', 'Suspenso'],
  ['喜剧', 'Comedy', 'Comedia'],
  ['恐怖', 'Horror', 'Terror'],
  ['科幻', 'Sci-Fi', 'Ciencia ficción'],
  ['奇幻', 'Fantasy', 'Fantasía'],
  ['女同欢愉', 'Lesbian', 'Lésbico'],
  ['4小时或以上', '4+ Hours', '4+ horas', ['4 hours or more']],
  ['多人运动', 'Orgy', 'Orgía'],
];

const GENRE_INDEX = new Map<string, LocalizedEntry>();
const putGenreKey = (key: string, entry: LocalizedEntry) => {
  if (!GENRE_INDEX.has(key)) GENRE_INDEX.set(key, entry);
};
for (const [zh, en, es, aliases] of GENRE_ENTRIES) {
  const entry: LocalizedEntry = { 'zh-CN': zh, en, es };
  GENRE_INDEX.set(toSimplified(zh).normalize('NFKC').toLowerCase(), entry);
  putGenreKey(en.normalize('NFKC').toLowerCase(), entry);
  putGenreKey(es.normalize('NFKC').toLowerCase(), entry);
  for (const alias of aliases ?? []) {
    putGenreKey(toSimplified(alias).normalize('NFKC').toLowerCase(), entry);
  }
}

/** Localizes a genre/category label across `zh-CN`, `en`, and `es`. */
export function genreLabel(raw: string, locale: Locale = getLocale()): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  const normalized = trimmed.normalize('NFKC');
  const simplified = toSimplified(normalized);
  const hit = GENRE_INDEX.get(simplified.toLowerCase()) ?? GENRE_INDEX.get(normalized.toLowerCase());
  if (hit) return hit[locale];
  return locale === 'zh-CN' ? toSimplified(trimmed) : raw;
}

/** Converts Traditional Chinese metadata text to Simplified in `zh-CN` mode without touching Japanese kana. */
export function localizeContentText(text: string, locale: Locale = getLocale()): string {
  if (!text) return text;
  if (locale === 'zh-CN' && !hasJapaneseKana(text)) return toSimplified(text);
  return text;
}

/** Localizes a followable target label according to its kind. */
export function followLabel(
  kind: 'person' | 'series' | 'director' | 'studio' | 'genre',
  name: string,
  locale: Locale = getLocale(),
): string {
  return kind === 'genre' ? genreLabel(name, locale) : localizeContentText(name, locale);
}
