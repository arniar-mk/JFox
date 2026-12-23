import { describe, expect, it } from 'vitest';
import { after, putFirst, type ImportQueue } from './importQueue';

const NONE: ImportQueue<string> = { files: [], turn: 0 };

describe('the files being imported', () => {
  it('come one after the other, each in a fresh drawer', () => {
    const three = putFirst(NONE, ['a', 'b', 'c']);
    expect(three).toEqual({ files: ['a', 'b', 'c'], turn: 1 });
    const two = after(three, 'a');
    expect(two).toEqual({ files: ['b', 'c'], turn: 2 });
    expect(after(after(two, 'b'), 'c')).toEqual({ files: [], turn: 3 });
  });

  it('a file picked in place of one that cannot be read leaves the others waiting', () => {
    expect(putFirst({ files: ['notes', 'b'], turn: 1 }, ['a'])).toEqual({ files: ['a', 'b'], turn: 2 });
  });

  it('an import that ends after its file was skipped takes no other file along', () => {
    const skipped = after({ files: ['a', 'b'], turn: 1 }, 'a');
    expect(after(skipped, 'a')).toBe(skipped);
    expect(after(NONE, 'a')).toBe(NONE);
  });
});
