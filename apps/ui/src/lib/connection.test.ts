import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGAIN_MS, Connection, SETTLE_MS, watchAway } from './connection';

describe('Connection', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is there until it is said to be lost: the computer, the demo', () => {
    const line = new Connection();
    expect(line.unsettled).toBe(false);
    line.lost();
    expect(line.unsettled).toBe(true);
    line.open();
    expect(line.unsettled).toBe(false);
  });

  it('is not relied on just after the page came back, though it is up', () => {
    const line = new Connection();
    line.returned();
    line.open();
    expect(line.unsettled).toBe(true);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(line.unsettled).toBe(false);
  });

  it('tells each time it comes up, and counts', () => {
    const line = new Connection();
    const heard = vi.fn();
    const stop = line.onOpen(heard);
    line.open();
    line.lost();
    line.open();
    expect([heard.mock.calls.length, line.count]).toEqual([2, 2]);
    stop();
    line.open();
    expect([heard.mock.calls.length, line.count]).toEqual([2, 3]);
  });

  it('tells when it is lost too, to who shows whether the computer can be reached', () => {
    const line = new Connection();
    const seen: boolean[] = [];
    line.subscribe(() => seen.push(line.reachable));
    line.lost();
    line.open();
    expect(seen).toEqual([false, true]);
  });

  it('has something tried again once: when it comes up, or in a moment when it is up', () => {
    const line = new Connection();
    line.lost();
    const [first, second, never] = [vi.fn(), vi.fn(), vi.fn()];
    line.whenSettled(first);
    line.whenSettled(never)();
    vi.advanceTimersByTime(60_000);
    expect(first).not.toHaveBeenCalled();
    line.open();
    line.open();
    expect(first).toHaveBeenCalledTimes(1);

    line.whenSettled(second);
    line.whenSettled(never)();
    vi.advanceTimersByTime(AGAIN_MS - 1);
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    line.open();
    expect(second).toHaveBeenCalledTimes(1);
    expect(never).not.toHaveBeenCalled();
  });
});

describe('watchAway', () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const show = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', page);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says so once the page has been hidden for a while, or goes into the browser’s memory', () => {
    const away = vi.fn();
    const stop = watchAway(away, 3000);
    show(true);
    vi.advanceTimersByTime(2999);
    show(false);
    vi.advanceTimersByTime(10_000);
    expect(away).not.toHaveBeenCalled();
    show(true);
    vi.advanceTimersByTime(3000);
    expect(away).toHaveBeenCalledTimes(1);
    show(false);
    page.dispatchEvent(new Event('pagehide'));
    expect(away).toHaveBeenCalledTimes(2);
    show(true);
    stop();
    vi.advanceTimersByTime(10_000);
    page.dispatchEvent(new Event('pagehide'));
    expect(away).toHaveBeenCalledTimes(2);
  });
});
