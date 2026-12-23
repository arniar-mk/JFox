// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Which names are one person, series, director, studio or genre, from what the sources said
// (entities.ts collects it). A pure function of these facts: the order they were learnt in
// does not matter.
//
// Joining the wrong names mixes the films of two people; missing a join only shows somebody
// twice. So where the sources leave a doubt, names stay apart.
//
// Pure functions; this module does not import 'electron'.
import { genreConcept, isNobody, type NameKind } from './libs.js';

/** A page of a source. One that is gone is not asked, but what it said still holds. */
export interface Page {
  /** Language of the site → where the page is in it (`languageIn`). */
  readonly addresses: Map<string, string>;
  readonly names: Set<string>;
  gone: boolean;
}

/** Everything the sources said of one kind. A name is known by its folded form (`foldName`). */
export interface Bucket {
  /** Source → which page (`pageOf`) → the page. One whose address does not say which it is stands for each name of its own, as `UNKNOWN` and the name. */
  readonly pages: Map<string, Map<string, Page>>;
  /** Name → the names labels have in brackets behind it → the sources of these labels. */
  readonly also: Map<string, Map<string, Set<string>>>;
  /** Name → as it is best written. */
  readonly display: Map<string, string>;
  /** Title → work of a source, once for each script → the names it gives side by side. */
  readonly casts: Map<string, Map<string, readonly string[]>>;
}

/** One title: which source gave which name as the only one. */
export type Said = ReadonlyArray<readonly [source: string, name: string]>;

/** Names that stand together, in most cases on a page. */
export interface Card {
  /** The source that has the page; empty for the names of one label. */
  readonly source: string;
  /** Which page it is; empty for a name a source has given without one. */
  readonly page: string;
  /** Where to ask, by the language of the site; null when there is nothing to ask. */
  readonly addresses: ReadonlyMap<string, string> | null;
  readonly names: readonly string[];
}

/** What starts the name of a page whose address does not say which one it is. */
export const UNKNOWN = '?';
export const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
export const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** With more names than this on it, a page is not the page of one person. */
const NAMES_PER_PAGE = 8;
/** One title in this many has to say that two names are one: the rest may be mistakes. */
const SHARE_OF_TITLES = 4;
/** A name that titles give to more people than this is no name. */
const PEOPLE_PER_NAME = 2;
const KANA = /^[\u3040-\u30ff]+$/;

const inCharacters = (name: string) => CJK.test(name);

/** 山田百合 and 山田ゆり: what one has in characters, the other has in kana. */
function sameInKana(a: string, b: string): boolean {
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return x !== '' && y !== '' && KANA.test(x) !== KANA.test(y);
}

/** Cards of one person. */
class Cluster {
  readonly cards: Card[];
  readonly names: Set<string>;
  constructor(card: Card) {
    this.cards = [card];
    this.names = new Set(card.names);
  }
  has(test: (name: string) => boolean): boolean {
    return [...this.names].some(test);
  }
}

/** Whether some two of these are as asked. */
const anyTwo = <T>(list: readonly T[], test: (a: T, b: T) => boolean) => list.some((a, index) => list.slice(index + 1).some((b) => test(a, b)));

/**
 * Puts the names together, the surest first:
 *
 * 1. One page of one source is one person, whatever names it shows, and so are the pages of
 *    several sources that show the same name in characters.
 * 2. Other names a label has in brackets are of the person before them.
 * 3. Two names for the only person of one title are one, when enough titles say so: more than
 *    have both side by side.
 * 4. Names that several people may have, in Latin letters or of one word, join pages only
 *    when nothing speaks against it.
 *
 * Two pages of one source are two people, unless a source says itself that they are one: in
 * brackets, or on a page of its own. A name on pages of different people is a name of neither:
 * it stands for itself.
 *
 * Returns who is known, each with their names and with the cards that have pages to ask.
 */
