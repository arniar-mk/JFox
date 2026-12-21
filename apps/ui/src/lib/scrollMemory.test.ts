import { describe, expect, it } from 'vitest';
import { parseScrollMemory, ScrollMemory } from './scrollMemory';

const home = { path: '/', y: 300, lefts: [0, 412] };

describe('scroll memory', () => {
  it('gives an entry its place back when it shows the same page', () => {
    const memory = new ScrollMemory();
    memory.remember('a', home);
    expect(memory.arrivalAt('a', '/')).toEqual({ kind: 'return', place: home });
  });

  it('starts at the top for an entry it never saw, or one replaced by another page', () => {
    const memory = new ScrollMemory();
    expect(memory.arrivalAt('b', '/')).toEqual({ kind: 'new' });
    memory.remember('a', home);
    expect(memory.arrivalAt('a', '/title/JFX-209')).toEqual({ kind: 'new' });
  });

  it('keeps the latest place of an entry, and only the last entries', () => {
    const memory = new ScrollMemory([], 2);
    memory.remember('a', home);
    memory.remember('b', { path: '/library', y: 10, lefts: [] });
    memory.remember('a', { ...home, y: 40 });
    memory.remember('c', { path: '/find', y: 0, lefts: [] });
    expect(memory.entries().map(([key]) => key)).toEqual(['a', 'c']);
    expect(memory.arrivalAt('a', '/')).toMatchObject({ place: { y: 40 } });
  });

  it('reads back what it stored and drops anything malformed', () => {
    const memory = new ScrollMemory();
    memory.remember('a', home);
    expect(new ScrollMemory(parseScrollMemory(JSON.stringify(memory.entries()))).arrivalAt('a', '/')).toEqual({
      kind: 'return',
      place: home,
    });
    expect(parseScrollMemory(null)).toEqual([]);
    expect(parseScrollMemory('{')).toEqual([]);
    expect(
      parseScrollMemory(
        JSON.stringify([
          ['x', { path: '/', y: 'top', lefts: [] }],
          ['y', home],
        ]),
      ),
    ).toEqual([['y', home]]);
  });
});
