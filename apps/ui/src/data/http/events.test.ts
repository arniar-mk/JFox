import { describe, expect, it, vi } from 'vitest';
import { createWatch, type EventStreamFactory, type EventStreamHandlers } from './events';

/** An event stream the test drives: it records what was opened and closed. */
function fakeEvents() {
  const streams: Array<{ url: string; handlers: EventStreamHandlers; closed: boolean }> = [];
  const factory: EventStreamFactory = (url, handlers) => {
    const stream = { url, handlers, closed: false };
    streams.push(stream);
    return { close: () => void (stream.closed = true) };
  };
  return { factory, streams, open: () => streams.filter((s) => !s.closed) };
}

const change = (topic: string) => JSON.stringify({ topic });

describe('watch over the event stream (R24)', () => {
  it('opens one stream for every listener, with the first, and closes it after the last', () => {
    const events = fakeEvents();
    const watch = createWatch(events.factory, '/api/v1/jfox/events');
    expect(events.streams).toEqual([]);
    const stopA = watch('sources', () => undefined);
    const stopB = watch('app-lock', () => undefined);
    const stopC = watch('sources', () => undefined);
    expect(events.streams.map((s) => s.url)).toEqual(['/api/v1/jfox/events']);
    stopA();
    stopC();
    stopC();
    expect(events.open()).toHaveLength(1);
    stopB();
    expect(events.open()).toEqual([]);
    expect(events.streams).toHaveLength(1);
    // A new listener opens a new stream.
    watch('sources', () => undefined);
    expect(events.streams).toHaveLength(2);
    expect(events.open()).toHaveLength(1);
  });

  it('calls the listeners of the topic a change names, and nobody for anything else', () => {
    const events = fakeEvents();
    const watch = createWatch(events.factory, '/events');
    const sources = vi.fn();
    const lock = vi.fn();
    const same = vi.fn();
    watch('sources', sources);
    watch('app-lock', lock);
    // The same function watched twice is called twice.
    watch('sources', same);
    watch('sources', same);
    const { handlers } = events.streams[0]!;
    handlers.onMessage(change('sources'));
    expect([sources.mock.calls.length, lock.mock.calls.length, same.mock.calls.length]).toEqual([1, 0, 2]);
    for (const data of [change('subtitles'), '{"topic":3}', 'not json', '[]', 'null', change('phone-access')]) {
      handlers.onMessage(data);
    }
    handlers.onError();
    expect([sources.mock.calls.length, lock.mock.calls.length]).toEqual([1, 0]);
  });

  it('fires every watched topic once whenever the stream opens: first, and after a reconnect', () => {
    const events = fakeEvents();
    const watch = createWatch(events.factory, '/events');
    const sources = vi.fn();
    const lock = vi.fn();
    const phone = vi.fn();
    watch('sources', sources);
    watch('app-lock', lock);
    watch('phone-access', phone)();
    const { handlers } = events.streams[0]!;
    handlers.onOpen();
    expect([sources.mock.calls.length, lock.mock.calls.length]).toEqual([1, 1]);
    handlers.onError();
    handlers.onOpen();
    expect([sources.mock.calls.length, lock.mock.calls.length, phone.mock.calls.length]).toEqual([2, 2, 0]);
  });

  it('does not hear a stream it closed', () => {
    const events = fakeEvents();
    const watch = createWatch(events.factory, '/events');
    const first = vi.fn();
    watch('sources', first)();
    const closed = events.streams[0]!.handlers;
    const second = vi.fn();
    watch('sources', second);
    closed.onMessage(change('sources'));
    closed.onOpen();
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 0]);
    events.streams[1]!.handlers.onMessage(change('sources'));
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('lets a listener stop listening while it is being called', () => {
    const events = fakeEvents();
    const watch = createWatch(events.factory, '/events');
    const later = vi.fn();
    const stop = watch('sources', () => stop());
    watch('sources', later);
    events.streams[0]!.handlers.onMessage(change('sources'));
    events.streams[0]!.handlers.onMessage(change('sources'));
    expect(later).toHaveBeenCalledTimes(2);
  });
});
