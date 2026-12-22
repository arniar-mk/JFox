import { describe, expect, it } from 'vitest';
import { COMPACT_QUERY } from './hooks';

const sheets = import.meta.glob<string>('../**/*.css', { query: '?raw', import: 'default', eager: true });

describe('the compact layout', () => {
  it('begins at the same size in every style sheet as in the code', () => {
    const conditions = Object.entries(sheets).flatMap(([path, css]) =>
      [...css.matchAll(/@media ([^{]+?) \{/g)].map(([, condition]) => ({ path, condition })),
    );
    const compact = conditions.filter(({ condition }) => condition?.includes('859.98px'));
    expect(compact.length).toBeGreaterThan(10);
    expect(compact.filter(({ condition }) => condition !== COMPACT_QUERY)).toEqual([]);
  });
});
