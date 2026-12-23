// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Who is who (<userData>/entities.json): the names the sources use for one person, series,
// director, studio or genre, and the pages they keep for them. A search for somebody asks
// those pages instead of searching for words, and finds the same films under every name.
//
// On file is only what the sources said: the names on a page, the other names a label has in
// brackets, and whom each source names as the only person of a title. Which names are one
// follows from that (`who.ts`) and is worked out anew whenever something was added, so what
// turns out to be wrong comes apart by itself.
//
// Pure Node + fs; does not import 'electron'.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cleanName, foldName, genreConcept, groupKey, isNobody, nameParts, shownName, type NameGroup, type NameKind } from './libs.js';
import type { SourceInfo } from './permissions.js';
import { knownStudio } from './studios.js';
import { byText, CJK, UNKNOWN, workOut, type Bucket, type Card, type Page } from './who.js';

/** What a source keeps pages of that a search can ask. */
export type EntityKind = Exclude<NameKind, 'genre'>;

const KINDS: readonly NameKind[] = ['person', 'series', 'director', 'studio', 'genre'];

/** Pages of one source that are asked for one person. */
const PAGES_PER_SOURCE = 6;
/** Labels whose key is kept, so a list of titles is not folded again and again. */
const KEPT_KEYS = 20_000;

/** What the last segment of an address is the page of, by the one before it: /cn/actresses/<x>, /models/<x>/. */
const SECTIONS: ReadonlyMap<string, NameKind> = new Map(
  Object.entries({
    person: 'actresses actress actors actor models model cast',
    series: 'series',
    director: 'directors director',
    studio: 'makers maker studios studio',
    genre: 'genres genre tags tag categories category',
  }).flatMap(([kind, words]) => words.split(' ').map((word) => [word, kind as NameKind] as const)),
);
const WORDS = /^[a-z]+(?:-[a-z]+)*$/i;

/** The languages a site may have in its addresses, by that of the interface: the best first, and what the sources are asked for (`Jfox.syncLocale`). */
const SITE_LANGUAGES: Readonly<Record<string, readonly string[]>> = {
  'zh-CN': ['cn', 'zh', 'zh-cn', 'zh-hans', 'chs', 'tw', 'zh-tw', 'zh-hant', 'cht', 'hk'],
  en: ['en', 'en-us', 'us'],
  es: ['es', 'ja', 'jp', 'ja-jp'],
};

/** What an address may have behind `?` that does not tell pages apart: where somebody came from, the order of a list. */
const NOTHING_NEW = /^(?:(?:utm_\w+|ref|lang|sort|page)(?:=.*)?)?$/;

function slugOf(page: string): string {
  return page.slice(page.indexOf('/') + 1);
}

/** Written as in a sentence, a heading or a shout, words are the same; in an id (`aB3x`) each letter counts. */
function plainCase(slug: string): string {
  const words = slug.split(/[^\p{L}\p{N}]+/u);
  return words.every((word) => [word.toLowerCase(), word.toUpperCase(), word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase()].includes(word)) ? slug.toLowerCase() : slug;
}

/**
 * Which page of its source an address is of, the same for every language of the site
 * (/cn/actresses/x, /en/actresses/x). A list, or an address told apart by its query, is `UNKNOWN`.
 */
export function pageOf(kind: NameKind, address: string): string {
  const [path = '', query = ''] = address.split('?', 2);
  const segments = path
    .split('#', 1)[0]!
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  const slug = plainCase(segments.at(-1)?.normalize('NFKC').trim() ?? '');
  if (!slug || query.split('&').some((part) => !NOTHING_NEW.test(part))) return UNKNOWN;
  const section = segments.at(-2)?.toLowerCase();
  if (section !== undefined && SECTIONS.has(section)) return section + '/' + slug;
  // A genre may be given by its word alone: `big-hats` is /genres/big-hats.
  return kind === 'genre' && !address.includes('/') ? 'genres/' + slug : UNKNOWN;
}

