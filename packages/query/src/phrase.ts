import { isAsciiAlnum } from './fold';
import type { ContentKind, Filter, LanguageCode, Locale, SortKey, SortOrder } from './types';

/*
 * The way back: a short phrase for a token, written so that the rules read
 * it as the same token again. Chained with a separator they make a request
 * in canonical form: `read(requestOf(tokens))` gives the tokens back.
 *
 * A keyword is always quoted, because quoted text is the one thing the rules
 * never interpret: “2024” stays a keyword. A name is written bare, unless
 * the token says it is listed under other headings too (`alternatives`):
 * then the heading comes first, 导演：张三, as the rules read it.
 */

const LANGUAGE_NAMES: Readonly<Record<Locale, Readonly<Record<LanguageCode, string>>>> = {
  'zh-CN': { zh: '中文', en: '英文', ja: '日文', ko: '韩文', es: '西班牙文' },
  en: { zh: 'Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish' },
};
const KIND_NAMES: Readonly<Record<Locale, Readonly<Record<ContentKind, string>>>> = {
  'zh-CN': { 'live-action': '真人', animation: '动画' },
  en: { 'live-action': 'live action', animation: 'animation' },
};
const SORT_NAMES: Readonly<Record<Locale, Readonly<Record<`${SortKey}-${SortOrder}`, string>>>> = {
  'zh-CN': {
    'date-desc': '最新',
    'date-asc': '最早',
    'dialogue-desc': '对白最多',
    'dialogue-asc': '对白最少',
    'runtime-desc': '最长',
    'runtime-asc': '最短',
  },
  en: {
    'date-desc': 'newest',
    'date-asc': 'oldest',
    'dialogue-desc': 'most dialogue',
    'dialogue-asc': 'least dialogue',
    'runtime-desc': 'longest',
    'runtime-asc': 'shortest',
  },
};

type Heading = 'person' | 'series' | 'director' | 'studio' | 'genre';
/** Words the rules read before a name to choose its heading. */
const HEADINGS: Readonly<Record<Locale, Readonly<Record<Heading, string>>>> = {
  'zh-CN': { person: '演员：', series: '系列：', director: '导演：', studio: '片商：', genre: '类型：' },
  en: { person: 'actor: ', series: 'series: ', director: 'director: ', studio: 'studio: ', genre: 'genre: ' },
};

const QUOTES: Readonly<Record<Locale, ReadonlyArray<readonly [string, string]>>> = {
  'zh-CN': [
    ['“', '”'],
    ['「', '」'],
    ['『', '』'],
    ['《', '》'],
    ['"', '"'],
  ],
  en: [
    ['"', '"'],
    ['“', '”'],
    ['「', '」'],
    ['『', '』'],
  ],
};

/** Quotes that the text itself does not contain. */
function quote(text: string, locale: Locale): string {
  const pairs = QUOTES[locale];
  const [open, close] = pairs.find(([o, c]) => !text.includes(o) && !text.includes(c)) ?? pairs[0]!;
  return `${open}${text}${close}`;
}

/** A space between Chinese and a Latin letter or digit, as the interface writes it. */
function glue(before: string, after: string): string {
  if (before === '' || after === '') return before + after;
  const touching = isAsciiAlnum(before.charAt(before.length - 1)) || isAsciiAlnum(after.charAt(0));
  return touching ? `${before} ${after}` : before + after;
}

/** A name, with its heading in front when the same words name something else too. */
function named(heading: Heading, value: string, ambiguous: boolean, locale: Locale): string {
  return ambiguous ? `${HEADINGS[locale][heading]}${value}` : value;
}

