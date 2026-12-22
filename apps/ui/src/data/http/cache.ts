import type { Recommender } from '@jfox/recommend';
import type { Vocabulary } from '../interpret';
import { recommenderCache } from '../recommend';
import type { ContentKind } from '../types';
import type { FeaturesResponse, TitleFeaturesWire, VocabularyResponse } from './wire';

/*
 * What HttpApi keeps of the backend's catalogue between calls, per content
 * kind and by revision: the features pool (R2, merged from its deltas) with
 * the one recommender built over it, and the names requests are read with
 * (R3). An answer older than what is held is ignored, so two requests that
 * cross never put an older pool back.
 */

interface Pool {
  readonly revision: number;
  readonly titles: ReadonlyMap<string, TitleFeaturesWire>;
  /** A fresh cache per revision: `recommenderCache` knows a set of titles by its key alone, so it is never kept across revisions. */
  readonly recommenders: ReturnType<typeof recommenderCache>;
  built: boolean;
}

export class FeaturesPools {
  readonly #pools = new Map<ContentKind, Pool>();

  /** The revision to ask for changes since (`since`), or `null` when nothing is held for the kind. */
  since(kind: ContentKind): number | null {
    return this.#pools.get(kind)?.revision ?? null;
  }

  /** Takes an R2 answer for `kind`: the whole pool, what changed, or nothing new. */
  apply(kind: ContentKind, answer: FeaturesResponse): void {
    const held = this.#pools.get(kind);
    if (held && answer.revision < held.revision) return;
    switch (answer.mode) {
      case 'unchanged':
        return;
      case 'full':
        this.#set(kind, answer.revision, new Map(answer.titles.map((title) => [title.id, title])));
        return;
      case 'changes': {
        const titles = new Map(held?.titles);
        for (const id of answer.removed) titles.delete(id);
        for (const title of answer.upserted) titles.set(title.id, title);
        this.#set(kind, answer.revision, titles);
        return;
      }
    }
  }

  #set(kind: ContentKind, revision: number, titles: ReadonlyMap<string, TitleFeaturesWire>): void {
    this.#pools.set(kind, { revision, titles, recommenders: recommenderCache(), built: false });
  }

  /** The titles of the pool, in no particular order. */
  titles(kind: ContentKind): readonly TitleFeaturesWire[] {
    return [...(this.#pools.get(kind)?.titles.values() ?? [])];
  }

  has(kind: ContentKind, id: string): boolean {
    return this.#pools.get(kind)?.titles.has(id) ?? false;
  }

  /** The recommender over the pool held for `kind`, built the first time it is asked for at this revision. */
  recommender(kind: ContentKind): Recommender {
    const pool = this.#pools.get(kind);
    // Nothing held yet: a recommender over nothing, not kept.
    if (!pool) return recommenderCache()(kind, () => []);
    const { titles } = pool;
    pool.built = true;
    return pool.recommenders(kind, () => [...titles.values()]);
  }

  /** How many recommenders are held: at most one per kind, the one of the kind's current revision. */
  heldRecommenders(): number {
    return [...this.#pools.values()].filter((pool) => pool.built).length;
  }
}

/** The names of one kind's pool, as R3 last gave them. */
interface Names {
  readonly revision: number;
  readonly vocabulary: Vocabulary;
}

export class VocabularyCache {
  readonly #names = new Map<ContentKind, Names>();

  since(kind: ContentKind): number | null {
    return this.#names.get(kind)?.revision ?? null;
  }

  /** Takes an R3 answer for `kind`. */
  apply(kind: ContentKind, answer: VocabularyResponse): void {
    const held = this.#names.get(kind);
    if (answer.unchanged || (held && answer.revision < held.revision)) return;
    const { people, series, directors, studios, genres, codeLabels, kinds } = answer;
    this.#names.set(kind, {
      revision: answer.revision,
      vocabulary: { people, series, directors, studios, genres, codeLabels, kinds },
    });
  }

  /**
   * The names of every kind in `kinds`, merged, with `kinds` as the kinds on
   * offer; and a key that changes whenever one of their revisions does.
   */
  merged(kinds: readonly ContentKind[]): { readonly key: string; readonly vocabulary: Vocabulary } {
    const held = kinds.flatMap((kind) => this.#names.get(kind) ?? []);
    const union = (pick: (vocabulary: Vocabulary) => readonly string[]) => [
      ...new Set(held.flatMap((names) => pick(names.vocabulary))),
    ];
    return {
      key: kinds.map((kind) => `${kind}:${this.#names.get(kind)?.revision ?? '-'}`).join(','),
      vocabulary: {
        people: union((v) => v.people),
        series: union((v) => v.series),
        directors: union((v) => v.directors),
        studios: union((v) => v.studios),
        genres: union((v) => v.genres),
        codeLabels: union((v) => v.codeLabels),
        kinds,
      },
    };
  }
}
