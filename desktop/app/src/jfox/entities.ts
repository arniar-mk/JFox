// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Persistent entity taxonomy index (<userData>/entities.json): remembers exact
// upstream taxonomy page paths (/models/..., /cn/actresses/..., /cn/series/...,
// /cn/directors/..., /cn/makers/...) and cross-source aliases observed from work
// details so person/series/director/studio searches hit exact pages instead of
// fuzzy keyword search. Pure Node + fs; does not import 'electron'.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { foldText } from './libs.js';
import type { SourceInfo } from './permissions.js';

export type EntityKind = 'person' | 'series' | 'director' | 'studio';

const ENTITY_KINDS: readonly EntityKind[] = ['person', 'series', 'director', 'studio'];

/** Common CJK Traditional / Japanese Shinjitai → Simplified folding table for entity names. */
const CJK_VARIANTS: Readonly<Record<string, string>> = {
  戸: '户',
  戶: '户',
  瀨: '濑',
  瀬: '濑',
  環: '环',
  歩: '步',
  亜: '亚',
  亞: '亚',
  桜: '樱',
  櫻: '樱',
  澤: '泽',
  沢: '泽',
  絵: '绘',
  繪: '绘',
  愛: '爱',
  夢: '梦',
  葉: '叶',
  優: '优',
  実: '实',
  實: '实',
  甯: '宁',
  寧: '宁',
  凜: '凛',
  遙: '遥',
  穂: '穗',
  恵: '惠',
  眞: '真',
  栄: '荣',
  榮: '荣',
  橋: '桥',
  濱: '滨',
  浜: '滨',
  邊: '边',
  辺: '边',
  齊: '齐',
  斉: '齐',
  齋: '斋',
  斎: '斋',
  龍: '龙',
  竜: '龙',
  國: '国',
  學: '学',
  華: '华',
  麗: '丽',
  紗: '纱',
  綾: '绫',
  織: '织',
  結: '结',
  純: '纯',
  紀: '纪',
  紅: '红',
  楓: '枫',
  條: '条',
  島: '岛',
  嶋: '岛',
  鈴: '铃',
  銀: '银',
  鏡: '镜',
  長: '长',
  門: '门',
  開: '开',
  間: '间',
  關: '关',
  関: '关',
  東: '东',
  車: '车',
  輝: '辉',
  達: '达',
  遠: '远',
  連: '连',
  選: '选',
  還: '还',
  鄉: '乡',
  郷: '乡',
  園: '园',
  圓: '圆',
  円: '圆',
  聖: '圣',
  聲: '声',
  萬: '万',
  與: '与',
  舊: '旧',
  藝: '艺',
  芸: '艺',
  蒼: '苍',
  藍: '蓝',
  蘭: '兰',
  見: '见',
  觀: '观',
  観: '观',
  親: '亲',
  覺: '觉',
  覚: '觉',
  語: '语',
  說: '说',
  詩: '诗',
  誠: '诚',
  貞: '贞',
  貴: '贵',
  賀: '贺',
  賢: '贤',
  體: '体',
  髙: '高',
  髮: '发',
  靜: '静',
  響: '响',
  顔: '颜',
  顏: '颜',
  願: '愿',
  類: '类',
  陽: '阳',
  雲: '云',
  風: '风',
  飛: '飞',
  馬: '马',
  鳥: '鸟',
  魚: '鱼',
  黒: '黑',
  涼: '凉',
  霧: '雾',
  齒: '齿',
  歯: '齿',
  齡: '龄',
  齢: '龄',
  薫: '薰',
  廣: '广',
  広: '广',
  﨑: '崎',
  塚: '塚',
  緒: '绪',
  篠: '筱',
  蓮: '莲',
  倉: '仓',
  彌: '弥',
  淺: '浅',
  岡: '冈',
  飯: '饭',
  宮: '宫',
  鶴: '鹤',
  瀧: '泷',
  滝: '泷',
  淵: '渊',
  渕: '渊',
  戀: '恋',
  雙: '双',
  鳳: '凤',
  雛: '雏',
  寶: '宝',
  樂: '乐',
  楽: '乐',
  滿: '满',
  満: '满',
  禮: '礼',
};

const SEPARATORS = /[\s·・･　]+/g;
const PAREN_RE = /[（(]([^()（）]+)[）)]/g;
const PURE_NUM_RE = /^[\d\s./:-]+$/;

