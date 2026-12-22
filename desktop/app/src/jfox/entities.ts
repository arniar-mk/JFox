// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Who is who (<userData>/entities.json): the names the sources use for one person, series,
// director, studio or genre, and the pages they keep for them. A search for somebody asks
// those pages instead of searching for words, and finds the same films under every name.
//
// On file is only what was seen: a name on a page of a source, and two names that two
// sources gave the one person of a title. Which names are one follows from that
// (`workOut`). It is worked out anew whenever something was added, always in the same
// order, so it does not depend on the order things were learnt in, and what turns out to
// be wrong comes apart by itself.
//
// Joining the wrong names mixes the films of two people; missing a join only shows
// somebody twice. So where the sources leave a doubt, names stay apart.
//
// Pure Node + fs; does not import 'electron'.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cleanName, foldName, genreConcept, groupKey, nameParts, shownName, type NameGroup, type NameKind } from './libs.js';
import type { SourceInfo } from './permissions.js';
import { knownStudio } from './studios.js';

/** What a source keeps pages of that a search can ask. */
export type EntityKind = Exclude<NameKind, 'genre'>;

const KINDS: readonly NameKind[] = ['person', 'series', 'director', 'studio', 'genre'];
const PEOPLE: ReadonlySet<NameKind> = new Set(['person', 'director']);

/** Pages of one source that are asked for one person. */
const PAGES_PER_SOURCE = 3;
/** Pages of one source that are remembered for one name. */
const PAGES_PER_NAME = 3;
/** With more names than this on it, a page is not the page of one person. */
const NAMES_PER_PAGE = 8;
/** A name that titles link with more people than this, or with more spellings, is no name (`Unknown`). */
const PEOPLE_PER_NAME = 2;
const SPELLINGS_PER_NAME = 4;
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
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
const WORDS = /^[a-z]+(?:-[a-z]+)*$/i;

/** `Hana` may be anybody, `Hanako Yamada` is hardly two people. */
const isFullName = (written = '') => /\S\s+\S/.test(written);

/** A page whose address does not say which one it is. */
const UNKNOWN = '?';

function slugOf(page: string): string {
  return page.slice(page.indexOf('/') + 1);
}

/**
 * Which page of its source an address is of, the same for every language of the site
 * (/cn/actresses/x, /en/actresses/x). A list, or an address told apart by its query, is `UNKNOWN`.
 */
export function pageOf(kind: NameKind, address: string): string {
  const [path = '', query] = address.split('?', 2);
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
  const slug = segments.at(-1)?.normalize('NFKC').trim().toLowerCase();
  if (!slug || query) return UNKNOWN;
  const section = segments.at(-2)?.toLowerCase();
  if (section !== undefined && SECTIONS.has(section)) return section + '/' + slug;
  // A genre may be given by its word alone: `big-hats` is /genres/big-hats.
  return kind === 'genre' && !address.includes('/') ? 'genres/' + slug : UNKNOWN;
}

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

/** Everything seen of one kind. A name is known by its folded form (`foldName`). */
interface Bucket {
  /** Name → source → the pages it was seen on there (`pageOf`), each with its address. */
  readonly seen: Map<string, Map<string, Map<string, string>>>;
  /** Name → as it was first written. */
  readonly display: Map<string, string>;
  /** Names two sources gave the only person of a title, the only studio, and so on. */
  readonly links: Map<string, Set<string>>;
}

interface Group {
  readonly key: string;
  readonly folded: readonly string[];
  /** As written, the most usual first. */
  readonly names: readonly string[];
}

interface SavedBucket {
  /** One address, or several when the name is on several pages of a source. */
  paths: Record<string, Record<string, string | string[]>>;
  display: Record<string, string>;
  aliases: Record<string, string[]>;
}

