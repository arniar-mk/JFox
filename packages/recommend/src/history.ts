/*
 * From a watch history to the three lists the recommender takes. "Abandoned"
 * is not something a player records: it is read off a title that was started,
 * left early and then not touched for a long time.
 */

/** Where the user is in one film or one episode. */
export interface WatchEntry {
  readonly titleId: string;
  readonly positionMs: number;
  readonly durationMs: number;
  /** Watched to the end. */
  readonly completed: boolean;
  /** When it was last watched, epoch ms. */
  readonly updatedAt: number;
}

export interface WatchLists {
  /** Titles of which something was watched to the end. */
  readonly finished: string[];
  /** Titles started and, as far as can be told, still being watched. */
  readonly inProgress: string[];
  /** Titles started, left early and not returned to. */
  readonly abandoned: string[];
}

export interface ClassifyOptions {
  /** Untouched for this long, a started title is no longer being watched. Default `ABANDONED_AFTER_MS`. */
  readonly abandonedAfterMs?: number;
  /** Left before this share of its length, it was abandoned. Default `ABANDONED_BELOW_SHARE`. */
  readonly abandonedBelowShare?: number;
  /** Left before this much was watched, it was only glanced at. Default `GLANCE_BELOW_MS`. */
  readonly glanceBelowMs?: number;
}

/** Thirty days without returning. */
export const ABANDONED_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** Less than half watched. */
export const ABANDONED_BELOW_SHARE = 0.5;
/** Less than two minutes watched: opened, not tried. */
export const GLANCE_BELOW_MS = 2 * 60 * 1000;

const number = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;

/**
 * Sorts a watch history into finished, in progress and abandoned titles.
 * Several entries of one title (the episodes of an episodic work) are judged
 * together:
 *
 * - finished: any of them was watched to the end;
 * - otherwise the one watched last decides. Touched within
 *   `abandonedAfterMs` of `now`: in progress. Older, with less than
 *   `glanceBelowMs` watched: a glance, which is forgotten (in no list, so the
 *   title can be recommended again). Older, left before
 *   `abandonedBelowShare` of its length: abandoned. Older, left later than
 *   that: still in progress, because most of it was watched and stopping near
 *   the end says nothing against it.
 *
 * `now` is epoch ms: the caller owns the clock. Each list is in the order
 * the titles first appear in `entries`.
 */
export function classifyHistory(entries: Iterable<WatchEntry>, now: number, options: ClassifyOptions = {}): WatchLists {
  const after = number(options.abandonedAfterMs, ABANDONED_AFTER_MS);
  const belowShare = number(options.abandonedBelowShare, ABANDONED_BELOW_SHARE);
  const glance = number(options.glanceBelowMs, GLANCE_BELOW_MS);

  /** Per title: whether anything was finished, and the entry watched last. */
  const titles = new Map<string, { finished: boolean; last: WatchEntry }>();
  for (const entry of entries) {
    if (entry == null || typeof entry.titleId !== 'string') continue;
    const known = titles.get(entry.titleId);
    if (!known) {
      titles.set(entry.titleId, { finished: entry.completed === true, last: entry });
      continue;
    }
    if (entry.completed === true) known.finished = true;
    const newer =
      number(entry.updatedAt, 0) - number(known.last.updatedAt, 0) ||
      number(entry.positionMs, 0) - number(known.last.positionMs, 0);
    if (newer > 0) known.last = entry;
  }

  const lists: WatchLists = { finished: [], inProgress: [], abandoned: [] };
  for (const [titleId, { finished, last }] of titles) {
    if (finished) {
      lists.finished.push(titleId);
      continue;
    }
    const position = number(last.positionMs, 0);
    const duration = number(last.durationMs, 0);
    const stale = now - number(last.updatedAt, 0) >= after;
    if (!stale) lists.inProgress.push(titleId);
    else if (position < glance) continue;
    else if (duration > 0 && position / duration < belowShare) lists.abandoned.push(titleId);
    else lists.inProgress.push(titleId);
  }
  return lists;
}
