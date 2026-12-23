import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKEND_ENV_PATH } from './apiMode';
import {
  AWAY_MS,
  eventSourceStream,
  pairedFetch,
  readCookie,
  REOPEN_AFTER_MS,
  REOPEN_SOON_MS,
  UNPAIRED_HEADER,
  type EventSourceLike,
} from './browserBackend';
import { Connection } from './connection';

/** An EventSource that records what it was asked and lets the test fire its events. */
class FakeEventSource implements EventSourceLike {
  static opened: FakeEventSource[] = [];
  readonly listeners = new Map<string, Array<(event: { data?: unknown }) => void>>();
  readyState = 0;
  closed = false;
  constructor(readonly url: string) {
    FakeEventSource.opened.push(this);
  }
  addEventListener(type: string, listener: (event: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  fire(type: string, data?: unknown) {
    if (type === 'open') this.readyState = 1;
    for (const listener of this.listeners.get(type) ?? []) listener({ data });
  }
  /** The browser gives up on it (an answer that is not the stream). */
  giveUp() {
    this.readyState = 2;
    this.fire('error');
  }
}

function listen() {
  const heard: string[] = [];
  const handlers = {
    onMessage: (data: string) => heard.push(`message ${data}`),
    onOpen: () => heard.push('open'),
    onError: () => heard.push('error'),
  };
  return { heard, handlers };
}

describe('eventSourceStream', () => {
  afterEach(() => {
    FakeEventSource.opened = [];
    vi.useRealTimers();
  });

  it('opens the address and passes on the change events, the opening and the errors', () => {
    const { heard, handlers } = listen();
    const stream = eventSourceStream(FakeEventSource)('/api/v1/jfox/events', handlers);
    const [source] = FakeEventSource.opened;
    expect(source!.url).toBe('/api/v1/jfox/events');

    source!.fire('open');
    source!.fire('change', '{"topic":"sources"}');
    // Unnamed messages are not the backend's; a change without text data is not one either.
    source!.fire('message', '{"topic":"app-lock"}');
    source!.fire('change', undefined);
    // A dropped connection: the browser reconnects by itself.
    source!.readyState = 0;
    source!.fire('error');
    source!.fire('open');
    expect(heard).toEqual(['open', 'message {"topic":"sources"}', 'error', 'open']);
    expect(FakeEventSource.opened).toHaveLength(1);

    stream.close();
    expect(source!.closed).toBe(true);
  });

  it('opens a new stream a little after the browser gave up on one, until it is closed', () => {
    vi.useFakeTimers();
    const { heard, handlers } = listen();
    const stream = eventSourceStream(FakeEventSource)('/events', handlers);
    FakeEventSource.opened[0]!.giveUp();
    expect(heard).toEqual(['error']);
    vi.advanceTimersByTime(REOPEN_AFTER_MS - 1);
    expect(FakeEventSource.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.opened).toHaveLength(2);

    const second = FakeEventSource.opened[1]!;
    second.fire('open');
    second.fire('change', '{"topic":"app-lock"}');
    expect(heard).toEqual(['error', 'open', 'message {"topic":"app-lock"}']);

    // Closed while waiting to open again: nothing more is opened.
    second.giveUp();
    stream.close();
    vi.advanceTimersByTime(REOPEN_AFTER_MS * 2);
    expect(FakeEventSource.opened).toHaveLength(2);
  });
});

describe('a phone that was put away', () => {
  afterEach(() => {
    FakeEventSource.opened = [];
    vi.useRealTimers();
  });

  function phone() {
    vi.useFakeTimers();
    const { heard, handlers } = listen();
    let back: (awayMs: number) => void = () => {};
    let away = () => {};
    const stopWatching = vi.fn();
    const connection = new Connection();
    const stream = eventSourceStream(FakeEventSource, {
      connection,
      watchReturn: (listener) => {
        back = listener;
        return stopWatching;
      },
      watchAway: (listener) => {
        away = listener;
        return stopWatching;
      },
    })('/events', handlers);
    const opened = FakeEventSource.opened;
    opened[0]!.fire('open');
    return {
      heard,
      stream,
      connection,
      opened,
      stopWatching,
      back: (awayMs: number) => back(awayMs),
      away: () => away(),
    };
  }

  it('opens a new stream at once when it comes back, though the old one says it is open', () => {
    const { heard, stream, connection, opened, back, stopWatching } = phone();
    expect(connection.unsettled).toBe(false);
    back(AWAY_MS);
    expect(opened).toHaveLength(2);
    expect(opened[0]!.closed).toBe(true);
    expect(connection.unsettled).toBe(true);
    opened[1]!.fire('open');
    // What the old one still says is not heard.
    opened[0]!.fire('error');
    opened[0]!.fire('open');
    expect(heard).toEqual(['open', 'open']);
    expect(connection.count).toBe(2);
    stream.close();
    expect(stopWatching).toHaveBeenCalledTimes(2);
  });

  it('lets go of its stream while it is away: the other tabs need the connection', () => {
    const { heard, stream, connection, opened, back, away } = phone();
    away();
    expect(opened[0]!.closed).toBe(true);
    // Nothing is wrong, and nobody is there to be told: it is opened when the page is used again.
    connection.unanswered();
    vi.advanceTimersByTime(REOPEN_AFTER_MS);
    expect([heard, connection.reachable, opened.length]).toEqual([['open'], true, 1]);
    back(AWAY_MS);
    expect(opened).toHaveLength(2);
    stream.close();
  });

  it('opens a new stream when the computer gives no answer: the one to a computer asleep says it is open', () => {
    const { stream, connection, opened } = phone();
    connection.unanswered();
    expect(opened).toHaveLength(2);
    expect(opened[0]!.closed).toBe(true);
    expect(connection.reachable).toBe(false);
    // Once is enough while the new one is not open.
    connection.unanswered();
    expect(opened).toHaveLength(2);
    opened[1]!.fire('open');
    expect(connection.reachable).toBe(true);
    stream.close();
    connection.unanswered();
    expect(opened).toHaveLength(2);
  });

  it('keeps a stream that is open when it was away for a moment only', () => {
    const { opened, back, stream } = phone();
    back(AWAY_MS - 1);
    expect(opened).toHaveLength(1);
    opened[0]!.readyState = 0;
    back(0);
    expect(opened).toHaveLength(2);
    stream.close();
  });

  it('tries every second while the Wi-Fi comes up, and no longer so often after that', () => {
    const { opened, back, stream } = phone();
    back(60_000);
    for (let n = 2; n < 12; n++) {
      // Dropped, not refused: the browser would take its own time.
      opened[n - 1]!.fire('error');
      expect(opened[n - 1]!.closed).toBe(true);
      vi.advanceTimersByTime(REOPEN_SOON_MS);
      expect(opened).toHaveLength(n + 1);
    }
    vi.advanceTimersByTime(20_000);
    const last = opened.at(-1)!;
    last.fire('error');
    expect(last.closed).toBe(false);
    last.giveUp();
    vi.advanceTimersByTime(REOPEN_SOON_MS);
    expect(opened).toHaveLength(12);
    // Coming back again does not wait for the timer.
    back(60_000);
    expect(opened).toHaveLength(13);
    vi.advanceTimersByTime(REOPEN_AFTER_MS);
    expect(opened).toHaveLength(13);
    stream.close();
  });
});

describe('a phone removed on the computer', () => {
  it('hears of a stream that was refused, not of one that only dropped', () => {
    vi.useFakeTimers();
    const refused = vi.fn();
    const stream = eventSourceStream(FakeEventSource, { onRefused: refused })('/events', listen().handlers);
    const [source] = FakeEventSource.opened;
    source!.readyState = 0;
    source!.fire('error');
    expect(refused).not.toHaveBeenCalled();
    source!.giveUp();
    expect(refused).toHaveBeenCalledTimes(1);
    stream.close();
    FakeEventSource.opened = [];
    vi.useRealTimers();
  });

  it('is told by the header of a 401, and passes every answer on', async () => {
    const answers = [
      new Response('{}', { status: 200 }),
      new Response('{}', { status: 401 }),
      new Response('{}', { status: 401, headers: { [UNPAIRED_HEADER]: '1' } }),
    ];
    const unpaired = vi.fn();
    const inner = vi.fn(async () => answers.shift()!);
    const fetch = pairedFetch(inner, unpaired);
    expect((await fetch('/a', { method: 'POST' })).status).toBe(200);
    expect((await fetch('/b')).status).toBe(401);
    expect(unpaired).not.toHaveBeenCalled();
    expect((await fetch('/c')).status).toBe(401);
    expect(unpaired).toHaveBeenCalledTimes(1);
    expect(inner).toHaveBeenCalledWith('/a', { method: 'POST' });
  });
});

it('says that the computer gives no answer only when it is not there, not when one request failed', async () => {
  const unanswered = vi.fn();
  const failed = () => Promise.reject(new TypeError('Load failed'));
  const there = async () => new Response(JSON.stringify({ backend: 'jfox', version: 1 }));
  const slow = pairedFetch((path) => (path === BACKEND_ENV_PATH ? there() : failed()), vi.fn(), { unanswered });
  await expect(slow('/a')).rejects.toThrow('Load failed');
  expect(unanswered).not.toHaveBeenCalled();
  const gone = pairedFetch(failed, vi.fn(), { unanswered });
  await expect(gone('/a')).rejects.toThrow('Load failed');
  expect(unanswered).toHaveBeenCalledTimes(1);
});

describe('readCookie', () => {
  it('finds a cookie by its exact name, decoded', () => {
    expect(readCookie('hp_session=abc; hp_csrf=t%2Bk%3D', 'hp_csrf')).toBe('t+k=');
    expect(readCookie('hp_csrf=first;hp_csrf=second', 'hp_csrf')).toBe('first');
    expect(readCookie('x_hp_csrf=no; hp_csrf2=no', 'hp_csrf')).toBeNull();
    expect(readCookie('', 'hp_csrf')).toBeNull();
    expect(readCookie('hp_csrf=%E0%A4%A', 'hp_csrf')).toBe('%E0%A4%A');
  });
});