/** Normalizes entity names across width, case, kana, whitespace, `々`, and common CJK variants. */
export function foldEntityName(text: string): string {
  const base = foldText(text).replace(SEPARATORS, '');
  let out = '';
  let prev = '';
  for (const ch of base) {
    const resolved = ch === '々' && prev ? prev : (CJK_VARIANTS[ch] ?? ch);
    out += resolved;
    prev = resolved;
  }
  return out;
}

/** Cleans NFKC widths and strips trailing `<kana>` suffixes (e.g. `Baltan<ﾊﾞﾙﾀﾝ>` -> `Baltan`). */
export function cleanEntityDisplay(raw: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/\s*<[^>]*>\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim();
}

/** Splits `"金松季步 (金松季歩)"` into cleaned main name plus non-numeric parenthesized aliases. */
export function extractNameVariants(rawLabel: string): string[] {
  const trimmed = cleanEntityDisplay(rawLabel);
  if (!trimmed) return [];
  const variants: string[] = [];
  const add = (value: string) => {
    const clean = value.trim().replace(/\s+/g, ' ');
    if (!clean || PURE_NUM_RE.test(clean)) return;
    if (!variants.includes(clean)) variants.push(clean);
  };
  const extras: string[] = [];
  const main = trimmed.replace(PAREN_RE, (_full, inner: string) => {
    extras.push(inner);
    return ' ';
  });
  add(main);
  for (const extra of extras) add(extra);
  return variants.length ? variants : [trimmed];
}