/** The language of the site that an address names: `cn` of /cn/actresses/x, '' of /models/x. */
export function languageIn(address: string): string {
  const [path = ''] = address.split(/[?#]/, 1);
  const before = path.split('/').filter(Boolean).slice(0, -2);
  return before.find((segment) => /^[a-z]{2,3}(?:[-_][a-z]{2,4})?$/i.test(segment))?.toLowerCase().replace('_', '-') ?? '';
}

/** The address of a page for an interface language. A page has one in each language of its site, as far as they are known. */
const addressFor = (addresses: ReadonlyMap<string, string>, language: string): string =>
  (SITE_LANGUAGES[language] ?? []).flatMap((site) => addresses.get(site) ?? [])[0] ?? [...addresses.values()].sort(byText)[0]!;

/** The names an address spells: the original one of /en/actresses/<山田花子>, the English one of /cn/genres/big-hats. */
function namesInAddress(kind: NameKind, page: string): string[] {
  const slug = slugOf(page).replace(/\+/g, ' ');
  if (page === UNKNOWN) return [];
  if (CJK.test(slug)) return nameParts(kind, slug);
  if (kind !== 'genre' || !WORDS.test(slug)) return [];
  return [slug.replace(/-/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase())];
}

function kindOfTag(namespace: unknown, address: string): NameKind | null {
  if (namespace === 'actor') return 'person';
  if (namespace === 'series' || namespace === 'director' || namespace === 'studio' || namespace === 'genre') return namespace;
  const page = pageOf('person', address);
  return SECTIONS.get(page.slice(0, page.indexOf('/'))) ?? null;
}

/** How a page is known: the source has just shown it, or it is on file, as one that was there or as one that is gone. */
type Seen = 'now' | 'before' | 'gone';

/** What one work of a source gives as the only person of its title, the only studio, and so on: in characters, in Latin letters, or each of them. */
type Only = Partial<Record<NameKind, readonly string[]>>;

/** Names that belong together, or one alone. */
interface Entity {
  readonly key: string;
  /** As written, the most usual first. */
  readonly names: readonly string[];
  /** Source → the pages to ask, each with its addresses. */
  readonly pages: ReadonlyMap<string, ReadonlyArray<ReadonlyMap<string, string>>>;
}

interface SavedBucket {
  names: Record<string, string>;
  pages: Record<string, Record<string, { addresses: string[]; names: string[]; gone?: true }>>;
  also: Record<string, Record<string, string[]>>;
}

const emptyBucket = (): Bucket => ({ pages: new Map(), also: new Map(), display: new Map(), casts: new Map() });
const byKind = <T>(make: (kind: NameKind) => T) => Object.fromEntries(KINDS.map((kind) => [kind, make(kind)])) as Record<NameKind, T>;
const rec = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(textOf).filter((entry): entry is string => entry !== null) : []);

/** How far a start leaves the numbers of the last one behind. */
const START = 1000;

export class EntityStore {
  private readonly buckets = byKind(emptyBucket);
  /** Title → work of a source → the only person it names, the only studio, and so on. */
  private readonly titles = new Map<string, Map<string, Only>>();
  /** What follows from these: name → who or what it is. */
  private readonly entities = byKind((): ReadonlyMap<string, Entity> => new Map());
  private readonly keys = byKind(() => new Map<string, string>());
  /** Kinds something was added to since their groups were worked out. */
  private readonly stale = new Set<NameKind>();
  private known: readonly NameGroup[] = [];
  private grown = 0;
  private unsaved = false;
  private tempCounter = 0;

  /** `changed` is called whenever names were joined or came apart after the start, possibly many times in a row. */
  constructor(
    private readonly filePath: string,
    private readonly changed: () => void = () => {},
  ) {
    this.load();
  }

  /** Grows whenever names are joined or come apart. */
  get revision(): number {
    return this.grown;
  }

  private load(): void {
    let saved: Record<string, unknown>;
    try {
      saved = rec(JSON.parse(readFileSync(this.filePath, 'utf8')));
    } catch {
      return;
    }
    if (saved.version !== 1 && saved.version !== 2) return;
    for (const kind of KINDS) {
      if (saved.version === 1) this.loadOlder(kind, rec(rec(saved.kinds)[kind]));
      else this.loadKind(kind, rec(rec(saved.kinds)[kind]));
      this.stale.add(kind);
    }
    for (const [title, works] of Object.entries(rec(saved.titles))) {
      for (const [work, only] of Object.entries(rec(works))) {
        for (const kind of KINDS) for (const name of textsOf(rec(only)[kind])) this.say(kind, title, work, foldName(kind, name));
      }
    }
    // More than on file: what is worked out from the same facts may differ between builds, and
    // what was learnt last may not have been written. An open interface has seen those numbers.
    const revision = typeof saved.revision === 'number' && Number.isSafeInteger(saved.revision) && saved.revision >= 0 ? saved.revision : 0;
    this.settle();
    this.grown = revision + START;
    this.unsaved = true;
  }

  private loadKind(kind: NameKind, { names, pages, also }: Record<string, unknown>): void {
    // Folded again: the rules of an older build may have been others.
    const written = rec(names);
    const main = (name: string) => foldName(kind, textOf(written[name]) ?? name);
    for (const label of textsOf(Object.values(written))) this.write(kind, foldName(kind, label), label);
    for (const [source, list] of Object.entries(rec(pages))) {
      for (const { addresses, names: on, gone } of Object.values(rec(list)).map(rec)) {
        for (const address of textsOf(addresses)) for (const name of textsOf(on)) this.see(kind, main(name), source, address, gone === true ? 'gone' : 'before');
      }
    }
    for (const [name, others] of Object.entries(rec(also))) {
      for (const [other, sources] of Object.entries(rec(others))) for (const source of textsOf(sources)) this.mention(kind, main(name), main(other), source);
    }
  }

  /**
   * A file of before the names of pages were compared. It has people as one whose names only
   * read the same in Latin letters, and gives each of their pages the names of all. So of a page
   * with several names in characters only those its address spells are taken over.
   */
  private loadOlder(kind: NameKind, { paths, display }: Record<string, unknown>): void {
    for (const label of textsOf(Object.values(rec(display))).flatMap((entry) => nameParts(kind, entry))) this.write(kind, foldName(kind, label), label);
    const pages = new Map<string, { source: string; address: string; names: Set<string> }>();
    for (const [name, sources] of Object.entries(rec(paths))) {
      for (const [source, addresses] of Object.entries(rec(sources))) {
        for (const address of textsOf([addresses].flat())) {
          const page = pageOf(kind, address);
          const id = source + '\0' + (page === UNKNOWN ? name + address : page);
          const known = pages.get(id) ?? { source, address, names: new Set() };
          known.names.add(foldName(kind, nameParts(kind, name)[0] ?? name));
          pages.set(id, known);
        }
      }
    }
    for (const { source, address, names } of pages.values()) {
      const spelled = namesInAddress(kind, pageOf(kind, address)).map((name) => foldName(kind, name));
      const mixed = kind === 'person' && [...names].filter((name) => CJK.test(name)).length > 1;
      for (const name of [...(mixed ? [] : names), ...spelled]) this.see(kind, name, source, address, 'before');
    }
  }

  private save(): void {
    const kinds = byKind((kind): SavedBucket => {
      const { pages, also, display } = this.buckets[kind];
      return {
        names: Object.fromEntries(display),
        pages: Object.fromEntries(
          [...pages].map(([source, list]) => [
            source,
            Object.fromEntries([...list].map(([page, { addresses, names, gone }]) => [page, { addresses: [...addresses.values()], names: [...names], ...(gone ? { gone } : {}) }])),
          ]),
        ),
        also: Object.fromEntries([...also].map(([name, others]) => [name, Object.fromEntries([...others].map(([other, sources]) => [other, [...sources]]))])),
      };
    });
    // What the sources agree on is read from the stored titles at every start.
    const titles = Object.fromEntries(
      [...this.titles].filter(([, works]) => KINDS.some((kind) => new Set([...works.values()].flatMap((only) => only[kind] ?? [])).size > 1)).map(([title, works]) => [title, Object.fromEntries(works)]),
    );
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const temp = this.filePath + `.tmp-${process.pid}-${++this.tempCounter}`;
      writeFileSync(temp, JSON.stringify({ version: 2, revision: this.grown, kinds, titles }), 'utf8');
      renameSync(temp, this.filePath);
      this.unsaved = false;
    } catch {
      // A full disk, a folder that cannot be written: known to this process, and written with whatever is learnt next.
    }
  }

  /** Works out again who is who where something was added. Returns whether any group is another than before. */
  private settle(): boolean {
    if (this.stale.size === 0) return false;
    for (const kind of this.stale) {
      const titles = [...this.titles.values()].map((works) => [...works].flatMap(([work, only]) => (only[kind] ?? []).map((name) => [work.slice(0, work.indexOf('\0')), name] as const)));
      const entities = new Map<string, Entity>();
      for (const { names, cards } of workOut(kind, this.buckets[kind], titles.filter((said) => said.length > 1))) {
        const entity = this.describe(kind, names, cards);
        for (const name of names) entities.set(name, entity);
      }
      this.entities[kind] = entities;
      this.keys[kind].clear();
    }
    this.stale.clear();
    const before = JSON.stringify(this.known);
    this.known = KINDS.flatMap((kind) =>
      [...new Set(this.entities[kind].values())]
        .filter((entity) => entity.names.length > 1)
        .sort((a, b) => byText(a.key, b.key))
        .map((entity): NameGroup => ({ kind, names: entity.names })),
    );
    if (JSON.stringify(this.known) === before) return false;
    this.grown += 1;
    return true;
  }

  /** The names that most sources use come first, of two alike the one without kana, and last those only seen in brackets. A studio goes by its usual spelling. */
  private describe(kind: NameKind, names: readonly string[], cards: readonly Card[]): Entity {
    const { display } = this.buckets[kind];
    const folded = [...names].sort(byText);
    const sources = new Map<string, Set<string>>();
    for (const { source, names: on } of cards) if (source !== '') for (const name of on) sources.set(name, (sources.get(name) ?? new Set()).add(source));
    const weight = (name: string) => (kind === 'studio' && knownStudio(name) !== null ? Infinity : (sources.get(name)?.size ?? 0));
    const inKana = (name: string) => Number(/[\u3040-\u30ff]/.test(name));
    const usual = folded.map((name) => ({ name, weight: weight(name) })).sort((a, b) => (a.weight === b.weight ? inKana(a.name) - inKana(b.name) || byText(a.name, b.name) : b.weight - a.weight));

    const own = (card: Card) => card.names.filter((name) => folded.includes(name)).length;
    const isKnown = (card: Card) => Number(!card.page.startsWith(UNKNOWN));
    const asked = cards.filter((card) => card.addresses !== null).sort((a, b) => isKnown(b) - isKnown(a) || own(b) - own(a) || byText(a.page, b.page));
    const pages = new Map<string, Array<ReadonlyMap<string, string>>>();
    for (const card of asked) {
      const known = pages.get(card.source);
      // An address that does not say which page it is serves where there is no better one.
      if (!known) pages.set(card.source, [card.addresses!]);
      else if (isKnown(card) && known.length < PAGES_PER_SOURCE) known.push(card.addresses!);
    }
    return { key: groupKey(kind, folded), names: usual.flatMap(({ name }) => display.get(name) ?? []), pages };
  }

  private commit(changed: boolean, persist: boolean): boolean {
    const joined = this.settle();
    if (changed) this.unsaved = true;
    if (persist && this.unsaved) this.save();
    if (joined) this.changed();
    return changed;
  }

  /** Keeps how a name is written: `Hanako Yamada` rather than `HANAKO YAMADA` or `HanakoYamada`. */
  private write(kind: NameKind, name: string, written: string): boolean {
    const { display } = this.buckets[kind];
    const text = (kind === 'studio' ? knownStudio(name) : null) ?? cleanName(written);
    const before = display.get(name);
    if (!name || !text || text === before) return false;
    if (before !== undefined) {
      const rank = (entry: string) => (CJK.test(entry) ? 0 : Number(/\s/.test(entry)) * 2 + Number(entry !== entry.toUpperCase() && entry !== entry.toLowerCase()));
      if (rank(text) < rank(before) || (rank(text) === rank(before) && text > before)) return false;
    }
    display.set(name, text);
    this.stale.add(kind);
    return true;
  }

  /** A name on a page of a source. */
  private see(kind: NameKind, name: string, source: string, address: string, seen: Seen): boolean {
    if (!name || !source || !address) return false;
    const { pages } = this.buckets[kind];
    const list = pages.get(source) ?? new Map<string, Page>();
    pages.set(source, list);
    const page = pageOf(kind, address);
    const id = page === UNKNOWN ? UNKNOWN + name : page;
    const language = languageIn(address);
    const known = list.get(id);
    if (!known) {
      list.set(id, { addresses: new Map([[language, address]]), names: new Set([name]), gone: seen === 'gone' });
      this.stale.add(kind);
      return true;
    }
    const back = known.gone && seen === 'now';
    const before = back ? undefined : known.addresses.get(language);
    // Of several in one language always the same.
    const better = before === undefined || address < before;
    if (known.names.has(name) && !better) return false;
    if (back) {
      known.gone = false;
      known.addresses.clear();
    }
    if (better) known.addresses.set(language, address);
    known.names.add(name);
    this.stale.add(kind);
    return true;
  }

  private mention(kind: NameKind, name: string, other: string, source: string): boolean {
    const { also } = this.buckets[kind];
    if (!name || !other || name === other || isNobody(kind, name) || also.get(name)?.get(other)?.has(source)) return false;
    const others = also.get(name) ?? new Map<string, Set<string>>();
    also.set(name, others.set(other, (others.get(other) ?? new Set<string>()).add(source)));
    this.stale.add(kind);
    return true;
  }

  /** The names in a label: who it is of, and in brackets what else that person is called. */
  private read(kind: NameKind, label: string, source: string): { readonly name: string; readonly changed: boolean } {
    const [main = '', ...others] = nameParts(kind, label);
    const name = foldName(kind, main);
    let changed = this.write(kind, name, main);
    for (const other of others) {
      const folded = foldName(kind, other);
      if (this.write(kind, folded, other)) changed = true;
      if (this.mention(kind, name, folded, source)) changed = true;
    }
    return { name, changed };
  }

  /** A page a source shows under `label`: the name in the label is on it, and those its address spells. */
  private note(kind: NameKind, label: string, source: string, address: string, seen: Seen): boolean {
    const { name, changed } = this.read(kind, label, source);
    let more = this.see(kind, name, source, address, seen);
    for (const spelled of namesInAddress(kind, pageOf(kind, address))) {
      const read = this.read(kind, spelled, source);
      if (this.see(kind, read.name, source, address, seen) || read.changed) more = true;
    }
    return changed || more;
  }

  /** The only name one work of a source gives for its title. It takes the place of an earlier answer, but not of the name in the other script. */
  private say(kind: NameKind, titleId: string, work: string, name: string): boolean {
    const works = this.titles.get(titleId) ?? new Map<string, Only>();
    const before = works.get(work)?.[kind] ?? [];
    if (!name || before.includes(name)) return false;
    works.set(work, { ...works.get(work), [kind]: [...before.filter((other) => CJK.test(other) !== CJK.test(name)), name].sort(byText) });
    this.titles.set(titleId, works);
    this.stale.add(kind);
    return true;
  }

  /**
   * The names one work of a source gives side by side for its title, in each script by itself:
   * one person may stand there in both. Not on file: read from the stored titles at every start.
   * Returns whether the work had named one of them as the only one before.
   */
  private list(kind: NameKind, titleId: string, work: string, names: readonly string[]): boolean {
    const { casts } = this.buckets[kind];
    const works = casts.get(titleId) ?? new Map<string, readonly string[]>();
    let changed = false;
    for (const script of ['characters', 'letters']) {
      const isIn = (name: string) => CJK.test(name) === (script === 'characters');
      const some = names.filter(isIn);
      const cast = some.length > 1 ? some.sort(byText) : [];
      const id = work + '\0' + script;
      if (!some.length || cast.join('\0') === (works.get(id) ?? []).join('\0')) continue;
      this.stale.add(kind);
      if (!cast.length) {
        works.delete(id);
        continue;
      }
      casts.set(titleId, works.set(id, cast));
      const said = this.titles.get(titleId)?.get(work);
      if (!said?.[kind]?.some(isIn)) continue;
      this.titles.get(titleId)!.set(work, { ...said, [kind]: said[kind]!.filter((name) => !isIn(name)) });
      changed = true;
    }
    return changed;
  }

  /** Records pages of the sources' own lists, and saves at most once. */
  recordTaxonomyBatch(entries: ReadonlyArray<{ readonly kind: NameKind; readonly label: string; readonly source: string; readonly category: string }>, persist = true): boolean {
    let changed = false;
    for (const { kind, label, source, category } of entries) {
      if (this.note(kind, label, source, category, 'now')) changed = true;
    }
    return this.commit(changed, persist);
  }

  /** Learns the pages and names in what a source says about one title. */
  absorbWorkDetail(titleId: string, sourceKey: string, payload: unknown, persist = true): boolean {
    return this.commit(this.absorb(titleId, sourceKey, payload, 'now'), persist);
  }

  private absorb(titleId: string, sourceKey: string, payload: unknown, seen: Seen): boolean {
    const data = rec(payload);
    let changed = false;
    const tagged = byKind((): string[] => []);
    for (const entry of Array.isArray(data.tags) ? data.tags : []) {
      const tag = rec(entry);
      const label = textOf(tag.label) ?? textOf(tag.name);
      const address = textOf(rec(tag.filters).category);
      const kind = address && kindOfTag(tag.namespace, address);
      if (!label || !address || !kind) continue;
      if (this.note(kind, label, sourceKey, address, seen)) changed = true;
      tagged[kind].push(label);
    }

    // `authors` may be whoever uploaded the title.
    const cast = textsOf(data.actors);
    const single = (kind: EntityKind, value: unknown) => [kind, textOf(value) === null ? tagged[kind] : [textOf(value)!]] as const;
    const work = sourceKey + '\0' + (textOf(data.workId) ?? textOf(data.id) ?? '');
    for (const [kind, labels] of [['person', cast.length ? cast : tagged.person] as const, single('series', data.series), single('director', data.director), single('studio', data.studio)]) {
      const names = new Set<string>();
      for (const label of labels) {
        const read = this.read(kind, label, sourceKey);
        if (read.changed) changed = true;
        if (read.name) names.add(read.name);
      }
      const [only] = names;
      if (names.size === 1 && !isNobody(kind, only!) && this.say(kind, titleId, work, only!)) changed = true;
      if (this.list(kind, titleId, work, [...names])) changed = true;
    }
    return changed;
  }

  /** A page its source no longer has: it is not asked again until the source shows it once more, but it may be there in another language. The names it told to be one stay so. */
  gone(kind: EntityKind, source: string, category: string): void {
    const pages = this.buckets[kind].pages.get(source);
    const page = pageOf(kind, category);
    let changed = false;
    for (const [id, known] of pages ?? []) {
      const [language] = [...known.addresses].find(([, address]) => address === category) ?? [];
      if (known.gone || (page === UNKNOWN ? language === undefined : id !== page)) continue;
      if (language !== undefined && known.addresses.size > 1) known.addresses.delete(language);
      else known.gone = true;
      changed = true;
    }
    if (changed) this.stale.add(kind);
    this.commit(changed, true);
  }

  /** What a label is about: whoever the name before the brackets is of. */
  private find(kind: NameKind, label: string): Entity | undefined {
    const entities = this.entities[kind];
    return entities.get(foldName(kind, label)) ?? entities.get(foldName(kind, nameParts(kind, label)[0] ?? label));
  }

  /** The same. Where nothing is known of the name before the brackets, one inside them may lead further. */
  private findAny(kind: NameKind, label: string): Entity | undefined {
    const [entity] = [label, ...nameParts(kind, label)].flatMap((name) => this.entities[kind].get(foldName(kind, name)) ?? []);
    return entity;
  }

  /** The pages of `value` at these sources, in their order, for an interface language; the same for every name of it. A source has several when it keeps a page per name. */
  resolveTargets(kind: EntityKind, value: string, sources: readonly SourceInfo[], language = ''): Array<{ source: SourceInfo; category: string }> {
    const pages = this.findAny(kind, value)?.pages;
    return sources.flatMap((source) => (pages?.get(source.key) ?? []).map((addresses) => ({ source, category: addressFor(addresses, language) })));
  }

  /** One key for every name of the same thing; of an unknown name its folded form. */
  keyOf(kind: NameKind, value: string): string {
    const kept = this.keys[kind];
    let key = kept.get(value);
    if (key === undefined) {
      key = (kind === 'genre' ? genreConcept(value) : null) ?? this.find(kind, value)?.key ?? (foldName(kind, nameParts(kind, value)[0] ?? value) || cleanName(value));
      if (kept.size >= KEPT_KEYS) kept.clear();
      kept.set(value, key);
    }
    return key;
  }

  /** Every written name of the same thing, the most usual first. */
  namesOf(kind: NameKind, value: string): readonly string[] {
    const names = this.find(kind, value)?.names ?? [];
    return names.length > 1 ? names : [value];
  }

  /** The name to show in an interface language (`zh-CN`, `en`, `es`). */
  shown(kind: NameKind, value: string, language: string): string {
    const [only, ...more] = kind === 'genre' && genreConcept(value) !== null ? [value] : this.namesOf(kind, value);
    return shownName(kind, more.length ? [only!, ...more] : [(kind === 'studio' ? knownStudio(value) : null) ?? only!], language);
  }

  /** How many names are on file, alone or not. */
  get size(): number {
    return KINDS.reduce((sum, kind) => sum + this.buckets[kind].display.size, 0);
  }

  /** Every name on file, as written, sorted. */
  knownNames(kind: NameKind): string[] {
    return [...new Set(this.buckets[kind].display.values())].sort();
  }

  /** The names that belong together, two or more in each group. */
  groups(): readonly NameGroup[] {
    return this.known;
  }

  /** Learns from the titles whose details were read before. */
  hydrateFromCore(
    titles: { detailedWorks(): Array<{ readonly source: string; readonly workId: string; readonly titleId: string }> },
    core: { catalog: { work(src: string, wid: string): unknown } },
  ): void {
    let changed = false;
    for (const { source, workId, titleId } of titles.detailedWorks()) {
      try {
        const stored = core.catalog.work(source, workId);
        if (stored && this.absorb(titleId, source, stored, 'before')) changed = true;
      } catch {
        // A missing or damaged work teaches nothing; the others still do.
      }
    }
    this.commit(changed, true);
  }
}
