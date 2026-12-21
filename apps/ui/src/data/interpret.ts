import { createRuleInterpreter, type RuleInterpreter, type Token as QueryToken } from '@jfox/query';
import { foldText } from '@jfox/subtitle-core';
import { canonicalCode, findCodes, setAside, type CodeMention } from './codes';
import { encodeTokens } from './filters';
import type { ContentKind, FilterToken, Interpretation, TextSpan, TitleQuery } from './types';

/*
 * The request interpreter: @jfox/query's rules, with catalogue codes read by
 * @jfox/codes, mapped onto the interface's filter tokens. A thin adapter: the
 * reading is the library's; this file only translates it.
 *
 * - Every token keeps the span it was read from; ignored words and what
 *   nobody understood come along as spans too (`Interpretation`).
 * - A negation stays one (`不要演员甲`: `negated`). An excluded open range is
 *   its complement (不要 2020 年以后 is 2019 年以前); an excluded closed range
 *   cannot be said with the interface's filters and stays the words typed.
 * - An order the search has (最新, 对白最多) becomes `sort`; one it has not
 *   (最早, 最长) stays the words typed, so the screen shows it was not used.
 * - Codes are canonical (`JFX-00204` is `JFX-204`); what is glued to one is a
 *   variant (`JFX-204-C`), and a tag or a site around it is set aside.
 */

/** What may be recognised by name. Comes from the catalogue. */
export interface Vocabulary {
  readonly people: readonly string[];
  readonly series: readonly string[];
  readonly directors: readonly string[];
  readonly studios: readonly string[];
  readonly genres: readonly string[];
  /** Labels of the catalogue's codes (`JFX`). */
  readonly codeLabels: readonly string[];
  /** Content kinds on offer. With one, kind words (动漫) are not read and stay keywords. */
  readonly kinds: readonly ContentKind[];
}

export interface RequestReader {
  /** Reads a request. `currentYear` for 今年, 去年, 近两年. Never throws. */
  read(text: string, currentYear: number): Interpretation;
}

const overlaps = (a: TextSpan, b: TextSpan) => a[0] < b[1] && b[0] < a[1];
const contains = (outer: TextSpan, inner: TextSpan) => outer[0] <= inner[0] && inner[1] <= outer[1];

/** The same text with some stretches blanked out (same length, so every span still fits). */
function mask(text: string, spans: readonly TextSpan[]): string {
  let out = text;
  for (const [start, end] of spans) out = out.slice(0, start) + ' '.repeat(end - start) + out.slice(end);
  return out;
}

interface Read {
  readonly tokens: FilterToken[];
  readonly sort?: NonNullable<TitleQuery['sort']>;
}

/** One token of the library as the interface's filters (none, one, or both ends of a range). */
function translate(token: QueryToken, typed: string, labels: readonly string[]): Read {
  const not = token.negated ? ({ negated: true } as const) : {};
  const words: Read = { tokens: [{ type: 'keyword', value: typed }] };
  switch (token.type) {
    case 'keyword':
    case 'person':
    case 'series':
    case 'director':
    case 'studio':
    case 'genre':
      return { tokens: [{ type: token.type, value: token.value, ...not }] };
    case 'code':
      return { tokens: [{ type: 'code', value: canonicalCode(token.value, labels) ?? token.value, ...not }] };
    case 'kind':
      return { tokens: [{ type: 'kind', value: token.value, ...not }] };
    case 'released':
      if (!token.negated) {
        return {
          tokens: [
            ...(token.from !== null ? [{ type: 'releasedFrom' as const, year: token.from }] : []),
            ...(token.to !== null ? [{ type: 'releasedUntil' as const, year: token.to }] : []),
          ],
        };
      }
      if (token.to === null && token.from !== null)
        return { tokens: [{ type: 'releasedUntil', year: token.from - 1 }] };
      if (token.from === null && token.to !== null) return { tokens: [{ type: 'releasedFrom', year: token.to + 1 }] };
      return words;
    case 'runtime':
      if (!token.negated) {
        return {
          tokens: [
            ...(token.min !== null ? [{ type: 'minRuntime' as const, minutes: token.min }] : []),
            ...(token.max !== null ? [{ type: 'maxRuntime' as const, minutes: token.max }] : []),
          ],
        };
      }
      if (token.max === null && token.min !== null) return { tokens: [{ type: 'maxRuntime', minutes: token.min - 1 }] };
      if (token.min === null && token.max !== null) return { tokens: [{ type: 'minRuntime', minutes: token.max + 1 }] };
      return words;
    case 'hasSubtitles':
      return { tokens: [{ type: 'hasSubtitles', ...not }] };
    case 'subtitleLanguage':
      return { tokens: [{ type: 'subtitleLanguage', value: token.value, ...not }] };
    case 'dialogue':
      return { tokens: [{ type: 'dialogue', level: token.level, ...not }] };
    case 'similarTo':
      return {
        tokens: [
          {
            type: 'similarTo',
            value: token.ref === 'code' ? (canonicalCode(token.value, labels) ?? token.value) : token.value,
            ...not,
          },
        ],
      };
    case 'sort':
      if (token.order === 'desc' && token.by === 'date') return { tokens: [], sort: 'newest' };
      if (token.order === 'desc' && token.by === 'runtime') return { tokens: [], sort: 'longest' };
      if (token.order === 'asc' && token.by === 'runtime') return { tokens: [], sort: 'shortest' };
      if (token.order === 'desc' && token.by === 'dialogue') return { tokens: [], sort: 'dialogue' };
      return words;
  }
}

