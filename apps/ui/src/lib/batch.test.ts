import { describe, expect, it, vi } from 'vitest';
import { nextBatch, type PageOf } from './batch';

const ids = (from: number, count: number) => Array.from({ length: count }, (_, i) => `t${from + i}`);
const pages = (list: ReadonlyArray<PageOf<string> | Error>) =>
  vi.fn(async (cursor: string) => {
    const page = list[Number(cursor)]!;
    if (page instanceof Error) throw page;
    return page;
  });
const batch = (read: (cursor: string) => Promise<PageOf<string>>, known: readonly string[] = []) =>
  nextBatch({ cursor: '0', read, idOf: (id) => id, known });

describe('what a press on 显示更多 brings', () => {
  it('reads one page when it holds enough', async () => {
    const read = pages([{ items: ids(0, 12), cursor: '1' }]);
    expect(await batch(read)).toEqual({ items: ids(0, 12), cursor: '1' });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('goes on past pages that repeat what is shown, each title once', async () => {
    const read = pages([
      { items: ids(0, 6), cursor: '1' },
      { items: [...ids(4, 4), 't7'], cursor: '2' },
      { items: ids(8, 7), cursor: '3' },
    ]);
    expect(await batch(read, ids(0, 6))).toEqual({ items: ids(6, 9), cursor: '3' });
  });

  it('ends with the last page', async () => {
    expect(await batch(pages([{ items: ids(0, 2), cursor: undefined }]))).toEqual({
      items: ids(0, 2),
      cursor: undefined,
    });
  });

  it('takes a source that only repeats itself as the end, instead of a button that does nothing', async () => {
    const read = vi.fn(async (cursor: string) => ({ items: ['t0'], cursor }));
    expect(await batch(read, ['t0'])).toEqual({ items: [], cursor: undefined });
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('keeps what came before a page that failed, and goes on from that page next time', async () => {
    const read = pages([{ items: ids(0, 3), cursor: '1' }, new Error('offline')]);
    expect(await batch(read)).toEqual({ items: ids(0, 3), cursor: '1' });
  });

  it('rejects when there is nothing to show', async () => {
    await expect(batch(pages([new Error('offline')]))).rejects.toThrow('offline');
  });
});
