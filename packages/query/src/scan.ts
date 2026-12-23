import { charAtPoint, isAsciiAlnum, isWordChar } from './fold';
import { dialogueAt } from './rules/dialogue';
import { entityAt } from './rules/entity';
import { releasedAt } from './rules/released';
import { runtimeAt } from './rules/runtime';
import { eat, sticky, type Env, type Found, type Rule } from './rules/shared';
import { sortAt } from './rules/sort';
import { subtitlesAt } from './rules/subtitles';
import {
  codeAt,
  fillerAt,
  joinAt,
  kindAt,
  notAt,
  similarAt,
  type FillerMark,
  type NotMark,
  type SimilarMark,
} from './rules/words';
import type { Lexicon } from './lexicon';
import type { Assumption, Filter, SimilarRef } from './types';

/*
 * The scanner walks the folded request once, left to right, and cuts it into
 * items: recognised phrases, markers (not, like, scaffolding), quoted text,
 * separators, and stretches nobody read. It decides nothing about meaning
 * across items; that is resolve.ts.
 */

export type ItemKind =
  | 'token' //    a recognised phrase: one or more filters
  | 'text' //     a stretch nobody read (no space inside)
  | 'quoted' //   “…”: meant literally
  | 'space' //    white space or stray punctuation
  | 'break' //    a comma, a 、, a line break: ends a clause
  | 'filler' //   scaffolding, to be confirmed
  | 'not' //      a negation, to be confirmed
  | 'similar' //  类似, 一样, like: to be confirmed
  | 'ignored'; // confirmed scaffolding

/** One piece of the request. Offsets are into the folded text. */
export interface Item {
  kind: ItemKind;
  start: number;
  end: number;
  filters?: readonly Filter[];
  negated?: boolean;
  ref?: SimilarRef;
  fixed?: boolean;
  alternatives?: readonly Filter[];
  assumed?: Assumption;
  /** quoted: the text between the marks. */
  innerStart?: number;
  innerEnd?: number;
  filler?: FillerMark;
  not?: NotMark;
  similar?: SimilarMark;
  /** A "不要" before this item applies to it; the item's span then starts at `spanStart`. */
  flip?: boolean;
  spanStart?: number;
  /** token: a keyword made of text nobody read, from `start` (the remainder). */
  unread?: boolean;
  /**
   * text, and keywords made of it: the words end here, and what follows up
   * to `end` belongs to the phrase without being part of the value (雨夜不要).
   */
  valueEnd?: number;
}

/** Separators that end a clause: a negation or a "和 … 类似" never reaches across one. */
const BREAKS = new Set([',', ';', '、', '。', '!', '?', '\n', '|', '/', '\\', '(', ')', '[', ']', '{', '}', '<', '>']);
for (const ch of '【】〖〗〔〕.') BREAKS.add(ch);

const QUOTES: Readonly<Record<string, string>> = {
  '“': '”',
  '‘': '’',
  '"': '"',
  '「': '」',
  '『': '』',
  '《': '》',
  '〈': '〉',
  '«': '»',
};

const LATIN_WORD = sticky(String.raw`[a-z0-9]+(?:['’._-][a-z0-9]+)*`);

/** Grammar before names, except that a longer name wins: a series called 去年夏天 is not a year. */
const GRAMMAR: readonly Rule[] = [runtimeAt, releasedAt, subtitlesAt, dialogueAt, sortAt, kindAt, codeAt];

function conditionAt(env: Env, p: number, boundary: boolean): Found | null {
  let grammar: Found | null = null;
  for (const rule of GRAMMAR) {
    grammar = rule(env, p, boundary);
    if (grammar) break;
  }
  const name = entityAt(env, p, boundary);
  return name && (!grammar || name.end > grammar.end) ? name : grammar;
}

function phraseAt(env: Env, p: number, boundary: boolean): Item | null {
  const found = conditionAt(env, p, boundary);
  if (found) {
    return {
      kind: 'token',
      start: p,
      end: found.end,
      filters: found.filters,
      negated: found.negated ?? false,
      ref: found.ref,
      fixed: found.fixed,
      alternatives: found.alternatives,
      assumed: found.assumed,
    };
  }
  const similar = similarAt(env, p);
  if (similar) return { kind: 'similar', start: p, end: similar.end, similar };
  const not = notAt(env, p, boundary);
  if (not) return { kind: 'not', start: p, end: not.end, not };
  const filler = fillerAt(env, p, boundary);
  if (filler) return { kind: 'filler', start: p, end: filler.end, filler };
  return null;
}

