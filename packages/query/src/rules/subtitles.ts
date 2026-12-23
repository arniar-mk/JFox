import type { Filter, LanguageCode } from '../types';
import { eat, latinStart, sticky, wordEnds, type Rule } from './shared';

/*
 * Subtitles: whether a title has them at all (有字幕, 没有字幕, 生肉) and in
 * which language (有中文字幕, 中字, 中英双语字幕, 没有英文字幕, con subtítulos
 * en español).
 *
 * A language is only read next to the word for subtitles: 中文 alone could be
 * anything. 没有字幕 is `hasSubtitles` negated, not a filter of its own.
 */

const WORDS: ReadonlyArray<readonly [LanguageCode, readonly string[]]> = [
  [
    'zh',
    [
      '简体中文',
      '繁体中文',
      '中文',
      '汉语',
      '国语',
      '华语',
      '普通话',
      '简体',
      '繁体',
      '简中',
      '繁中',
      'chinese',
      'mandarin',
      'chino',
      'chinos',
    ],
  ],
  ['en', ['英文', '英语', 'english', 'ingles', 'ingleses']],
  ['ja', ['日文', '日语', '日本语', 'japanese', 'japones', 'japoneses']],
  ['ko', ['韩文', '韩语', 'korean', 'coreano', 'coreanos']],
  ['es', ['西班牙文', '西班牙语', 'spanish', 'espanol', 'espanoles', 'castellano']],
];
/** One-character forms, only read directly before 字幕 or 字: 中字, 中英字幕. */
const SHORT: Readonly<Record<string, LanguageCode>> = { 中: 'zh', 英: 'en', 日: 'ja', 韩: 'ko' };

const CODE_OF = new Map<string, LanguageCode>();
for (const [code, words] of WORDS) for (const word of words) CODE_OF.set(word, code);
for (const [word, code] of Object.entries(SHORT)) CODE_OF.set(word, code);

const isLatin = (word: string) => word.charAt(0) <= 'z';
const all = WORDS.flatMap(([, words]) => words);
const LONG = all.filter((w) => !isLatin(w)).join('|');
const LANG = `(?:${LONG}|[中英日韩])`;
const LANGS = `${LANG}(?: ?(?:和|与|及|跟|加|\\+|&)? ?${LANG})*`;
const LONG_LANGS = `(?:${LONG})(?: ?(?:和|与|及|跟|加|\\+|&)? ?(?:${LONG}))*`;
const EN_LANG = `(?:${all.filter(isLatin).join('|')})`;
const EN_LANGS = `${EN_LANG}(?:(?: (?:and|y|e) (?:in |en )?| ?& ?| ?\\+ ?|, ?)${EN_LANG})*`;
const ANY_LANG = new RegExp(`${LONG}|${all.filter(isLatin).join('|')}|[中英日韩]`, 'gu');
const STARTS_LONG = new RegExp(`^(?:${LONG})`, 'u');

const WITHOUT =
  '(?:暂时没有|还没有|没有|还没|没|无|不带|不含|不要|不用|不需要|暂无|尚无|未出|没出|缺少|缺|未有|别带|别要)';
const WITH =
  '(?:需要有|必须有|已经有|要有|得有|已有|自带|内嵌|内置|出了|有了|配有|附带|带有|含有|需要|有|带|含|配|附|要)';
/** 字幕, or 字 right after a one-character language or 双: 中字, 中英双字. Never 文字, 字幕组. */
const SUBS = '(?:字幕(?!组)|(?<=[中英日韩双])字(?!幕|数|体|母|典|符|号|迹|面|眼|样|句))';
const EN_SUBS = '(?:subtitles?|subs?|captions?|subtitulos?)';
/** Languages after the word for subtitles, without one that opens a phrase of its own (subtitles in Chinese, English subs). */
const EN_LANGS_AFTER = `(${EN_LANGS})(?![a-z0-9]|[- ]?(?:${EN_SUBS}|subtitled|subbed)(?![a-z0-9]))`;