export function workOut(kind: NameKind, { pages, also, display, casts }: Bucket, titles: readonly Said[]): Array<{ readonly names: readonly string[]; readonly cards: readonly Card[] }> {
  const people = kind === 'person' || kind === 'director';
  /** `Hana` may be anybody, `Hanako Yamada` is hardly two people. */
  const isFull = (name: string) => /\S\s+\S/.test(display.get(name) ?? '');
  /** Whether a name says by itself who or what is meant: `山田花子`, not `はな`, which many are called. */
  const isTelling = (name: string) => (kind === 'genre' ? genreConcept(name) !== null : inCharacters(name) && (!people || name.length > (KANA.test(name) ? 4 : 2)));

  const cardsOf = new Map<string, Card[]>();
  const clusterOf = new Map<Card, Cluster>();
  /** Pages of which a source has one for each person. Not so those named after somebody: with two stage names one has two of them. */
  const telling = new Set<Card>();
  const put = (card: Card) => {
    clusterOf.set(card, new Cluster(card));
    for (const name of card.names) cardsOf.set(name, [...(cardsOf.get(name) ?? []), card]);
    return card;
  };
  const clustersOf = (name: string) => [...new Set((cardsOf.get(name) ?? []).map((card) => clusterOf.get(card)!))];
  const conceptsOf = (names: Iterable<string>) => new Set([...names].flatMap((name) => genreConcept(name) ?? []));

  for (const [source, list] of [...pages].sort(([a], [b]) => byText(a, b))) {
    for (const [page, { addresses, names, gone }] of [...list].sort(([a], [b]) => byText(a, b))) {
      const card = { source, page, addresses: gone ? null : addresses };
      const somebody = [...names].filter((name) => !isNobody(kind, name)).sort(byText);
      const mixed = somebody.length > NAMES_PER_PAGE || (kind === 'genre' && conceptsOf(somebody).size > 1);
      if (somebody.length && !mixed) {
        const own = put({ ...card, names: somebody });
        if (!gone && !page.startsWith(UNKNOWN) && !CJK.test(page)) telling.add(own);
      }
      for (const name of names) if (mixed || !somebody.includes(name)) put({ ...card, names: [name] });
    }
  }
  for (const [name, others] of [...also].sort(([a], [b]) => byText(a, b))) {
    // `はな` behind a name says nothing once somebody has a page as `はな`.
    const loose = [...others.keys()].filter((other) => !isTelling(other) && !isNobody(kind, other) && !cardsOf.get(other)?.some((card) => card.source !== '')).sort(byText);
    if (loose.length) put({ source: '', page: '', addresses: null, names: [name, ...loose] });
  }
  for (const [name, others] of also) for (const each of [name, ...others.keys()]) if (!cardsOf.has(each)) put({ source: '', page: '', addresses: null, names: [each] });
  for (const [source, name] of new Map(titles.flat().map((end) => [end.join('\0'), end])).values()) {
    if (!cardsOf.get(name)?.some((card) => card.source === source)) put({ source, page: '', addresses: null, names: [name] });
  }
  const names = [...cardsOf.keys()].sort(byText);

  const merge = (clusters: readonly Cluster[]) => {
    const [into, ...rest] = [...new Set(clusters)];
    for (const cluster of rest) {
      for (const card of cluster.cards) {
        into!.cards.push(card);
        clusterOf.set(card, into!);
      }
      for (const name of cluster.names) into!.names.add(name);
    }
  };
  /** Whether a source has a card of this sort for one and another for the other. */
  const toldApart = (a: Cluster, b: Cluster, sort: (card: Card) => boolean) => {
    const sources = new Set(a.cards.filter(sort).map((card) => card.source));
    return b.cards.some((card) => sources.has(card.source) && sort(card));
  };
  const isTold = (card: Card) => telling.has(card);
  const isPage = (card: Card) => card.addresses !== null && !card.page.startsWith(UNKNOWN);
  /** Whether a source uses one name for this and another for that. A person may go by several, a studio does not: the other is a label of it. */
  const namedApart = (a: Cluster, b: Cluster) =>
    a.cards.some((x) => b.cards.some((y) => x.source !== '' && x.source === y.source && x.names.some((name) => y.names.some((other) => inCharacters(name) === inCharacters(other)))));
  const areTwo = (a: Cluster, b: Cluster) => (people ? toldApart(a, b, isTold) : namedApart(a, b));

  /** Whether two people of one full name in Latin letters are called differently in characters. */
  const calledOtherwise = (a: Cluster, b: Cluster, name: string) => {
    const [x, y] = [a, b].map((cluster) => [...cluster.names].filter((other) => other !== name && inCharacters(other)));
    if (!x!.length || !y!.length || x!.some((other) => y!.includes(other))) return false;
    return !(isFull(name) && x!.some((other) => y!.some((its) => sameInKana(other, its))));
  };
  /** Whether nothing speaks against this name being one person's in all of these. */
  const agree = (name: string, clusters: readonly Cluster[]) => {
    if (kind === 'genre') return conceptsOf(clusters.flatMap((cluster) => [...cluster.names])).size < 2;
    if (isTelling(name)) return !anyTwo(clusters, (a, b) => toldApart(a, b, (card) => isTold(card) || (isPage(card) && card.names.includes(name))));
    return !anyTwo(clusters, (a, b) => toldApart(a, b, isPage) || (people && calledOtherwise(a, b, name)));
  };
  /** Whether a name in characters is the only one on a page here: it is at home there, not mentioned by mistake. */
  const isAtHome = (name: string, { cards }: Cluster) => inCharacters(name) && cards.some((card) => card.names.includes(name) && !card.names.some((other) => other !== name && inCharacters(other)));
  /** A full name in Latin letters is of the one person who has another in characters, if there is one. */
  const isAlso = (name: string, cluster: Cluster) => !inCharacters(name) && isFull(name) && cluster.has(inCharacters);
  /** Whose a name is: one cluster, several that may be one, or none where that is not clear. */
  const whose = (name: string): readonly Cluster[] => {
    let theirs = clustersOf(name);
    for (const likely of [isAtHome, isAlso]) {
      if (agree(name, theirs)) return theirs;
      const own = theirs.filter((cluster) => likely(name, cluster));
      if (own.length) theirs = own;
    }
    return agree(name, theirs) ? theirs : [];
  };

  // Two pages of one source under one name in characters: the site has the person twice, unless each has a name the other lacks.
  for (const name of names.filter((entry) => inCharacters(entry) && isTelling(entry))) {
    const twice = (a: Card, b: Card) => {
      const more = (one: Card, other: Card) => one.names.filter((entry) => !other.names.includes(entry));
      return a.source === b.source && !more(a, b).some(inCharacters) && !more(b, a).some(inCharacters) && !(more(a, b).length && more(b, a).length);
    };
    const cards = cardsOf.get(name)!.filter((card) => card.page !== '');
    cards.forEach((a, index) => cards.slice(index + 1).forEach((b) => twice(a, b) && merge([clusterOf.get(a)!, clusterOf.get(b)!])));
  }
  if (kind === 'genre') {
    const first = new Map<string, string>();
    for (const name of names) {
      const concept = genreConcept(name);
      if (concept === null) continue;
      merge([...clustersOf(first.get(concept) ?? name), ...clustersOf(name)]);
      first.set(concept, name);
    }
  }
  for (const name of names.filter(isTelling)) merge(whose(name));
  // Two names on one page are one person's, though another source has a page for each. But where the source
  // itself has one more page of either, one of its labels is wrong.
  for (const card of [...clusterOf.keys()]) {
    const on = card.names.filter((name) => inCharacters(name) && isTelling(name));
    const isMore = (other: Card) => other !== card && other.source === card.source && other.page !== '';
    if (on.length > 1 && !on.some((name) => cardsOf.get(name)!.some(isMore))) merge(on.flatMap(whose));
  }

  /** Name in brackets → whom which sources say it of. */
  const claims = new Map<string, Array<{ readonly name: string; readonly sources: ReadonlySet<string> }>>();
  for (const [name, others] of also) for (const [other, sources] of others) if (isTelling(other)) claims.set(other, [...(claims.get(other) ?? []), { name, sources }]);
  for (const [other, claimants] of [...claims].sort(([a], [b]) => byText(a, b))) {
    const own = whose(other);
    // A source that has another page for that very name means somebody else by it.
    const another = claimants.some(({ name, sources }) => whose(name).some((a) => own.some((b) => a !== b && toldApart(a, b, (card) => isTold(card) && sources.has(card.source)))));
    const theirs = [...new Set(claimants.flatMap(({ name }) => whose(name)))];
    if (!another && !anyTwo(theirs, (a, b) => toldApart(a, b, isTold))) merge([...theirs, ...own]);
  }

  joinByTitles();

  const weak = names.filter((name) => !isTelling(name));
  for (const name of [...weak.filter(isFull), ...weak.filter((entry) => !isFull(entry))]) merge(whose(name));

  function joinByTitles() {
    /** Whom a source means by a name, where it has only one person of that name. */
    const meant = (source: string, name: string) => {
      const clusters = new Set(cardsOf.get(name)!.flatMap((card) => (card.source === source ? [clusterOf.get(card)!] : [])));
      return clusters.size === 1 ? [...clusters] : [];
    };
    const total = new Map<Cluster, number>();
    const together = new Map<Cluster, Map<Cluster, number>>();
    for (const said of titles) {
      const clusters = [...new Set(said.flatMap(([source, name]) => meant(source, name)))];
      for (const a of clusters) {
        total.set(a, (total.get(a) ?? 0) + 1);
        const others = together.get(a) ?? new Map<Cluster, number>();
        for (const b of clusters) if (b !== a) others.set(b, (others.get(b) ?? 0) + 1);
        together.set(a, others);
      }
    }
    const isVague = (cluster: Cluster) => people && !cluster.has((name) => isTelling(name) || isFull(name));
    const beside = new Map<string, Array<readonly [title: string, names: readonly string[]]>>();
    for (const [title, works] of casts) {
      for (const cast of works.values()) {
        for (const name of cast) {
          const theirs = beside.get(name);
          if (theirs) theirs.push([title, cast]);
          else beside.set(name, [[title, cast]]);
        }
      }
    }
    /** How many titles have both, as two people of one cast. */
    const withBoth = (a: Cluster, b: Cluster) => {
      const found = new Set<string>();
      for (const name of a.names) for (const [title, cast] of beside.get(name) ?? []) if (cast.some((other) => b.names.has(other) && !a.names.has(other))) found.add(title);
      return found.size;
    };
    /** Whether a label has a name of the one in brackets behind a name of the other. */
    const isSaid = (a: Cluster, b: Cluster) => a.has((name) => [...(also.get(name)?.keys() ?? [])].some((other) => b.names.has(other)));
    /** One title may be wrong: where a source has names for both, or one has no name but a word, two have to say it, or a label as well. */
    const fewest = (a: Cluster, b: Cluster) => ((isVague(a) || isVague(b) || toldApart(a, b, (card) => card.source !== '')) && !isSaid(a, b) && !isSaid(b, a) ? 2 : 1);
    const isEnough = (a: Cluster, b: Cluster) => {
      const count = together.get(a)!.get(b)!;
      return count >= Math.max(fewest(a, b), total.get(a)! / SHARE_OF_TITLES) && count > withBoth(a, b);
    };
    /** Whether a name in Latin letters alone, without a page to tell, stands here for two people who are called differently in characters. */
    const isShared = (via: Cluster, a: Cluster, b: Cluster) => people && !via.has(inCharacters) && !via.cards.some(isTold) && [...via.names].some((name) => calledOtherwise(a, b, name));
    /** Those who may be the same as this one. */
    const partners = new Map<Cluster, readonly Cluster[]>();
    for (const [a, others] of together) {
      const likely = [...others.keys()].filter((b) => isEnough(a, b) && isEnough(b, a));
      if (likely.filter((b) => b.has(inCharacters)).length > PEOPLE_PER_NAME) continue;
      // Of two people only the one that far more titles name.
      partners.set(a, likely.filter((b) => !likely.some((c) => c !== b && (areTwo(b, c) || isShared(a, b, c)) && others.get(c)! * 2 > others.get(b)!)));
    }
    const nameOf = (cluster: Cluster) => [...cluster.names].sort(byText)[0]!;
    const pairs = [...partners].flatMap(([a, list]) => list.filter((b) => partners.get(b)?.includes(a) && nameOf(a) < nameOf(b)).map((b) => ({ a, b, count: together.get(a)!.get(b)! })));
    pairs.sort((x, y) => y.count - x.count || byText(nameOf(x.a), nameOf(y.a)) || byText(nameOf(x.b), nameOf(y.b)));
    for (const pair of pairs) {
      const [a, b] = [pair.a, pair.b].map((cluster) => clusterOf.get(cluster.cards[0]!)!);
      if (a !== b && !areTwo(a!, b!) && pair.count > withBoth(a!, b!)) merge([a!, b!]);
    }
  }

  const homes = new Map<Cluster, string[]>();
  const alone: string[] = [];
  for (const name of names) {
    const [home, more] = whose(name);
    if (home && !more) homes.set(home, [...(homes.get(home) ?? []), name]);
    else alone.push(name);
  }
  /** Pages of these names at sources that have none for the person they are: those nobody else is at home on. */
  const spare = (own: readonly string[], cards: readonly Card[]) => {
    const asked = new Set(cards.filter((card) => card.addresses !== null).map((card) => card.source));
    return new Set(own.flatMap((name) => cardsOf.get(name)!).filter((card) => !asked.has(card.source) && !homes.has(clusterOf.get(card)!)));
  };
  return [
    ...[...homes].map(([{ cards }, own]) => ({ names: own, cards: [...cards, ...spare(own, cards)] })),
    ...alone.map((name) => ({ names: [name], cards: cardsOf.get(name)! })),
  ];
}
