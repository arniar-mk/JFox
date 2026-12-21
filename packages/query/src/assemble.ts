import { filterKey, findConflicts } from './conflicts';
import type { Assumption, Filter, Interpretation, Span, Token } from './types';

/*
 * The last step of every interpreter: put the pieces in the order of the
 * request, drop a condition said twice, and look for contradictions.
 */

/** A token on its way out, with the part of its span that nobody understood (`rest`), if any. */
export interface Draft {
  readonly filter: Filter;
  readonly negated: boolean;
  readonly span: Span;
  readonly source: string;
  readonly alternatives?: readonly Filter[];
  readonly assumed?: Assumption;
  readonly rest?: Span;
}

/** Sorted, with overlapping spans joined, and touching ones too unless `touching` is false. */
export function mergeSpans(spans: readonly Span[], touching = true): Span[] {
  const sorted = [...spans].filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && (start < last[1] || (touching && start === last[1]))) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

export function assemble(text: string, drafts: readonly Draft[], ignored: readonly Span[]): Interpretation {
  const ordered = drafts
    .map((draft, index) => ({ draft, index }))
    .sort((a, b) => a.draft.span[0] - b.draft.span[0] || a.index - b.index)
    .map(({ draft }) => draft);

  // The same condition twice: the first stays, the second is redundant and reported as ignored.
  // Said exactly once, it is not assumed (按时间排序，从新到旧).
  const seen = new Map<string, number>();
  const kept: Draft[] = [];
  const repeated: Span[] = [];
  for (const draft of ordered) {
    const key = `${draft.negated ? '-' : '+'}${filterKey(draft.filter)}`;
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, kept.length);
      kept.push(draft);
      continue;
    }
    repeated.push(draft.span);
    if (!draft.assumed && kept[at]!.assumed) kept[at] = { ...kept[at]!, assumed: undefined };
  }
  const used = new Set(kept.map((d) => `${d.span[0]}:${d.span[1]}`));
  const extra = repeated.filter(([s, e]) => !used.has(`${s}:${e}`));

  const tokens: Token[] = kept.map((d) => ({
    ...d.filter,
    negated: d.negated,
    span: d.span,
    source: d.source,
    ...(d.alternatives && d.alternatives.length > 0 ? { alternatives: d.alternatives } : {}),
    ...(d.assumed ? { assumed: d.assumed } : {}),
  }));
  const remainder: Span[] = [];
  for (const d of kept) if (d.rest) remainder.push(d.rest);

  return {
    text,
    tokens,
    ignored: mergeSpans([...ignored, ...extra]),
    // Each stretch stays inside its own keyword, even where two keywords touch.
    remainder: mergeSpans(remainder, false),
    conflicts: findConflicts(tokens),
  };
}
