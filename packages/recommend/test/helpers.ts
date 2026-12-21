import type { Signals, TitleFeatures } from '../src/index';

/*
 * Invented catalogues and invented viewers, from a seed. No dependency, no
 * clock, no Math.random: the same seed is the same catalogue on every run.
 * Every name is a placeholder (演员012, 系列007, 片商03) and every genre is
 * an everyday word.
 */

export interface Rng {
  /** A number in [0, 1). */
  next(): number;
  /** A whole number in [0, n). */
  int(n: number): number;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** A shuffled copy. */
  shuffle<T>(items: readonly T[]): T[];
  /** `count` different items, in random order. */
  sample<T>(items: readonly T[], count: number): T[];
}

/** mulberry32: small, fast and good enough to invent test data. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const shuffle = <T>(items: readonly T[]) => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  return {
    next,
    int,
    chance: (p) => next() < p,
    pick: (items) => items[int(items.length)]!,
    shuffle,
    sample: (items, count) => shuffle(items).slice(0, Math.max(0, count)),
  };
}

export const GENRES: readonly string[] = [
  '剧情',
  '夜晚',
  '都市',
  '旅行',
  '职场',
  '日常',
  '悬疑',
  '喜剧',
  '家庭',
  '夏天',
  '冬天',
  '海边',
  '山间',
  '料理',
  '音乐',
  '重逢',
  '邻居',
  '书房',
  '温泉',
  '公路',
  '校园',
  '运动',
  '节日',
  '雨天',
];

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** Picks an index with the early ones far more likely than the late ones, as with performers and genres. */
function skewed(rng: Rng, count: number): number {
  return Math.min(count - 1, Math.floor(count * rng.next() ** 2.2));
}

export interface Catalogue {
  readonly titles: TitleFeatures[];
  readonly byId: ReadonlyMap<string, TitleFeatures>;
  /** A popularity ranking of about a fifth of the catalogue, most popular first. */
  readonly popularity: string[];
  readonly people: readonly string[];
  readonly seriesNames: readonly string[];
}

/**
 * A catalogue with the structure real ones have: a series belongs to a studio,
 * keeps a director and a lead and stays within two genres; a few performers
 * are in a great many titles and most in a handful; some titles have no
 * series, and a few have no metadata at all.
 */
export function makeCatalogue(seed: number, size: number): Catalogue {
  const rng = createRng(seed);
  const studios = Array.from({ length: Math.max(3, Math.round(size / 80)) }, (_, i) => `片商${pad(i + 1, 2)}`);
  const directors = Array.from({ length: Math.max(4, Math.round(size / 25)) }, (_, i) => `导演${pad(i + 1, 3)}`);
  const people = Array.from({ length: Math.max(8, Math.round(size / 12)) }, (_, i) => `演员${pad(i + 1, 3)}`);
  const series = Array.from({ length: Math.max(3, Math.round(size / 14)) }, (_, i) => ({
    name: `系列${pad(i + 1, 3)}`,
    studio: rng.pick(studios),
    director: rng.pick(directors),
    lead: people[skewed(rng, people.length)]!,
    genres: rng.sample(GENRES, 2),
  }));

  const titles: TitleFeatures[] = [];
  for (let n = 1; n <= size; n++) {
    const id = `JFX-${pad(n, 4)}`;
    const roll = rng.next();
    if (roll < 0.03) {
      // Nothing is known of it.
      titles.push({ id });
      continue;
    }
    if (roll < 0.07) {
      // Only its genres are known.
      titles.push({ id, cast: [], series: null, studio: null, director: null, genres: rng.sample(GENRES, 2) });
      continue;
    }
    const own = rng.chance(0.45) ? rng.pick(series) : null;
    const cast = new Set<string>();
    if (own && rng.chance(0.85)) cast.add(own.lead);
    const more = 1 + rng.int(3) - cast.size;
    for (let k = 0; k < more; k++) cast.add(people[skewed(rng, people.length)]!);
    const genres = new Set<string>(own ? own.genres : []);
    const extra = 1 + rng.int(3);
    for (let k = 0; k < extra; k++) genres.add(GENRES[skewed(rng, GENRES.length)]!);
    titles.push({
      id,
      cast: [...cast],
      series: own ? own.name : null,
      studio: own ? own.studio : rng.pick(studios),
      director: own && rng.chance(0.8) ? own.director : rng.pick(directors),
      genres: [...genres],
    });
  }

  const order = rng.shuffle(titles);
  return {
    titles: order,
    byId: new Map(order.map((title) => [title.id, title])),
    popularity: rng.sample(order, Math.max(10, Math.round(size / 5))).map((title) => title.id),
    people,
    seriesNames: series.map((s) => s.name),
  };
}

/** Signals as a device might hold them after some use: a little of everything, some of it contradictory. */
export function makeSignals(seed: number, catalogue: Catalogue, scale = 1): Required<Signals> {
  const rng = createRng(seed);
  const ids = catalogue.titles.map((title) => title.id);
  const take = (most: number) => rng.sample(ids, rng.int(Math.round(most * scale) + 1));
  return {
    favourites: take(8),
    finished: take(20),
    abandoned: take(5),
    inProgress: take(3),
    hidden: take(4),
    follows: [
      ...rng.sample(catalogue.people, rng.int(4)).map((name) => ({ kind: 'person' as const, name })),
      ...rng.sample(catalogue.seriesNames, rng.int(3)).map((name) => ({ kind: 'series' as const, name })),
    ],
  };
}

