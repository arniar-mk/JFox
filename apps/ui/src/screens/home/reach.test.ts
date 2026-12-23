import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockApi } from '../../data/mockApi';
import type { Source } from '../../data/types';
import { AGAIN_MS, tryAgain, unreached } from './reach';

const source = (id: string, more: Partial<Source> = {}): Source => ({
  id,
  name: id,
  role: 'video',
  enabled: true,
  health: 'ok',
  checkedAt: null,
  provides: ['streams'],
  address: null,
  version: '1.0.0',
  problem: null,
  ...more,
});
const down = source('down', { health: 'error', problem: 'unreachable' });
const asked = (sources: Source[], only?: string) => unreached({ getSources: async () => sources }, only);

describe('Home without an answer of the sources', () => {
  it('is out of reach when a source that should have given something failed', async () => {
    expect(await asked([down])).toBe(true);
    expect(await asked([source('well'), down])).toBe(true);
  });

  it('is only empty when the sources answered, when none plays, or when another one failed than was asked', async () => {
    expect(await asked([source('well'), source('new', { health: 'unknown' })])).toBe(false);
    expect(await asked([])).toBe(false);
    expect(
      await asked([
        { ...down, enabled: false },
        { ...down, role: 'metadata' },
        { ...down, problem: 'unsupported' },
      ]),
    ).toBe(false);
    expect(await asked([source('well'), down], 'well')).toBe(false);
    expect(await asked([source('well'), down], 'down')).toBe(true);
  });
});

describe('the preview of it', () => {
  it('has sources that are on, failed, and give Home nothing', async () => {
    const api = new MockApi({ sources: 'down' });
    const signals = { favourites: [], follows: [], watched: [], inProgress: [] };
    expect((await api.getHomeFeed({ kind: 'live-action', signals })).latest).toEqual([]);
    expect(await api.getHomeShelves?.('live-action')).toMatchObject({ todayHot: [], shelves: [] });
    expect(await unreached(api)).toBe(true);
  });
});

describe('trying again', () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const retry = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', new EventTarget());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    retry.mockClear();
    page.hidden = false;
  });

  it('happens by itself in a while, until it is stopped', () => {
    const stop = tryAgain(retry);
    vi.advanceTimersByTime(AGAIN_MS);
    expect(retry).toHaveBeenCalledTimes(1);
    stop();
    tryAgain(retry)();
    vi.advanceTimersByTime(AGAIN_MS);
    window.dispatchEvent(new Event('online'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('waits while the page is hidden, and happens when it is seen again', () => {
    page.hidden = true;
    const stop = tryAgain(retry);
    vi.advanceTimersByTime(AGAIN_MS * 3);
    expect(retry).not.toHaveBeenCalled();
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(retry).toHaveBeenCalledTimes(1);
    stop();
  });

  it('happens at once when the network is back', () => {
    const stop = tryAgain(retry);
    window.dispatchEvent(new Event('online'));
    expect(retry).toHaveBeenCalledTimes(1);
    stop();
  });
});
