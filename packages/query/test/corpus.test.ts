import { describe, expect, it } from 'vitest';
import { ALL_CASES, CONTRADICTIONS, SECTIONS, SPANISH } from './corpus';
import { NOW, expectReading, expectSound, rules, unmark } from './kit';

/*
 * The labelled corpus: every request with its complete expected reading
 * (tokens, the characters each came from, what was ignored).
 */

for (const [name, cases] of Object.entries(SECTIONS)) {
  describe(`corpus: ${name}`, () => {
    it.each(cases.map((c) => [c[0], c] as const))('%s', (_marked, [marked, ...expected]) => {
      const reading = expectReading(marked, expected);
      expectSound(reading.text, reading, marked);
      expect(reading.conflicts).toEqual([]);
    });
  });
}

describe('corpus: Spanish without its accents', () => {
  const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');
  const written = SPANISH.filter(([marked]) => plain(marked) !== marked);
  it.each(written.map((c) => [plain(c[0]), c] as const))('%s', (marked, [, ...expected]) => {
    expectReading(marked, JSON.parse(plain(JSON.stringify(expected))) as typeof expected);
  });
});

describe('corpus: contradictory requests', () => {
  it.each(CONTRADICTIONS.map(([c, reason]) => [c[0], reason, c] as const))(
    '%s is a conflict (%s)',
    (_marked, reason, [marked, ...expected]) => {
      const reading = expectReading(marked, expected);
      expectSound(reading.text, reading, marked);
      // Both sides are kept, in the order they were said, and the pair is reported.
      expect(reading.conflicts).toEqual([{ reason, tokens: [0, 1] }]);
    },
  );
});

describe('corpus', () => {
  it('holds at least 300 labelled requests, all different', () => {
    const requests = ALL_CASES.map(([marked]) => unmark(marked).text);
    expect(new Set(requests).size).toBe(requests.length);
    expect(requests.length).toBeGreaterThanOrEqual(300);
  });

  it('reads every request the same way twice, and the same with or without a promise', async () => {
    for (const [marked] of ALL_CASES) {
      const { text } = unmark(marked);
      const first = rules.read(text, NOW);
      expect(rules.read(text, NOW)).toEqual(first);
      expect(await rules.interpret(text, NOW)).toEqual(first);
    }
  });
});