/** The environment the rules read from. `peek` is tied back to the rules themselves. */
export function createEnv(text: string, year: number | null, lexicon: Lexicon): Env {
  let depth = 0;
  const env: Env = {
    text,
    year,
    lexicon,
    peek(p) {
      if (p >= text.length || !isWordChar(charAtPoint(text, p))) return true;
      // One level deep: the phrase that follows is not asked what follows it in turn.
      if (depth > 0) {
        const filler = fillerAt(env, p, true);
        return filler !== null && (filler.trail || filler.strong || filler.either);
      }
      depth++;
      try {
        const next = phraseAt(env, p, true);
        if (!next) return false;
        if (next.kind === 'filler') return next.filler!.trail || next.filler!.strong || next.filler!.either;
        return next.kind !== 'not' || !next.not!.weak;
      } finally {
        depth--;
      }
    },
  };
  return env;
}

/** A "like" word that closes a pair opened earlier in the clause, directly after the name it compares with. */
function closerAt(env: Env, items: readonly Item[], p: number): Item | null {
  const last = items[items.length - 1];
  if (!last || last.end !== p || !(last.kind === 'quoted' || (last.kind === 'token' && last.ref !== undefined)))
    return null;
  const similar = similarAt(env, p);
  if (!similar || !similar.after) return null;
  for (let i = items.length - 2; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === 'break') return null;
    if ((item.kind === 'filler' && item.filler!.pair) || (item.kind === 'similar' && item.similar!.before)) {
      return { kind: 'similar', start: p, end: similar.end, similar };
    }
  }
  return null;
}

/** At most this many pieces stand between a 不要 and the last thing it excludes. */
const EXCLUDED = 16;

/** Whether what comes now is among the things a 不要 excludes: 不要 A 和 B 和 … */
function isExcluded(items: readonly Item[]): boolean {
  for (let i = items.length - 1; i >= 0 && items.length - i <= EXCLUDED; i--) {
    const { kind, filler } = items[i]!;
    if (kind === 'not') return true;
    if (kind === 'break' || kind === 'similar' || (filler && !filler.joins && !filler.either)) return false;
  }
  return false;
}

/**
 * 雨夜和演员甲: a 和 inside words nobody read joins when a name follows that is read anywhere.
 * What a 不要 excludes is a list: there it joins whatever is read as a condition.
 */
function joinInText(env: Env, items: readonly Item[], p: number): Item | null {
  const filler = joinAt(env, p);
  if (!filler) return null;
  const next = env.text.charAt(filler.end) === ' ' ? filler.end + 1 : filler.end;
  const joins = (filler.joins && conditionAt(env, next, false)) || (conditionAt(env, next, true) && isExcluded(items));
  return joins ? { kind: 'filler', start: p, end: filler.end, filler } : null;
}

export function scan(env: Env): Item[] {
  const text = env.text;
  const length = text.length;
  const items: Item[] = [];
  let pending = -1;

  const lastClose = new Map<string, number>();
  for (const close of Object.values(QUOTES)) lastClose.set(close, text.lastIndexOf(close));

  const flush = (end: number) => {
    if (pending >= 0) items.push({ kind: 'text', start: pending, end });
    pending = -1;
  };

  for (let p = 0; p < length;) {
    const ch = text.charAt(p);
    if (ch === ' ' || BREAKS.has(ch)) {
      flush(p);
      items.push({ kind: ch === ' ' ? 'space' : 'break', start: p, end: p + 1 });
      p++;
      continue;
    }

    const close = QUOTES[ch];
    if (close !== undefined && lastClose.get(close)! > p) {
      const q = text.indexOf(close, p + 1);
      flush(p);
      const empty = text.slice(p + 1, q).trim() === '';
      items.push(
        empty
          ? { kind: 'space', start: p, end: q + 1 }
          : { kind: 'quoted', start: p, end: q + 1, innerStart: p + 1, innerEnd: q },
      );
      p = q + 1;
      continue;
    }

    // 跟导演乙差不多 两小时以内: 差不多 right after the X of an opened "跟 X" closes it, and is not "about".
    const closer = pending < 0 ? closerAt(env, items, p) : null;
    if (closer) {
      items.push(closer);
      p = closer.end;
      continue;
    }

    const phrase = phraseAt(env, p, pending < 0) ?? (pending < 0 ? null : joinInText(env, items, p));
    if (phrase) {
      flush(p);
      items.push(phrase);
      p = phrase.end;
      continue;
    }

    const whole = charAtPoint(text, p);
    if (!isWordChar(whole)) {
      flush(p);
      items.push({ kind: 'space', start: p, end: p + whole.length });
      p += whole.length;
      continue;
    }

    // Unread. A Latin word or a number is taken whole, so that nothing is read out of its middle.
    if (pending < 0) pending = p;
    const word = isAsciiAlnum(ch) ? eat(LATIN_WORD, text, p) : null;
    p += word ? word[0].length : whole.length;
  }
  flush(length);
  return items;
}