/**
 * Builds the reader once per vocabulary: the library compiles the names when
 * it is created and reads synchronously after that.
 */
const CJK_ENTITY_VARIANTS: Readonly<Record<string, string>> = {
  戸: '户', 戶: '户', 瀨: '濑', 瀬: '濑', 環: '环', 歩: '步', 亜: '亚', 亞: '亚',
  桜: '樱', 櫻: '樱', 澤: '泽', 沢: '泽', 絵: '绘', 繪: '绘', 愛: '爱', 夢: '梦',
  葉: '叶', 優: '优', 実: '实', 實: '实', 甯: '宁', 寧: '宁', 凜: '凛', 遙: '遥',
  穂: '穗', 恵: '惠', 眞: '真', 栄: '荣', 榮: '荣', 橋: '桥', 濱: '滨', 浜: '滨',
  邊: '边', 辺: '边', 齊: '齐', 斉: '齐', 齋: '斋', 斎: '斋', 龍: '龙', 竜: '龙',
  國: '国', 學: '学', 華: '华', 麗: '丽', 紗: '纱', 綾: '绫', 織: '织', 結: '结',
  純: '纯', 紀: '纪', 紅: '红', 楓: '枫', 條: '条', 島: '岛', 嶋: '岛', 鈴: '铃',
  銀: '银', 鏡: '镜', 長: '长', 門: '门', 開: '开', 間: '间', 關: '关', 関: '关',
  東: '东', 車: '车', 輝: '辉', 達: '达', 遠: '远', 連: '连', 選: '选', 還: '还',
  鄉: '乡', 郷: '乡', 園: '园', 圓: '圆', 円: '圆', 聖: '圣', 聲: '声', 萬: '万',
  與: '与', 舊: '旧', 藝: '艺', 芸: '艺', 蒼: '苍', 藍: '蓝', 蘭: '兰', 見: '见',
  觀: '观', 観: '观', 親: '亲', 覺: '觉', 覚: '觉', 語: '语', 說: '说', 詩: '诗',
  誠: '诚', 貞: '贞', 貴: '贵', 賀: '贺', 賢: '贤', 體: '体', 髙: '高', 髮: '发',
  靜: '静', 響: '响', 顔: '颜', 顏: '颜', 願: '愿', 類: '类', 陽: '阳', 雲: '云',
  風: '风', 飛: '飞', 馬: '马', 鳥: '鸟', 魚: '鱼', 黒: '黑', 涼: '凉', 霧: '雾',
  齒: '齿', 歯: '齿', 齡: '龄', 齢: '龄', 薫: '薰', 廣: '广', 広: '广', 﨑: '崎',
  塚: '塚',
};

function foldEntityVariant(text: string): string {
  const base = foldText(text).replace(/[\s·・･　]+/g, '');
  let out = '';
  for (const ch of base) out += CJK_ENTITY_VARIANTS[ch] ?? ch;
  return out;
}

function entityLookup(names: readonly string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const name of names) {
    const key = foldEntityVariant(name);
    if (key && !map.has(key)) map.set(key, name);
  }
  return map;
}