const emptyBucket = (): Bucket => ({ seen: new Map(), display: new Map(), links: new Map() });
const byKind = <T>(make: (kind: NameKind) => T) => Object.fromEntries(KINDS.map((kind) => [kind, make(kind)])) as Record<NameKind, T>;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const rec = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(textOf).filter((entry): entry is string => entry !== null) : []);

/** The pages of a name at one source. One whose address spells the name is its own; on the others it is only mentioned. */
function pagesAt(kind: NameKind, name: string, pages: ReadonlyMap<string, string>): string[] {
  const all = [...pages.keys()].filter((page) => page !== UNKNOWN).sort(byText);
  if (all.length < 2 || !CJK.test(name)) return all;
  const own = all.filter((page) => foldName(kind, slugOf(page)) === name);
  return own.length ? own : all;
}

/**
 * Which names are one: each name with the set of names it is one with.
 *
 * 1. One page of one source is one person, whatever name it shows. But several people may
 *    share a spelling in Latin letters, and a name on several pages of one source belongs to
 *    several people. Where the pages of such a name lead to different people, it stands for
 *    itself and joins nobody.
 * 2. Two names for the only person of one title are one, unless a source tells them apart by
 *    its pages. Pages named after the person (/actresses/<山田花子>) do not: somebody
 *    with two stage names has two of them.
 */
function workOut(kind: NameKind, bucket: Bucket): Map<string, Set<string>> {
  const pagesOf = new Map<string, string[]>();
  const namesOn = new Map<string, string[]>();
  /** Names on several pages of one source. */
  const several = new Set<string>();
  for (const [name, sources] of [...bucket.seen].sort(([a], [b]) => byText(a, b))) {
    const mine: string[] = [];
    for (const [source, pages] of sources) {
      const here = pagesAt(kind, name, pages);
      if (here.length > 1) several.add(name);
      for (const page of here) mine.push(source + '\0' + page);
    }
    pagesOf.set(name, mine);
    for (const page of mine) {
      const names = namesOn.get(page);
      if (names) names.push(name);
      else namesOn.set(page, [name]);
    }
  }
  const besides = (name: string) =>
    pagesOf.get(name)!.flatMap((page) => {
      const names = namesOn.get(page)!;
      return names.length > NAMES_PER_PAGE ? [] : names.filter((other) => other !== name);
    });

  const groupOf = new Map<string, Set<string>>();
  const group = (name: string) => {
    let mine = groupOf.get(name);
    if (!mine) groupOf.set(name, (mine = new Set([name])));
    return mine;
  };
  const join = (a: string, b: string) => {
    let [into, from] = [group(a), group(b)];
    if (into === from) return;
    if (into.size < from.size) [into, from] = [from, into];
    for (const name of from) {
      into.add(name);
      groupOf.set(name, into);
    }
  };

  /** Whether a name says by itself who or what is meant. */
  const telling = (name: string) => (kind === 'genre' ? genreConcept(name) !== null : !PEOPLE.has(kind) || CJK.test(name));
  const known = (names: Set<string>) => [...names].some(telling);
  const placed = new Set<string>();

  const bySource = (names: Set<string>, counts: (page: string) => boolean) => {
    const pages = new Map<string, Set<string>>();
    for (const page of [...names].flatMap((name) => pagesOf.get(name) ?? []).filter(counts)) {
      const source = page.slice(0, page.indexOf('\0'));
      pages.set(source, (pages.get(source) ?? new Set()).add(page));
    }
    return pages;
  };
  /** Whether a source has different pages for two of these groups. */
  const toldApart = (groups: ReadonlyArray<Set<string>>, counts: (page: string) => boolean) => {
    const pages = groups.map((names) => bySource(names, counts));
    return pages.some((mine, index) =>
      pages.slice(index + 1).some((others) =>
        [...mine].some(([source, set]) => {
          const theirs = others.get(source);
          return theirs !== undefined && ![...theirs].some((page) => set.has(page));
        }),
      ),
    );
  };
  const notNamedAfter = (page: string) => !CJK.test(page);

  const links = [...bucket.links].flatMap(([a, others]) => [...others].filter((b) => a < b).map((b) => [a, b] as const)).sort(([a, b], [c, d]) => byText(a, c) || byText(b, d));
  const followLinks = (usable: (name: string) => boolean) => {
    const pairs = links.filter(([a, b]) => usable(a) && usable(b));
    const partners = new Map<string, Set<Set<string>>>();
    for (const [a, b] of pairs) {
      for (const [name, other] of [[a, b], [b, a]] as const) {
        if (group(other) !== group(name)) partners.set(name, (partners.get(name) ?? new Set()).add(group(other)));
      }
    }
    const unclear = new Set<string>();
    for (const [name, set] of partners) {
      const groups = [...set];
      if (groups.length > SPELLINGS_PER_NAME || groups.filter(known).length > PEOPLE_PER_NAME || toldApart(groups, notNamedAfter)) unclear.add(name);
    }
    for (const [a, b] of pairs) if (!unclear.has(a) && !unclear.has(b) && !toldApart([group(a), group(b)], notNamedAfter)) join(a, b);
  };

  const names = [...pagesOf.keys()];
  const certain = (name: string) => telling(name) && !several.has(name);
  for (const name of names.filter(certain)) {
    for (const other of besides(name)) {
      if (placed.has(other) && (kind !== 'genre' || genreConcept(other) === genreConcept(name))) join(name, other);
    }
    placed.add(name);
  }
  followLinks(certain);
  // Two people of one full name only pages can tell apart.
  const fullName = (name: string) => PEOPLE.has(kind) && !several.has(name) && isFullName(bucket.display.get(name));
  for (const name of names.filter((entry) => !certain(entry))) {
    const others = besides(name).filter((other) => placed.has(other));
    const groups = [...new Set(others.map(group))].filter((other) => several.has(name) || known(other));
    if (groups.length > 1 && (!fullName(name) || toldApart(groups, () => true))) continue;
    for (const other of others) join(name, other);
    placed.add(name);
  }
  followLinks((name) => !pagesOf.has(name) || (placed.has(name) && !several.has(name)));
  return groupOf;
}

