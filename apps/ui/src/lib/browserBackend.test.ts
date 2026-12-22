import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  eventSourceStream,
  pairedFetch,
  readCookie,
  REOPEN_AFTER_MS,
  UNPAIRED_HEADER,
  type EventSourceLike,
} from './browserBackend';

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

describe('a phone removed on the computer', () => {
  it('hears of a stream that was refused, not of one that only dropped', () => {
    vi.useFakeTimers();
    const refused = vi.fn();
    const stream = eventSourceStream(FakeEventSource, undefined, refused)('/events', listen().handlers);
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

describe('readCookie', () => {
  it('finds a cookie by its exact name, decoded', () => {
    expect(readCookie('hp_session=abc; hp_csrf=t%2Bk%3D', 'hp_csrf')).toBe('t+k=');
    expect(readCookie('hp_csrf=first;hp_csrf=second', 'hp_csrf')).toBe('first');
    expect(readCookie('x_hp_csrf=no; hp_csrf2=no', 'hp_csrf')).toBeNull();
    expect(readCookie('', 'hp_csrf')).toBeNull();
    expect(readCookie('hp_csrf=%E0%A4%A', 'hp_csrf')).toBe('%E0%A4%A');
  });
});
