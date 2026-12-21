import { assemble, type Draft } from './assemble';
import { fold } from './fold';
import { compileLexicon } from './lexicon';
import { resolve } from './resolve';
import { createEnv, scan } from './scan';
import type { InterpretContext, Interpretation, RuleInterpreter, Span, Vocabulary } from './types';

/** `source` of every token the rules produce. */
export const RULES = 'rules';

function yearOf(context: InterpretContext | undefined): number | null {
  const year = context?.currentYear;
  return typeof year === 'number' && Number.isInteger(year) && year >= 1900 && year <= 2098 ? year : null;
}

/**
 * The rule-based interpreter. The vocabulary is compiled once, here; reading
 * a request afterwards allocates little and waits for nothing.
 *
 * Reading never throws and never drops a word: what no rule recognises comes
 * back as `keyword` tokens, listed again in `remainder`.
 */
export function createRuleInterpreter(vocabulary: Vocabulary = {}): RuleInterpreter {
  const lexicon = compileLexicon(vocabulary);

  const read = (text: string, context: InterpretContext): Interpretation => {
    const request = typeof text === 'string' ? text : '';
    const folded = fold(request);
    const { from, to } = folded;
    const span = (start: number, end: number): Span => [from[start]!, to[end - 1]!];
    const raw = (start: number, end: number) => (end > start ? request.slice(from[start]!, to[end - 1]!) : '');

    const items = resolve(scan(createEnv(folded.text, yearOf(context), lexicon)), folded.text, raw);

    const drafts: Draft[] = [];
    const ignored: Span[] = [];
    for (const item of items) {
      if (item.kind === 'ignored') ignored.push(span(item.start, item.end));
      if (item.kind !== 'token' || !item.filters) continue;
      const where = span(item.spanStart ?? item.start, item.end);
      for (const filter of item.filters) {
        drafts.push({
          filter,
          negated: filter.type !== 'sort' && Boolean(item.negated) !== Boolean(item.flip),
          span: where,
          source: RULES,
          alternatives: item.alternatives,
          assumed: item.assumed,
          rest: item.unread ? span(item.start, item.valueEnd ?? item.end) : undefined,
        });
      }
    }
    return assemble(request, drafts, ignored);
  };

  return {
    name: RULES,
    vocabulary,
    read,
    interpret: async (text, context) => read(text, context),
  };
}