function kindFromTag(namespace: unknown, category: string): EntityKind | null {
  if (namespace === 'actor') return 'person';
  if (namespace === 'series') return 'series';
  if (namespace === 'director') return 'director';
  if (namespace === 'studio') return 'studio';
  if (/\/(?:models|actresses|cast)\//i.test(category)) return 'person';
  if (/\/series\//i.test(category)) return 'series';
  if (/\/directors\//i.test(category)) return 'director';
  if (/\/makers\//i.test(category)) return 'studio';
  return null;
}

type PersistedBucket = {
  paths: Record<string, Record<string, string>>;
  display: Record<string, string>;
  aliases: Record<string, string[]>;
};

type PersistedFile = {
  version: 1;
  kinds: Record<EntityKind, PersistedBucket>;
};

interface KindBucket {
  readonly paths: Map<string, Map<string, string>>;
  readonly display: Map<string, string>;
  readonly aliases: Map<string, Set<string>>;
}

interface TitleSourceEntities {
  persons: string[];
  series?: string;
  director?: string;
  studio?: string;
}

const emptyBucket = (): KindBucket => ({ paths: new Map(), display: new Map(), aliases: new Map() });
const rec = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(textOf).filter((v): v is string => v !== null) : [];

export class EntityStore {
  private readonly buckets: Record<EntityKind, KindBucket> = {
    person: emptyBucket(),
    series: emptyBucket(),
    director: emptyBucket(),
    studio: emptyBucket(),
  };
  private readonly byTitle = new Map<string, Map<string, TitleSourceEntities>>();
  private tempCounter = 0;

  constructor(private readonly filePath: string) {
    this.load();
  }

  private load(): void {
    let raw: string;
    try {
      raw = readFileSync(this.filePath, 'utf8');
    } catch {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const obj = rec(parsed);
    if (obj.version !== 1) return;
    const kinds = rec(obj.kinds);
    for (const kind of ENTITY_KINDS) {
      const saved = rec(kinds[kind]);
      const bucket = this.buckets[kind];
      for (const [folded, bySource] of Object.entries(rec(saved.paths))) {
        const map = new Map<string, string>();
        for (const [sourceKey, category] of Object.entries(rec(bySource))) {
          if (typeof category === 'string' && category) map.set(sourceKey, category);
        }
        if (map.size > 0) bucket.paths.set(folded, map);
      }
      for (const [folded, label] of Object.entries(rec(saved.display))) {
        if (typeof label === 'string' && label) bucket.display.set(folded, label);
      }
      for (const [folded, list] of Object.entries(rec(saved.aliases))) {
        if (!Array.isArray(list)) continue;
        const set = new Set(list.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0));
        if (set.size > 0) bucket.aliases.set(folded, set);
      }
    }
  }

  private save(): void {
    const out: PersistedFile = {
      version: 1,
      kinds: {
        person: this.serializeBucket(this.buckets.person),
        series: this.serializeBucket(this.buckets.series),
        director: this.serializeBucket(this.buckets.director),
        studio: this.serializeBucket(this.buckets.studio),
      },
    };
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temp = this.filePath + `.tmp-${process.pid}-${++this.tempCounter}`;
    writeFileSync(temp, JSON.stringify(out), 'utf8');
    renameSync(temp, this.filePath);
  }

  private serializeBucket(bucket: KindBucket): PersistedBucket {
    const paths: Record<string, Record<string, string>> = {};
    for (const [folded, bySource] of bucket.paths) {
      paths[folded] = Object.fromEntries(bySource.entries());
    }
    const display: Record<string, string> = Object.fromEntries(bucket.display.entries());
    const aliases: Record<string, string[]> = {};
    for (const [folded, set] of bucket.aliases) {
      aliases[folded] = [...set];
    }
    return { paths, display, aliases };
  }

  private recordPath(kind: EntityKind, folded: string, displayLabel: string, sourceKey: string, category: string): boolean {
    if (!folded || !sourceKey || !category) return false;
    const bucket = this.buckets[kind];
    let changed = false;
    let map = bucket.paths.get(folded);
    if (!map) {
      map = new Map();
      bucket.paths.set(folded, map);
      changed = true;
    }
    if (map.get(sourceKey) !== category) {
      map.set(sourceKey, category);
      changed = true;
    }
    if (!bucket.display.has(folded) && displayLabel) {
      bucket.display.set(folded, cleanEntityDisplay(displayLabel));
      changed = true;
    }
    return changed;
  }

  /** Records taxonomy directory paths in bulk and saves entities.json at most once. */
  recordTaxonomyBatch(
    entries: ReadonlyArray<{
      readonly kind: EntityKind;
      readonly label: string;
      readonly source: string;
      readonly category: string;
      readonly aliases?: readonly string[];
    }>,
    persist = true,
  ): boolean {
    let changed = false;
    for (const entry of entries) {
      const variants = extractNameVariants(entry.label);
      const extra = entry.aliases ? entry.aliases.flatMap(extractNameVariants) : [];
      const all = [...new Set([...variants, ...extra])];
      if (!all.length) continue;
      for (const variant of all) {
        const folded = foldEntityName(variant);
        if (this.recordPath(entry.kind, folded, variant, entry.source, entry.category)) changed = true;
      }
      for (let i = 1; i < all.length; i++) {
        if (this.linkAlias(entry.kind, all[0]!, all[i]!)) changed = true;
      }
    }
    if (changed && persist) this.save();
    return changed;
  }

  private linkAlias(kind: EntityKind, a: string, b: string): boolean {
    const fa = foldEntityName(a);
    const fb = foldEntityName(b);
    if (!fa || !fb || fa === fb) return false;
    const bucket = this.buckets[kind];
    let changed = false;
    const addEdge = (from: string, to: string) => {
      let set = bucket.aliases.get(from);
      if (!set) {
        set = new Set();
        bucket.aliases.set(from, set);
      }
      if (!set.has(to)) {
        set.add(to);
        changed = true;
      }
    };
    addEdge(fa, fb);
    addEdge(fb, fa);
    return changed;
  }

  private aliasClosure(kind: EntityKind, folded: string): Set<string> {
    const visited = new Set<string>();
    if (!folded) return visited;
    const queue = [folded];
    visited.add(folded);
    const aliases = this.buckets[kind].aliases;
    while (queue.length > 0) {
      const current = queue.shift()!;
      const neighbors = aliases.get(current);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return visited;
  }

  /** Extracts exact taxonomy paths and aliases from one work detail payload. */
  absorbWorkDetail(titleId: string, sourceKey: string, payload: unknown, persist = true): boolean {
    const data = rec(payload);
    let changed = false;
    const seenPersons: string[] = [];
    let seenSeries: string | undefined;
    let seenDirector: string | undefined;
    let seenStudio: string | undefined;

    const tags = Array.isArray(data.tags) ? data.tags : [];
    for (const rawTag of tags) {
      const tag = rec(rawTag);
      const label = textOf(tag.label) ?? textOf(tag.name);
      const filters = rec(tag.filters);
      const category = textOf(filters.category);
      if (!label || !category) continue;
      const kind = kindFromTag(tag.namespace, category);
      if (!kind) continue;
      const variants = extractNameVariants(label);
      for (const variant of variants) {
        const folded = foldEntityName(variant);
        if (this.recordPath(kind, folded, variant, sourceKey, category)) changed = true;
      }
      for (let i = 1; i < variants.length; i++) {
        if (this.linkAlias(kind, variants[0]!, variants[i]!)) changed = true;
      }
      if (kind === 'person') {
        for (const variant of variants) if (!seenPersons.includes(variant)) seenPersons.push(variant);
      } else if (kind === 'series' && !seenSeries) {
        seenSeries = variants[0];
      } else if (kind === 'director' && !seenDirector) {
        seenDirector = variants[0];
      } else if (kind === 'studio' && !seenStudio) {
        seenStudio = variants[0];
      }
    }

    const actors = textsOf(data.actors);
    const persons = actors.length > 0 ? actors : textsOf(data.authors);
    const entryPersons = persons.length > 0 ? persons.flatMap(extractNameVariants) : seenPersons;
    const uniqueEntryPersons = [...new Set(entryPersons)];
    const directSingle = (value: unknown) => {
      const s = textOf(value);
      return s ? extractNameVariants(s)[0] : undefined;
    };
    const entrySeries = directSingle(data.series) ?? seenSeries;
    const entryDirector = directSingle(data.director) ?? seenDirector;
    const entryStudio = directSingle(data.studio) ?? seenStudio;

    // Cross-source co-occurrence linking on the same titleId (only when unambiguous).
    let titleMap = this.byTitle.get(titleId);
    if (!titleMap) {
      titleMap = new Map();
      this.byTitle.set(titleId, titleMap);
    }
    const mine: TitleSourceEntities = {
      persons: actors.length > 0 ? actors : persons.length > 0 ? persons : seenPersons.length === 1 ? seenPersons : [],
      ...(entrySeries ? { series: entrySeries } : {}),
      ...(entryDirector ? { director: entryDirector } : {}),
      ...(entryStudio ? { studio: entryStudio } : {}),
    };
    for (const [otherSource, other] of titleMap) {
      if (otherSource === sourceKey) continue;
      if (mine.persons.length === 1 && other.persons.length === 1) {
        if (this.linkAlias('person', mine.persons[0]!, other.persons[0]!)) changed = true;
      }
      if (mine.series && other.series) {
        if (this.linkAlias('series', mine.series, other.series)) changed = true;
      }
      if (mine.director && other.director) {
        if (this.linkAlias('director', mine.director, other.director)) changed = true;
      }
      if (mine.studio && other.studio) {
        if (this.linkAlias('studio', mine.studio, other.studio)) changed = true;
      }
    }
    titleMap.set(sourceKey, {
      persons: mine.persons.length > 0 ? mine.persons : uniqueEntryPersons,
      ...(mine.series ? { series: mine.series } : {}),
      ...(mine.director ? { director: mine.director } : {}),
      ...(mine.studio ? { studio: mine.studio } : {}),
    });

    if (changed && persist) this.save();
    return changed;
  }

  /** Resolves exact taxonomy category paths across the given sources in source order. */
  resolveTargets(kind: EntityKind, value: string, sources: readonly SourceInfo[]): Array<{ source: SourceInfo; category: string }> {
    const direct = foldEntityName(value);
    if (!direct) return [];
    const closure = this.aliasClosure(kind, direct);
    const orderedKeys = [direct, ...[...closure].filter((key) => key !== direct)];
    const paths = this.buckets[kind].paths;
    const out: Array<{ source: SourceInfo; category: string }> = [];
    for (const source of sources) {
      let category: string | undefined;
      for (const key of orderedKeys) {
        category = paths.get(key)?.get(source.key);
        if (category) break;
      }
      if (category) out.push({ source, category });
    }
    return out;
  }

  /** Returns the folded alias closure for an entity value (always includes its own folded form). */
  aliasesOf(kind: EntityKind, value: string): Set<string> {
    return this.aliasClosure(kind, foldEntityName(value));
  }

  /** Returns sorted unique display names recorded for the given entity kind. */
  knownNames(kind: EntityKind): string[] {
    return [...new Set([...this.buckets[kind].display.values()].map(cleanEntityDisplay).filter(Boolean))].sort();
  }

  /** Hydrates taxonomy paths and cross-source aliases from previously detailed works in upstream's catalog. */
  hydrateFromCore(
    titles: { detailedWorks(): Array<{ readonly source: string; readonly workId: string; readonly titleId: string }> },
    core: { catalog: { work(src: string, wid: string): unknown } },
  ): void {
    let changed = false;
    for (const ref of titles.detailedWorks()) {
      try {
        const stored = core.catalog.work(ref.source, ref.workId);
        if (stored && this.absorbWorkDetail(ref.titleId, ref.source, stored, false)) changed = true;
      } catch {
        // Ignore individual missing/corrupt works during startup hydration.
      }
    }
    if (changed) this.save();
  }
}
