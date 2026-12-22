import { foldName } from './fold';

/** The languages the table has a label in. */
export type GenreLanguage = 'zh-CN' | 'en' | 'es';

/*
 * What sources call the same genre. A row is a genre as it is shown, in each
 * language, with other words sources and people use for it. Rows that share a
 * Chinese or an English word are one genre (水着 and 泳装 are both Swimsuit);
 * a Spanish label is only shown, since one word there may stand for several.
 */
const ROWS: ReadonlyArray<readonly [zh: string, en: string, es: string, others?: readonly string[]]> = [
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
  [
    '人妻',
    'Married Woman',
    'Casada',
    ['married woman', 'housewife', 'wife', 'married woman/housewife', '人妻・主婦', '已婚女性/家庭主妇', '已婚妇女'],
  ],
  ['黑丝', 'Black Stockings', 'Medias negras', ['black stockings', 'black pantyhose']],
  ['凌辱', 'Humiliation', 'Humillación', ['humiliation', 'abuse']],
  ['熟女', 'Mature', 'Madura', ['mature', 'mature woman', 'milf']],
  ['多P群交', 'Orgy', 'Orgía', ['orgy', 'group sex', '多人运动']],
  ['高清', 'HD', 'Alta definición', ['hd', 'high definition', 'high vision', '高视力', '高画质', 'hi-def']],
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
  ['录像', 'Featured', 'Destacado', ['featured', 'video', 'featured actress', '录影']],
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
  ['贫乳', 'Small Breasts', 'Pechos pequeños', ['small breasts']],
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

interface Row {
  readonly labels: Readonly<Record<GenreLanguage, string>>;
  readonly words: readonly string[];
}

const table: readonly Row[] = ROWS.map(([zh, en, es, others]) => ({
  labels: { 'zh-CN': zh, en, es },
  words: [...new Set([zh, en, ...(others ?? [])])],
}));

const fold = (label: string) => foldName('genre', label);

/** Which row a label is shown as: the one whose own Chinese name it is, else the first with that word. */
const rowOf = new Map<string, Row>();
for (const row of table) rowOf.set(fold(row.labels['zh-CN']), row);
for (const row of table) {
  for (const word of [...row.words, row.labels.es]) {
    const key = fold(word);
    if (!rowOf.has(key)) rowOf.set(key, row);
  }
}

/** Rows that share a word are one genre: for each row, the first row of its genre. */
const genreOf = new Map<Row, Row>();
{
  const first = table.map((_row, index) => index);
  const root = (index: number): number => (first[index] === index ? index : root(first[index]!));
  const seen = new Map<string, number>();
  table.forEach((row, index) => {
    for (const word of row.words) {
      const known = seen.get(fold(word));
      if (known === undefined) seen.set(fold(word), index);
      else {
        const [a, b] = [root(known), root(index)];
        first[Math.max(a, b)] = Math.min(a, b);
      }
    }
  });
  table.forEach((row, index) => genreOf.set(row, table[root(index)]!));
}

/** One key for every word the table has for a genre; `null` for a label it does not know. */
export function genreConcept(label: string): string | null {
  const row = rowOf.get(fold(label));
  return row ? fold(genreOf.get(row)!.labels.en) : null;
}

/** A genre in one language; `null` for a label the table does not know. */
export function genreLabel(label: string, language: GenreLanguage): string | null {
  return rowOf.get(fold(label))?.labels[language] ?? null;
}

/** Every word for the genre a label names, as people may type it; the label alone when the table does not know it. */
export function genreWords(label: string): readonly string[] {
  const row = rowOf.get(fold(label));
  if (!row) return [label];
  const genre = genreOf.get(row);
  const words = table
    .filter((other) => genreOf.get(other) === genre)
    .flatMap((other) => [...other.words, other.labels.es]);
  return [...new Set([label, ...words])];
}

/** The genres of the table, one label each (its Chinese one), for checks. */
export const genreRows: readonly Readonly<Record<GenreLanguage, string>>[] = table.map((row) => row.labels);
