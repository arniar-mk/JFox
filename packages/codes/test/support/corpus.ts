import { STOP_LABELS, formatCode, makeVariant, variantKey, type Cut, type Variant } from '../../src/index';
import { toFullWidth, type Random } from './random';

/*
 * Generated file names with a known answer. Labels are made up from a few
 * invented stems; sites, groups and titles are invented. The generator
 * writes a code in one of the ways people write them, hangs variant markers
 * and technical noise on it in random order, and wraps it in what download
 * tools and sites put around a name.
 */

export interface Sample {
  readonly text: string;
  /** The canonical key the text must be read as. */
  readonly key: string;
  readonly variant: Variant;
  /** A content ID written beside the code, when the sample has one. */
  readonly contentId: string | null;
  /** How the code was written: for reporting accuracy by form. */
  readonly form: string;
}

const STEMS = ['JF', 'KT', 'QX', 'ZQ', 'XJ', 'JFX', 'KTR', 'ABC'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function randomLabel(r: Random): string {
  for (;;) {
    const stem = r.pick(STEMS);
    const label = stem + r.string(LETTERS, r.int(0, Math.min(3, 6 - stem.length)));
    if (!STOP_LABELS.has(label)) return label;
  }
}

export function randomNumber(r: Random): number {
  const roll = r.next();
  if (roll < 0.9) return r.int(1, 999);
  return roll < 0.98 ? r.int(1000, 9999) : r.int(10000, 99999);
}

const pad = (number: number, digits: number): string => String(number).padStart(digits, '0');

const FORMS: ReadonlyArray<readonly [name: string, weight: number, write: (label: string, number: number) => string]> =
  [
    ['JFX-204', 35, (l, n) => `${l}-${pad(n, 3)}`],
    ['jfx-204', 15, (l, n) => `${l.toLowerCase()}-${pad(n, 3)}`],
    ['JFX204', 9, (l, n) => `${l}${pad(n, 3)}`],
    ['jfx204', 10, (l, n) => `${l.toLowerCase()}${pad(n, 3)}`],
    ['JFX_204', 5, (l, n) => `${l}_${pad(n, 3)}`],
    ['jfx_204', 5, (l, n) => `${l.toLowerCase()}_${pad(n, 3)}`],
    ['JFX-00204', 5, (l, n) => `${l}-${pad(n, 5)}`],
    ['jfx00204', 5, (l, n) => `${l.toLowerCase()}${pad(n, 5)}`],
    ['ＪＦＸ－２０４', 4, (l, n) => toFullWidth(`${l}-${pad(n, 3)}`)],
    ['ｊｆｘ２０４', 2, (l, n) => toFullWidth(`${l.toLowerCase()}${pad(n, 3)}`)],
    ['JFXー204', 2, (l, n) => `${l}ー${pad(n, 3)}`],
    ['JFX - 204', 2, (l, n) => `${l} - ${pad(n, 3)}`],
    ['Jfx-204', 1, (l, n) => `${l[0]}${l.slice(1).toLowerCase()}-${pad(n, 3)}`],
  ];
const FORM_WEIGHT = FORMS.reduce((sum, form) => sum + form[1], 0);

function pickForm(r: Random): (typeof FORMS)[number] {
  let roll = r.next() * FORM_WEIGHT;
  for (const form of FORMS) {
    roll -= form[1];
    if (roll < 0) return form;
  }
  return FORMS[0]!;
}

const TITLES = [
  '雨夜的车站',
  '夏天的声音',
  '风之街',
  '最后一班电车',
  '海边的信',
  'The Night Station',
  'yoru no eki',
  'A Quiet Street',
];
const PREFIXES = [
  '[字幕组] ',
  '[group] ',
  'films.test@',
  'www.films.test ',
  'site99.com@',
  'films.example-',
  '【字幕组】',
  'uploader@',
  '[1080p]',
];
const NOISE = [
  ...['1080p', '720p', '480P', 'FHD', 'HD', 'x264', 'x265', 'H265', 'HEVC', 'AAC', '10bit', '60fps', '29.97fps'],
  ...['1.5GB', '4.7GB', '700MB', 'WEB-DL', 'WEBRip', '1920x1080', '高清', '2026-12-13'],
];
const EXTENSIONS = ['.mp4', '.mkv', '.avi', '.wmv', '.srt', '.MP4', '.mp4.part'];
const FOLDERS = ['/films/', 'C:\\films\\', '/Volumes/disk/电影/', '~/Downloads/', '\\\\nas\\share\\'];
const JOINTS = [' ', ' ', '_', '.', '-'];

const MARKERS = {
  subtitled: ['中文字幕', '中字', 'chs', 'sub', 'CHT', '字幕版'],
  uncut: ['uncensored', 'uncut', '无码', '無修正'],
  leaked: ['leak', 'leaked', '流出'],
  uhd: ['4K', '4k', '2160p', 'UHD'],
  vr: ['VR', 'vr180'],
  reissue: ['remastered', 're-release', '再販', 'reissue'],
} as const;
const PART_WORDS = ['cd', 'CD', 'part', 'disc', 'pt'];
const PART_LETTERS: Readonly<Record<number, string>> = { 1: 'A', 2: 'B', 4: 'D' };

function randomVariant(r: Random): Variant {
  const roll = r.next();
  const cut: Cut = roll < 0.08 ? 'uncut' : roll < 0.13 ? 'leaked' : 'standard';
  return makeVariant({
    subtitled: r.chance(0.25),
    cut,
    uhd: r.chance(0.12),
    vr: r.chance(0.04),
    part: r.chance(0.15) ? r.int(1, 4) : null,
    reissue: r.chance(0.04),
  });
}

/** One file name (or page title) about one work, and what it must be read as. */
export function makeSample(r: Random): Sample {
  const label = randomLabel(r);
  const number = randomNumber(r);
  const [form, , write] = pickForm(r);
  const wanted = randomVariant(r);
  // A label that ends in VR says VR by itself.
  const variant = label.endsWith('VR') && label.length >= 4 ? makeVariant({ ...wanted, vr: true }) : wanted;

  // What is written directly after the number, without a space.
  let attached = '';
  const open = { subtitled: variant.subtitled, uncut: variant.cut === 'uncut', part: variant.part };
  if (open.subtitled && open.uncut && r.chance(0.4)) {
    attached += r.pick(['-UC', 'UC', '-uc']);
    open.subtitled = open.uncut = false;
  } else if (open.uncut && r.chance(0.3)) {
    attached += r.pick(['-U', 'U']);
    open.uncut = false;
  }
  if (open.subtitled && r.chance(0.5)) {
    attached += r.pick(attached === '' ? ['-C', 'C', '-ch', '_C', 'ch'] : ['-C', '-ch', '_C']);
    open.subtitled = false;
  }
  if (open.part !== null) {
    const letter = PART_LETTERS[open.part];
    if (letter !== undefined && r.chance(0.35)) {
      attached += r.pick(attached === '' ? [`-${letter}`, letter, `_${letter}`] : [`-${letter}`, `_${letter}`]);
      open.part = null;
    } else if (r.chance(0.15)) {
      attached += `${r.pick(['-', '_'])}${open.part}`;
      open.part = null;
    }
  }

  // Everything else as words of their own, in any order.
  const words: string[] = [];
  if (open.subtitled) words.push(r.pick(MARKERS.subtitled));
  if (open.uncut) words.push(r.pick(MARKERS.uncut));
  if (variant.cut === 'leaked') words.push(r.pick(MARKERS.leaked));
  if (variant.uhd) words.push(r.pick(MARKERS.uhd));
  if (wanted.vr) words.push(r.pick(MARKERS.vr));
  if (variant.reissue) words.push(r.pick(MARKERS.reissue));
  if (open.part !== null) words.push(`${r.pick(PART_WORDS)}${r.pick(['', '', '-', ' '])}${open.part}`);
  for (let i = r.int(0, 2); i > 0; i--) words.push(r.pick(NOISE));

  let contentId: string | null = null;
  let name = write(label, number) + attached;
  if (number < 100000 && r.chance(0.05)) {
    contentId = `${r.int(1, 999)}${label.toLowerCase()}${pad(number, 5)}`;
    name += ` (${contentId})`;
  }
  if (r.chance(0.4)) {
    const title = r.pick(TITLES);
    name = r.chance(0.3) ? `${title} ${name}` : `${name} ${title}`;
  }
  for (const word of r.shuffle(words)) {
    const wrap = r.next();
    if (wrap < 0.2) name += ` [${word}]`;
    else if (wrap < 0.3) name += `(${word})`;
    // ".sub" at the end of a name is a file extension, so that word is never joined by a dot.
    else name += (word === 'sub' ? r.pick([' ', '-', '_']) : r.pick(JOINTS)) + word;
  }
  if (r.chance(0.05)) name += ` (${r.int(1, 9)})`;
  if (r.chance(0.3)) name = r.pick(PREFIXES) + name;
  if (r.chance(0.7)) name += r.pick(EXTENSIONS);
  if (r.chance(0.2)) name = r.pick(FOLDERS) + name;

  return { text: name, key: formatCode({ label, number }), variant, contentId, form };
}

const digits = (r: Random, length: number): string => r.string('0123456789', length);

const PLAIN_NEGATIVES: ReadonlyArray<(r: Random) => string> = [
  (r) => `IMG_${digits(r, 4)}.jpg`,
  (r) => `DSC_${digits(r, 4)}.JPG`,
  (r) => `DSCN${digits(r, 4)}.JPG`,
  (r) => `VID_${digits(r, 8)}_${digits(r, 6)}.mp4`,
  (r) => `PXL_${digits(r, 8)}_${digits(r, 9)}.jpg`,
  (r) => `MVI_${digits(r, 4)}.MOV`,
  (r) => `Screenshot 2026-${pad(r.int(1, 12), 2)}-${pad(r.int(1, 28), 2)} at 10.${digits(r, 2)}.${digits(r, 2)}.png`,
  (r) => `截屏2026-${pad(r.int(1, 12), 2)}-${pad(r.int(1, 28), 2)} ${digits(r, 2)}.${digits(r, 2)}.png`,
  (r) =>
    `${r.pick(['holiday', 'birthday', 'wedding', 'graduation', '家庭录像', '旅行', 'family trip'])} ${r.int(1990, 2030)}.mp4`,
  (r) => `movie.${r.pick(['1080p', '720p', '2160p'])}.${r.pick(['x264', 'x265', 'HEVC'])}.mkv`,
  (r) => `sample-${r.pick(['720p', '1080p'])}.mp4`,
  (r) => `video (${r.int(1, 9)}).mp4`,
  (r) => `S${digits(r, 2)}E${digits(r, 2)}.1080p.mkv`,
  (r) => `第${r.int(1, 99)}集.mp4`,
  (r) => `episode ${r.int(1, 999)}.mkv`,
  (r) => `track${digits(r, 2)}.mp3`,
  (r) => `chapter_${digits(r, 3)}.txt`,
  (r) => `file_${digits(r, 3)}.txt`,
  (r) => `backup_2026${digits(r, 4)}.zip`,
  (r) => `report-final-v${r.int(1, 9)}.pdf`,
  (r) => `2026-${pad(r.int(1, 12), 2)}-${pad(r.int(1, 28), 2)}.mp4`,
  (r) => `${r.pick(['1920x1080', '1280x720'])} test.mp4`,
  (r) =>
    r.pick(['notes.txt', '新建文件夹', 'README', 'cover.jpg', 'thumbs.db', '雨夜的车站.mp4', 'The Night Station.mkv']),
  (r) => `${r.pick(['Top', 'Vol.', 'Part ', 'No.', 'Chapter '])}${r.int(1, 999)}`,
  (r) => `${digits(r, 8)}-${digits(r, 4)}-${digits(r, 4)}.tmp`,
];

const WORD_NEGATIVES = ['room', 'lesson', 'class', 'day', 'take', 'lecture', 'meeting', 'week', 'unit', 'tape'];

/** A name that holds no code and does not look like it does. */
export function makePlainNegative(r: Random): string {
  return r.pick(PLAIN_NEGATIVES)(r);
}

/**
 * A name that holds no code but is shaped like one: an everyday word and a
 * number. No rule can tell `room 204` from a label and its number.
 */
export function makeWordNegative(r: Random): string {
  const number = r.chance(0.5) ? pad(r.int(1, 999), 3) : String(r.int(10, 999));
  return `${r.pick(WORD_NEGATIVES)}${r.pick([' ', ' ', '_', '-', ''])}${number}${r.pick(['', '.mp4', '.mkv'])}`;
}

/** `key|variant` of a sample, for comparing with a reading. */
export function answerOf(sample: Sample): string {
  return `${sample.key}|${variantKey(sample.variant)}`;
}