/** Every id the rules keep out of a list. */
export function excludedIds(signals: Signals): Set<string> {
  return new Set([
    ...(signals.favourites ?? []),
    ...(signals.finished ?? []),
    ...(signals.abandoned ?? []),
    ...(signals.inProgress ?? []),
    ...(signals.hidden ?? []),
  ]);
}

export interface Viewer {
  readonly signals: Required<Signals>;
  /** The titles this viewer would enjoy and has not seen: what a good list contains. */
  readonly wanted: ReadonlySet<string>;
}

/**
 * A viewer with a taste nobody tells the recommender: a few performers, a
 * series or two and some genres they like, and a genre they avoid. They have
 * saved or finished a handful of the titles that fit, follow one of the
 * performers, and left or hid a few titles of the genre they avoid.
 */
export function makeViewer(seed: number, catalogue: Catalogue, known = 9): Viewer {
  const rng = createRng(seed);
  const lovedPeople = new Set(rng.sample(catalogue.people.slice(0, Math.ceil(catalogue.people.length / 3)), 3));
  const lovedSeries = new Set(rng.sample(catalogue.seriesNames, 2));
  const [avoided, ...liked] = rng.sample(GENRES, 4);
  const likedGenres = new Set(liked);

  const appeal = (title: TitleFeatures) => {
    let sum = 0;
    if (title.series && lovedSeries.has(title.series)) sum += 2;
    for (const name of title.cast ?? []) if (lovedPeople.has(name)) sum += 1.5;
    for (const genre of title.genres ?? []) {
      if (likedGenres.has(genre)) sum += 0.5;
      if (genre === avoided) sum -= 1.5;
    }
    return sum;
  };

  const fits = catalogue.titles.filter((title) => appeal(title) >= 1.5).map((title) => title.id);
  const misses = catalogue.titles.filter((title) => appeal(title) < 0).map((title) => title.id);
  const seen = rng.sample(fits, Math.min(known, Math.floor(fits.length / 2)));
  const cut = Math.ceil(seen.length / 3);
  const turnedOff = rng.sample(misses, 5);
  const signals: Required<Signals> = {
    favourites: seen.slice(0, cut),
    finished: seen.slice(cut),
    abandoned: turnedOff.slice(0, 3),
    hidden: turnedOff.slice(3),
    inProgress: [],
    follows: [{ kind: 'person', name: rng.pick([...lovedPeople]) }],
  };
  const seenIds = new Set(seen);
  return { signals, wanted: new Set(fits.filter((id) => !seenIds.has(id))) };
}

/** The share of the first `k` ids that the viewer wanted. */
export function precisionAt(ids: readonly string[], wanted: ReadonlySet<string>, k: number): number {
  let hits = 0;
  for (const id of ids.slice(0, k)) if (wanted.has(id)) hits++;
  return hits / k;
}

declare const performance: { now(): number };

/** Milliseconds one call takes: the best and the median of `runs`, after a warm-up. */
export function measure(run: () => void, runs = 15): { best: number; median: number } {
  for (let i = 0; i < 3; i++) run();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const from = performance.now();
    run();
    times.push(performance.now() - from);
  }
  times.sort((a, b) => a - b);
  return { best: times[0]!, median: times[Math.floor(times.length / 2)]! };
}

/** Milliseconds one call takes, measured once, with no warm-up. */
export function once(run: () => void): number {
  const from = performance.now();
  run();
  return performance.now() - from;
}

/** Per title, how many different features it has; and how many different features there are in all. */
export function shape(titles: readonly TitleFeatures[]): { perTitle: number; names: number } {
  const names = new Set<string>();
  let features = 0;
  for (const title of titles) {
    const own = new Set<string>();
    if (title.series) own.add(`series:${title.series}`);
    for (const name of title.cast ?? []) own.add(`person:${name}`);
    if (title.director) own.add(`director:${title.director}`);
    if (title.studio) own.add(`studio:${title.studio}`);
    for (const name of title.genres ?? []) own.add(`genre:${name}`);
    features += own.size;
    for (const key of own) names.add(key);
  }
  return { perTitle: titles.length > 0 ? features / titles.length : 0, names: names.size };
}

declare const process: { readonly env: Readonly<Record<string, string | undefined>> } | undefined;
declare const console: { log(...args: unknown[]): void };

/**
 * Prints measured numbers when the environment has `JFOX_MEASURE=1`, and
 * nothing otherwise. The tables in the README are this output.
 */
export function report(title: string, rows: ReadonlyArray<Readonly<Record<string, string | number>>>): void {
  if (typeof process === 'undefined' || !process.env.JFOX_MEASURE) return;
  console.log(`\n${title}`);
  for (const row of rows) {
    console.log(
      Object.entries(row)
        .map(([name, value]) => `${name}: ${typeof value === 'number' ? value.toFixed(2) : value}`)
        .join('  |  '),
    );
  }
}