function positive(filter: Filter, zh: boolean, locale: Locale, ambiguous: boolean): string {
  switch (filter.type) {
    case 'keyword':
      return quote(filter.value, locale);
    case 'code':
      return filter.value;
    case 'person':
    case 'series':
    case 'director':
    case 'studio':
    case 'genre':
      return named(filter.type, filter.value, ambiguous, locale);
    case 'kind':
      return KIND_NAMES[locale][filter.value] ?? filter.value;
    case 'released': {
      const { from, to } = filter;
      if (from !== null && to !== null) {
        if (from === to) return zh ? `${from} 年` : `in ${from}`;
        return zh ? `${from}–${to} 年` : `${from}–${to}`;
      }
      if (from !== null) return zh ? `${from} 年以后` : `${from} or later`;
      if (to !== null) return zh ? `${to} 年以前` : `${to} or earlier`;
      return '';
    }
    case 'runtime': {
      const { min, max } = filter;
      if (min !== null && max !== null) {
        if (min === max) return zh ? `正好 ${min} 分钟` : `exactly ${min} min`;
        return zh ? `${min}–${max} 分钟` : `${min}–${max} min`;
      }
      if (max !== null) return zh ? `${max} 分钟以内` : `${max} min or less`;
      if (min !== null) return zh ? `${min} 分钟以上` : `${min} min or more`;
      return '';
    }
    case 'hasSubtitles':
      return zh ? '有字幕' : 'with subtitles';
    case 'subtitleLanguage': {
      const name = LANGUAGE_NAMES[locale][filter.value];
      if (name) return zh ? `${name}字幕` : `${name} subtitles`;
      return zh ? `${filter.value} 字幕` : `${filter.value} subtitles`;
    }
    case 'dialogue':
      if (zh) return filter.level === 'high' ? '对白多' : '对白少';
      return filter.level === 'high' ? 'more dialogue' : 'less dialogue';
    case 'similarTo': {
      const { ref, value } = filter;
      const x = ref === 'text' ? quote(value, locale) : ref === 'code' ? value : named(ref, value, ambiguous, locale);
      return zh ? glue(glue('和', x), '类似') : `similar to ${x}`;
    }
    case 'sort':
      return SORT_NAMES[locale][`${filter.by}-${filter.order}`] ?? '';
  }
}

/**
 * The canonical phrase for a token: `2024 年以后`, `120 分钟以内`, `没有字幕`,
 * `不要演员甲`, `和夜话系列类似`, `最新`, `导演：张三`. Takes a token or a bare
 * filter (`negated` then counts as false). Runtime is always in minutes, years
 * are always absolute. Empty for a range with no ends.
 *
 * A name that the catalogue lists under several headings is read back under
 * the right one only if the token carries `alternatives`, as tokens from the
 * rules do; a bare filter is read back under the first heading.
 */
export function phraseOf(
  token: Filter & { readonly negated?: boolean; readonly alternatives?: readonly Filter[] },
  locale: Locale = 'zh-CN',
): string {
  const zh = locale !== 'en';
  const lang: Locale = zh ? 'zh-CN' : 'en';
  const negated = token.negated === true && token.type !== 'sort';
  if (negated && (token.type === 'hasSubtitles' || token.type === 'subtitleLanguage')) {
    if (token.type === 'hasSubtitles') return zh ? '没有字幕' : 'no subtitles';
    const name = LANGUAGE_NAMES[lang][token.value];
    if (name) return zh ? `没有${name}字幕` : `no ${name} subtitles`;
  }
  const ambiguous = Array.isArray(token.alternatives) && token.alternatives.length > 0;
  const phrase = positive(token, zh, lang, ambiguous);
  if (!negated || phrase === '') return phrase;
  return zh ? glue('不要', phrase) : `not ${phrase}`;
}

/** The tokens as one request in canonical form: `2024 年以后、剧情、中文字幕`. */
export function requestOf(
  tokens: ReadonlyArray<Filter & { readonly negated?: boolean; readonly alternatives?: readonly Filter[] }>,
  locale: Locale = 'zh-CN',
): string {
  return tokens
    .map((token) => phraseOf(token, locale))
    .filter((phrase) => phrase !== '')
    .join(locale === 'en' ? ', ' : '、');
}