export function createRequestReader(vocabulary: Vocabulary): RequestReader {
  const labels = vocabulary.codeLabels;
  const variantMaps: ReadonlyArray<readonly ['person' | 'series' | 'director' | 'studio', Map<string, string>]> = [
    ['person', entityLookup(vocabulary.people)],
    ['series', entityLookup(vocabulary.series)],
    ['director', entityLookup(vocabulary.directors)],
    ['studio', entityLookup(vocabulary.studios)],
  ];
  const promoteKeyword = (token: FilterToken): FilterToken => {
    if (token.type !== 'keyword' || token.negated) return token;
    const key = foldEntityVariant(token.value);
    if (!key) return token;
    for (const [type, map] of variantMaps) {
      const canonical = map.get(key);
      if (canonical) return { type, value: canonical };
    }
    return token;
  };
  const rules: RuleInterpreter = createRuleInterpreter({
    people: vocabulary.people,
    series: vocabulary.series,
    directors: vocabulary.directors,
    studios: vocabulary.studios,
    genres: vocabulary.genres,
    kinds: vocabulary.kinds,
    codePrefixes: labels,
  });

  return {
    read(text, currentYear) {
      // A tag, a site or an extension around a code (`[字幕组]JFX-204-C.mp4`) is not part of the request.
      const aside = setAside(text, labels);
      const reading = rules.read(mask(text, aside), { currentYear });
      const codes: CodeMention[] = findCodes(text, labels);

      type Entry = { readonly token: QueryToken | CodeMention; readonly span: TextSpan; readonly negated: boolean };
      let entries: Entry[] = reading.tokens.map((token) => ({ token, span: token.span, negated: token.negated }));
      let { ignored, remainder } = reading;

      // A code the codes library reads takes the place of whatever the rules made of the same letters,
      // its variant included (`-C` is not 不要 C), unless the code is inside a phrase (和 JFX-204 类似).
      for (const code of codes) {
        const region: TextSpan = [code.start, code.end];
        const around = (entry: Entry) =>
          'type' in entry.token && entry.token.type === 'similarTo' && contains(entry.span, region);
        if (entries.some(around)) continue;
        const taken = entries.filter((entry) => overlaps(entry.span, region));
        // Words the rules read together with the code (`jfx204好久不见` as one keyword) stay words.
        const isWord = (entry: Entry) => 'type' in entry.token && entry.token.type === 'keyword';
        const leftovers: Entry[] = taken.filter(isWord).flatMap((entry) =>
          (
            [
              [entry.span[0], region[0]],
              [region[1], entry.span[1]],
            ] as const
          ).flatMap(([start, end]): Entry[] => {
            const words = text.slice(start, end);
            if (end <= start || !/[\p{L}\p{N}]/u.test(words)) return [];
            const lead = words.length - words.trimStart().length;
            const span: TextSpan = [start + lead, start + words.trimEnd().length];
            const token: QueryToken = {
              type: 'keyword',
              value: text.slice(...span),
              negated: false,
              span,
              source: 'rules',
            };
            return [{ token, span, negated: false }];
          }),
        );
        const joined = taken.filter((entry) => !isWord(entry));
        const span: TextSpan = [
          Math.min(region[0], ...joined.map((entry) => entry.span[0])),
          Math.max(region[1], ...joined.map((entry) => entry.span[1])),
        ];
        const negated = joined.some((entry) => entry.negated && 'type' in entry.token && entry.token.type === 'code');
        entries = [...entries.filter((entry) => !taken.includes(entry)), ...leftovers, { token: code, span, negated }];
        ignored = ignored.filter((part) => !overlaps(part, span));
        remainder = remainder.filter((part) => !overlaps(part, span));
      }
      entries.sort((a, b) => a.span[0] - b.span[0] || a.span[1] - b.span[1]);

      const tokens: FilterToken[] = [];
      const spans: TextSpan[] = [];
      const seen = new Set<string>();
      let sort: Interpretation['sort'] = null;
      for (const entry of entries) {
        const read: Read =
          'type' in entry.token
            ? translate(entry.token, text.slice(...entry.span), labels)
            : {
                tokens: [
                  {
                    type: 'code',
                    value: entry.token.key,
                    ...(entry.token.variant ? { variant: entry.token.variant } : {}),
                    ...(entry.negated ? { negated: true as const } : {}),
                  },
                ],
              };
        // The first order said is the order; a second one is words like any other.
        const extra: Read =
          read.sort && sort !== null ? { tokens: [{ type: 'keyword', value: text.slice(...entry.span) }] } : read;
        if (read.sort && sort === null) sort = read.sort;
        for (const rawToken of extra.tokens) {
          const token = promoteKeyword(rawToken);
          const key = encodeTokens([token]);
          if (seen.has(key)) continue;
          seen.add(key);
          tokens.push(token);
          spans.push(entry.span);
        }
      }

      return {
        text,
        tokens,
        spans,
        sort,
        ignored: [...ignored, ...aside].sort((a, b) => a[0] - b[0]),
        remainder,
      };
    },
  };
}
