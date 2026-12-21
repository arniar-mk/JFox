import type { IgnoredReason, VariantFlag } from './types';

/*
 * The vocabulary of the parser: what a file name says besides the code.
 * Everything here is matched without regard to case, after folding.
 */

/**
 * Words that stand in front of a number without being a label: units,
 * formats, standards, counters, the prefixes cameras give their files, and
 * words people name files with. A caller that knows a label of the same
 * spelling exists passes it in `ParseOptions.labels`.
 */
export const STOP_LABELS: ReadonlySet<string> = new Set(
  [
    // media and formats
    'CD DVD BD HD FHD UHD QHD SD HQ HDR SDR FPS MP MPEG AVC HEVC AAC AC DTS DD PCM FLAC XVID DIVX',
    'WEB WEBDL RIP BDRIP DVDRIP HDTV MKV AVI WMV MOV MPG TS VR',
    // standards and machines
    'ISO UTF SHA MD AES RSA RFC ECMA IEC IEEE GB HTTP HTTPS WWW COM NET ORG USB IP IPV TCP UDP',
    'CPU GPU RAM SSD HDD KB MB TB KBPS MBPS BIT BITS HZ KHZ',
    // counters
    'EP EPS EPISODE SEASON PART PT VOL VOLUME DISC DISK NO NUM NUMBER VER VERSION CHAPTER SCENE',
    'TRACK PAGE TOP ROUND LEVEL STAGE PHASE ITEM',
    // cameras and generic file names
    'IMG DSC DSCN DSCF VID MVI PXL GOPR PICT CIMG SAM SCREEN SHOT PHOTO IMAGE VIDEO MOVIE FILM',
    'CLIP FILE SAMPLE TRAILER PREVIEW TEST DEMO TEMP TMP COPY FINAL DRAFT BACKUP USER ADMIN GUEST',
    // ratings and the rest
    'PG NC TV COVID',
  ]
    .join(' ')
    .split(' '),
);

/** File extensions that end a name: video, subtitles, pictures, descriptions, archives. */
export const EXTENSIONS: readonly string[] = [
  'mp4 mkv avi wmv mov m4v ts m2ts mts mpg mpeg flv webm rmvb rm asf vob iso divx 3gp ogv',
  'srt ass ssa vtt sub idx sup smi lrc',
  'jpg jpeg png webp gif bmp avif',
  'nfo txt json xml url html htm torrent zip rar 7z',
]
  .join(' ')
  .split(' ');

/** What a download tool appends while a file is not finished: `JFX-204.mp4.part`. */
export const PARTIAL_EXTENSIONS: readonly string[] = 'part crdownload downloading tmp !qb bc!'.split(' ');

/**
 * Top-level domains that are taken for a host name wherever they follow a
 * dot and a name (`films.test`). `test`, `example`, `invalid` and `local`
 * are reserved for exactly that.
 */
export const STRONG_TLDS: ReadonlySet<string> = new Set(
  'com net org cc tv xyz info jp cn tw hk io vip icu pw ws sx test example invalid local'.split(' '),
);
/**
 * Top-level domains that are also ordinary words or abbreviations. They
 * count only with more to go on: `www.` in front, a scheme, or `@` behind.
 */
export const WEAK_TLDS: ReadonlySet<string> = new Set(
  'top live one fun club pro link site online app me to in us co la'.split(' '),
);

export interface TokenRule {
  /** A regular expression source, lower case. It is given word boundaries where it is used. */
  readonly source: string;
  /** Set for noise: the token is left out and reported with this reason. */
  readonly reason?: IgnoredReason;
  /** Set for markers: the token sets these flags. */
  readonly flags?: readonly VariantFlag[];
}

/**
 * Tokens recognised anywhere in a name, earlier rules first. A `part`
 * marker takes its number from the first capture group.
 *
 * A rule that starts with digits must not be able to run on from the number
 * of a code: `JFX-733.60fps` is a code and a frame rate, not the frame rate
 * 733.60. That is why only the usual fractional rates are listed, why a
 * size has a fraction only after one or two digits, and why there is no
 * `180vr`.
 */