const NO_LANGUAGE = sticky(`${WITHOUT} ?(${LANGS}) ?(?:双语|双)? ?${SUBS}版?`);
const NONE = sticky(`${WITHOUT} ?(?:任何 ?)?字幕(?!组)|生肉`);
const LANGUAGE = sticky(`(?:(${WITH}) ?)?(${LANGS}) ?(?:双语|双)? ?${SUBS}版?`);
const SOME = sticky(
  `${WITH} ?字幕(?!组)版?|字幕(?:已经有了?|已出|齐全|已有|有了|都有)|已出字幕|出字幕了|双语字幕|双字幕|熟肉`,
);
const SUBS_IN = sticky(`字幕 ?(?:得是|需要|是|要|为|选|用|:)? ?(${LONG_LANGS})(?!字)|(${LONG_LANGS}) ?的 ?字幕(?!组)`);
const BARE = sticky('字幕');

const EN_NO = sticky(
  `(?:no|without|missing|lacking|sin) (?:any )?(?:(${EN_LANGS}) )?${EN_SUBS}(?: (?:(?:in|en) )?${EN_LANGS_AFTER})?(?![a-z0-9])`,
);
const EN_NONE = sticky(String.raw`(?:not |un)(?:subtitled|subbed)(?![a-z0-9])`);
const EN_LANGUAGE = sticky(
  `(?:(?:with|has|have|having|in) )?(${EN_LANGS})[- ]?(?:${EN_SUBS}|subtitled|subbed)(?![a-z0-9])|(?:(?:with|con) )?${EN_SUBS} (?:in|are|is|en) ${EN_LANGS_AFTER}|(?:(?:con )?subtitulos?|subtitulad[oa]s? (?:en|al)) ${EN_LANGS_AFTER}`,
);
const EN_SOME = sticky(
  `(?:with|has|have|having|con) ${EN_SUBS}(?![a-z0-9])|(?:subtitled|subbed|subtitulad[oa]s?|${EN_SUBS})(?![a-z0-9])`,
);

const HAS: Filter = { type: 'hasSubtitles' };

function languages(phrase: string): Filter[] {
  const seen = new Set<LanguageCode>();
  for (const m of phrase.matchAll(ANY_LANG)) {
    const code = CODE_OF.get(m[0]);
    if (code) seen.add(code);
  }
  return [...seen].map((value) => ({ type: 'subtitleLanguage', value }));
}

export const subtitlesAt: Rule = (env, p, boundary) => {
  const text = env.text;
  const first = text.charAt(p);

  if (first <= 'z') {
    if (!latinStart(text, p)) return null;
    let m = eat(EN_NO, text, p);
    if (m) {
      const lang = m[1] ?? m[2];
      return { end: p + m[0].length, filters: lang ? languages(lang) : [HAS], negated: true };
    }
    m = eat(EN_NONE, text, p);
    if (m) return { end: p + m[0].length, filters: [HAS], negated: true };
    m = eat(EN_LANGUAGE, text, p);
    if (m) return { end: p + m[0].length, filters: languages(m[1] ?? m[2] ?? m[3] ?? '') };
    m = eat(EN_SOME, text, p);
    return m ? { end: p + m[0].length, filters: [HAS] } : null;
  }

  let m = eat(NO_LANGUAGE, text, p);
  if (m) return { end: p + m[0].length, filters: languages(m[1]!), negated: true };
  m = eat(NONE, text, p);
  if (m) return m[0] === '生肉' && !boundary ? null : { end: p + m[0].length, filters: [HAS], negated: true };
  m = eat(LANGUAGE, text, p);
  // 今日字幕 is not Japanese subtitles: a one-character language has to start the phrase.
  if (m && (m[1] !== undefined || boundary || STARTS_LONG.test(m[2]!))) {
    return { end: p + m[0].length, filters: languages(m[2]!) };
  }
  m = eat(SOME, text, p);
  if (m) return m[0] === '熟肉' && !boundary ? null : { end: p + m[0].length, filters: [HAS] };
  m = eat(SUBS_IN, text, p);
  if (m) return { end: p + m[0].length, filters: languages(m[1] ?? m[2] ?? '') };
  m = eat(BARE, text, p);
  if (m && boundary && (wordEnds(text, p + 2) || text.charAt(p + 2) === '的')) return { end: p + 2, filters: [HAS] };
  return null;
};