export class EntityStore {
  private readonly buckets = byKind(emptyBucket);
  /** What follows from the buckets: name → group, for names that are not alone. */
  private readonly grouped = byKind((): ReadonlyMap<string, Group> => new Map());
  private readonly keys = byKind(() => new Map<string, string>());
  /** Kinds something was added to since their groups were worked out. */
  private readonly stale = new Set<NameKind>();
  /** Who each source names for a title, where it names exactly one. */
  private readonly byTitle = new Map<string, Map<string, Partial<Record<NameKind, string>>>>();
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
    if (saved.version !== 1) return;
    for (const kind of KINDS) {
      const { paths, display, aliases } = rec(rec(saved.kinds)[kind]);
      // Folded again: the rules of an older build may have been others.
      const main = (name: string) => foldName(kind, nameParts(kind, name)[0] ?? name);
      for (const label of Object.values(rec(display)).flatMap((entry) => nameParts(kind, textOf(entry) ?? ''))) this.write(kind, foldName(kind, label), label);
      for (const [name, sources] of Object.entries(rec(paths))) {
        for (const [source, addresses] of Object.entries(rec(sources))) {
          for (const address of textsOf([addresses].flat())) {
            this.see(kind, main(name), source, address);
            for (const spelled of namesInAddress(kind, pageOf(kind, address))) this.name(kind, spelled, source, address);
          }
        }
      }
      for (const [name, others] of Object.entries(rec(aliases))) {
        for (const other of textsOf(others)) this.link(kind, main(name), main(other));
      }
      this.stale.add(kind);
    }
    // One more than on file: what is worked out from the same facts may differ between builds.
    this.grown = typeof saved.revision === 'number' && Number.isSafeInteger(saved.revision) && saved.revision >= 0 ? saved.revision : 0;
    this.settle();
    this.grown += 1;
    this.unsaved = true;
  }

  private save(): void {
    const kinds = byKind((kind): SavedBucket => {
      const { seen, display, links } = this.buckets[kind];
      return {
        paths: Object.fromEntries(
          [...seen].map(([name, sources]) => [
            name,
            Object.fromEntries([...sources].map(([source, pages]) => [source, pages.size === 1 ? [...pages.values()][0]! : [...pages.values()]])),
          ]),
        ),
        display: Object.fromEntries(display),
        aliases: Object.fromEntries([...links].map(([name, others]) => [name, [...others]])),
      };
    });
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temp = this.filePath + `.tmp-${process.pid}-${++this.tempCounter}`;
    writeFileSync(temp, JSON.stringify({ version: 1, revision: this.grown, kinds }), 'utf8');
    renameSync(temp, this.filePath);
    this.unsaved = false;
  }

  /** Works out the groups again where something was added. Returns whether any is another than before. */
  private settle(): boolean {
    if (this.stale.size === 0) return false;
    for (const kind of this.stale) {
      const groups = new Map<Set<string>, Group>();
      const grouped = new Map<string, Group>();
      for (const [name, set] of workOut(kind, this.buckets[kind])) {
        if (set.size < 2) continue;
        let group = groups.get(set);
        if (!group) groups.set(set, (group = this.describe(kind, set)));
        grouped.set(name, group);
      }
      this.grouped[kind] = grouped;
      this.keys[kind].clear();
    }
    this.stale.clear();
    const before = JSON.stringify(this.known);
    this.known = KINDS.flatMap((kind) =>
      [...new Set(this.grouped[kind].values())]
        .filter((group) => group.names.length > 1)
        .sort((a, b) => byText(a.key, b.key))
        .map((group): NameGroup => ({ kind, names: group.names })),
    );
    if (JSON.stringify(this.known) === before) return false;
    this.grown += 1;
    return true;
  }

  /** The names of a group, those that most sources use first. A studio goes by its usual spelling. */
  private describe(kind: NameKind, set: ReadonlySet<string>): Group {
    const { seen, display } = this.buckets[kind];
    const folded = [...set].sort(byText);
    const weight = (name: string) => (kind === 'studio' && knownStudio(name) !== null ? Infinity : (seen.get(name)?.size ?? 0));
    const usual = folded.map((name) => ({ name, weight: weight(name) })).sort((a, b) => (a.weight === b.weight ? byText(a.name, b.name) : b.weight - a.weight));
    return { key: groupKey(kind, folded), folded, names: usual.flatMap(({ name }) => display.get(name) ?? []) };
  }

  private commit(changed: boolean, persist: boolean): boolean {
    const joined = this.settle();
    if (changed && persist) this.save();
    else if (changed) this.unsaved = true;
    if (joined) this.changed();
    return changed;
  }

  private write(kind: NameKind, name: string, written: string): boolean {
    const { display } = this.buckets[kind];
    if (!name || display.has(name)) return false;
    display.set(name, (kind === 'studio' ? knownStudio(name) : null) ?? cleanName(written));
    this.stale.add(kind);
    return true;
  }

  private see(kind: NameKind, name: string, source: string, address: string): boolean {
    if (!name || !source || !address) return false;
    const { seen } = this.buckets[kind];
    const page = pageOf(kind, address);
    const pages = seen.get(name)?.get(source);
    if (pages?.get(page) === address) return false;
    if (pages?.has(page)) {
      // The same page in another language, or by a newer address.
      pages.set(page, address);
      return true;
    }
    if (pages && pages.size >= PAGES_PER_NAME) return false;
    if (pages) pages.set(page, address);
    else seen.set(name, (seen.get(name) ?? new Map<string, Map<string, string>>()).set(source, new Map([[page, address]])));
    this.stale.add(kind);
    return true;
  }

  private name(kind: NameKind, written: string, source: string, address: string): boolean {
    const name = foldName(kind, written);
    const wrote = this.write(kind, name, written);
    return this.see(kind, name, source, address) || wrote;
  }

  private link(kind: NameKind, a: string, b: string): boolean {
    const { links } = this.buckets[kind];
    if (!a || !b || a === b || links.get(a)?.has(b)) return false;
    links.set(a, (links.get(a) ?? new Set()).add(b));
    links.set(b, (links.get(b) ?? new Set()).add(a));
    this.stale.add(kind);
    return true;
  }

  /** A page a source shows under `label`: all names in the label are on it, and those its address spells. */
  private note(kind: NameKind, label: string, source: string, address: string, aliases: readonly string[] = []): boolean {
    let changed = false;
    for (const name of [...[label, ...aliases].flatMap((entry) => nameParts(kind, entry)), ...namesInAddress(kind, pageOf(kind, address))]) {
      if (this.name(kind, name, source, address)) changed = true;
    }
    return changed;
  }

  /** Records pages of the sources' own lists, and saves at most once. */
  recordTaxonomyBatch(
    entries: ReadonlyArray<{
      readonly kind: NameKind;
      readonly label: string;
      readonly source: string;
      readonly category: string;
      readonly aliases?: readonly string[];
    }>,
    persist = true,
  ): boolean {
    let changed = false;
    for (const { kind, label, source, category, aliases } of entries) {
      if (this.note(kind, label, source, category, aliases)) changed = true;
    }
    return this.commit(changed, persist);
  }

  /** Learns the pages and names in what a source says about one title. */
  absorbWorkDetail(titleId: string, sourceKey: string, payload: unknown, persist = true): boolean {
    return this.commit(this.absorb(titleId, sourceKey, payload), persist);
  }

  private absorb(titleId: string, sourceKey: string, payload: unknown): boolean {
    const data = rec(payload);
    let changed = false;
    const tagged = byKind((): string[] => []);
    for (const entry of Array.isArray(data.tags) ? data.tags : []) {
      const tag = rec(entry);
      const label = textOf(tag.label) ?? textOf(tag.name);
      const address = textOf(rec(tag.filters).category);
      const kind = address && kindOfTag(tag.namespace, address);
      if (!label || !address || !kind) continue;
      if (this.note(kind, label, sourceKey, address)) changed = true;
      tagged[kind].push(label);
    }

    const cast = [data.actors, data.authors].map(textsOf).find((names) => names.length > 0) ?? tagged.person;
    const single = (kind: EntityKind, value: unknown) => [kind, textOf(value) === null ? tagged[kind] : [textOf(value)!]] as const;
    const mine: Partial<Record<NameKind, string>> = {};
    for (const [kind, labels] of [['person', cast] as const, single('series', data.series), single('director', data.director), single('studio', data.studio)]) {
      const names = new Map(labels.flatMap((label) => nameParts(kind, label).slice(0, 1)).map((name) => [foldName(kind, name), name]));
      names.delete('');
      if (names.size === 1) mine[kind] = [...names.values()][0]!;
    }
    let bySource = this.byTitle.get(titleId);
    if (!bySource) this.byTitle.set(titleId, (bySource = new Map()));
    bySource.set(sourceKey, mine);
    for (const [source, theirs] of bySource) {
      if (source === sourceKey) continue;
      for (const kind of KINDS) {
        const [a, b] = [mine[kind], theirs[kind]];
        if (a === undefined || b === undefined) continue;
        if (this.link(kind, foldName(kind, a), foldName(kind, b))) changed = true;
        for (const name of [a, b]) if (this.write(kind, foldName(kind, name), name)) changed = true;
      }
    }
    return changed;
  }

  /** Forgets a page its source no longer has. The names it told to be one stay so. */
  gone(kind: EntityKind, source: string, category: string): void {
    const { seen, display } = this.buckets[kind];
    const page = pageOf(kind, category);
    const onlyHere: string[] = [];
    let changed = false;
    for (const [name, sources] of seen) {
      const pages = sources.get(source);
      if (!pages || (page === UNKNOWN ? pages.get(page) !== category : !pages.has(page))) continue;
      pages.delete(page);
      changed = true;
      if (pages.size > 0) continue;
      sources.delete(source);
      if (page !== UNKNOWN && (!PEOPLE.has(kind) || CJK.test(name) || isFullName(display.get(name)))) onlyHere.push(name);
    }
    if (onlyHere.length <= NAMES_PER_PAGE) onlyHere.slice(1).forEach((name, index) => this.link(kind, onlyHere[index]!, name));
    if (changed) this.stale.add(kind);
    this.commit(changed, true);
  }

  /** The group a label belongs to: that of the name before the brackets. */
  private find(kind: NameKind, label: string): Group | undefined {
    const grouped = this.grouped[kind];
    return grouped.get(foldName(kind, label)) ?? grouped.get(foldName(kind, nameParts(kind, label)[0] ?? label));
  }

  /** Folded names of the same thing. Where nothing is known of the name before the brackets, one inside them may lead further. */
  private foldedNames(kind: NameKind, label: string): readonly string[] {
    const own = [label, ...nameParts(kind, label)].map((name) => foldName(kind, name)).filter(Boolean);
    for (const name of own) {
      const group = this.grouped[kind].get(name);
      if (group || this.buckets[kind].seen.has(name)) return group?.folded ?? [name];
    }
    return own.slice(1, 2);
  }

  /** The pages of `value` at these sources, in their order; the same for every name of it. A source has several when it keeps a page per name. */
  resolveTargets(kind: EntityKind, value: string, sources: readonly SourceInfo[]): Array<{ source: SourceInfo; category: string }> {
    const { seen } = this.buckets[kind];
    const names = this.foldedNames(kind, value);
    return sources.flatMap((source) => {
      const addresses = new Map<string, string>();
      for (const name of names) {
        const pages = seen.get(name)?.get(source.key);
        if (!pages) continue;
        const all = pagesAt(kind, name, pages);
        // Of several pages, those another name of this person is on too: the rest are somebody else's of the same name.
        const shared = all.length < 2 ? all : all.filter((page) => names.some((other) => other !== name && seen.get(other)?.get(source.key)?.has(page)));
        for (const page of shared.length ? shared : all.length ? all : [UNKNOWN]) {
          const address = pages.get(page)!;
          const id = page === UNKNOWN ? address : page;
          if (!addresses.has(id) || address < addresses.get(id)!) addresses.set(id, address);
        }
      }
      return [...addresses]
        .sort(([a], [b]) => byText(a, b))
        .slice(0, PAGES_PER_SOURCE)
        .map(([, category]) => ({ source, category }));
    });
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

  /** Folded names of the same thing, its own included. */
  aliasesOf(kind: NameKind, value: string): Set<string> {
    return new Set([...this.foldedNames(kind, value), ...nameParts(kind, value).map((name) => foldName(kind, name))].filter(Boolean));
  }

  /** Every written name of the same thing, the most usual first. */
  namesOf(kind: NameKind, value: string): readonly string[] {
    return this.find(kind, value)?.names ?? [value];
  }

  /** The name to show in an interface language (`zh-CN`, `en`, `es`). */
  shown(kind: NameKind, value: string, language: string): string {
    const usual = kind === 'studio' ? knownStudio(value) : null;
    // The table may have several labels for one genre: this one's own comes first.
    return shownName(kind, kind === 'genre' && genreConcept(value) !== null ? [value] : [...(this.find(kind, value)?.names ?? [usual ?? value])], language);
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
        if (stored && this.absorb(titleId, source, stored)) changed = true;
      } catch {
        // A missing or damaged work teaches nothing; the others still do.
      }
    }
    this.commit(changed || this.unsaved, true);
  }
}