export const TOKEN_RULES: readonly TokenRule[] = [
  { source: '(?:19|20)\\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:0?[1-9]|[12]\\d|3[01])', reason: 'date' },
  { source: '\\d{3,4}x\\d{3,4}', reason: 'resolution' },
  { source: '(?:4k|8k)[-_ ]?vr|vr[-_ ]?(?:4k|8k)', flags: ['uhd', 'vr'] },
  { source: '(?:4k|8k)(?:\\d{2,3}fps)?|uhd|2160p|4320p', flags: ['uhd'] },
  { source: 'vr(?:180|360)?|h?sbs|3d[hv]|fisheye', flags: ['vr'] },
  {
    source:
      '(?:1440|1080|720|576|540|480|360)[pi]|fhd|qhd|hd|sd|hq|hdr(?:10)?|sdr|(?:8|10)bit|(?:23\\.976|29\\.97|59\\.94|\\d{2,3})fps',
    reason: 'resolution',
  },
  {
    source:
      '[hx][. ]?26[45]|hevc|avc|av1|vp9|xvid|divx|aac(?:\\d\\.\\d)?|e?ac3|dts|flac|mp3|opus|web[-. ]?dl|web[-. ]?rip|bd[-. ]?rip|blu[-. ]?ray|dvd[-. ]?rip|hdtv|remux|mp4|mkv|avi|wmv',
    reason: 'codec',
  },
  { source: '(?:\\d{1,2}\\.\\d{1,2}|\\d{1,5})[ ]?(?:gb|mb|gib|mib|kbps|mbps)', reason: 'size' },
  { source: '(?:cd|disc|disk|part|pt)[-_. ]?(\\d{1,2})', flags: ['part'] },
  { source: 'subs?|subbed|hardsubs?|chs|cht', flags: ['subtitled'] },
  { source: 'uncut|uncensored|uncen', flags: ['uncut'] },
  { source: 'leak(?:ed)?', flags: ['leaked'] },
  {
    source: 're[-_ ]?release|re[-_ ]?issue|remaster(?:ed)?|(?:2nd|3rd|second|third)[-_. ]?edition',
    flags: ['reissue'],
  },
];

export interface PhraseRule {
  readonly phrase: string;
  readonly reason?: IgnoredReason;
  readonly flag?: VariantFlag;
  readonly part?: number;
  /** The phrase means something else in front of one of these characters. */
  readonly unlessBefore?: string;
}

const phrases = (words: string, rule: Omit<PhraseRule, 'phrase'>): PhraseRule[] =>
  words.split(' ').map((phrase) => ({ phrase, ...rule }));

/**
 * Markers written in Chinese or Japanese. They stand in running text with
 * no spaces around them, so they are found as substrings, longest first.
 */
export const PHRASE_RULES: readonly PhraseRule[] = [
  ...phrases('中文字幕版 中文字幕 中字版 中字 字幕版 内嵌字幕 內嵌字幕 双语字幕 雙語字幕 简中 簡中 繁中', {
    flag: 'subtitled',
  }),
  // 字幕组 is the group that made the subtitles, and stands on names of every kind.
  ...phrases('字幕', { flag: 'subtitled', unlessBefore: '组組社库庫' }),
  ...phrases('無修正 无修正 無碼 无码 破解版 破解', { flag: 'uncut' }),
  ...phrases('流出', { flag: 'leaked' }),
  ...phrases('前編 前篇 前编 上集 上部 上篇', { flag: 'part', part: 1 }),
  ...phrases('後編 後篇 后篇 后编 下集 下部 下篇', { flag: 'part', part: 2 }),
  ...phrases(
    'リマスター 再販 再発売 再发行 再發行 复刻版 復刻版 复刻 復刻 重制版 重製版 再版 第二版 第三版 第2版 第3版',
    {
      flag: 'reissue',
    },
  ),
  ...phrases('高清 超清 高画質 高画质 蓝光 藍光', { reason: 'resolution' }),
].sort((a, b) => b.phrase.length - a.phrase.length);

/** In front of a "subtitled" phrase these turn it into its opposite (无字幕版). */
export const NEGATIONS = '无無没沒不';
