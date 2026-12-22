import type { ApiTopic } from '../types';

/** What HttpApi hears from the backend's event stream (R24 GET /api/v1/jfox/events). */
export interface EventStreamHandlers {
  /** The data of one `change` event: `{"topic":"sources"}`. */
  onMessage(data: string): void;
  /** The stream is open: the first time, and again after every reconnect. */
  onOpen(): void;
  /** The connection failed or dropped. The stream reconnects by itself while it can, as `EventSource` does. */
  onError(): void;
}

/** Opens an event stream (an `EventSource` in the window, `fetch` streaming in Node). */
export type EventStreamFactory = (url: string, handlers: EventStreamHandlers) => { close(): void };

const TOPICS: ReadonlySet<string> = new Set<ApiTopic>([
  'subtitle-library',
  'sources',
  'phone-access',
  'app-lock',
  'update',
  'user-state',
  'names',
]);

function topicOf(data: string): ApiTopic | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed !== 'object' || parsed === null || !('topic' in parsed)) return null;
    const { topic } = parsed;
    return typeof topic === 'string' && TOPICS.has(topic) ? (topic as ApiTopic) : null;
  } catch {
    return null;
  }
}

/**
 * `Api.watch` over one event stream: opened with the first listener, closed
 * after the last. Whenever the stream opens, every topic that has listeners
 * fires once: whatever changed while no stream was open (before the first
 * connection was up, or during a reconnect) was not announced, so the
 * listeners read the state again.
 */
export function createWatch(
  open: EventStreamFactory,
  url: string,
): (topic: ApiTopic, listener: () => void) => () => void {
  /** One entry per `watch` call, so the same function watched twice is two listeners. */
  const listeners = new Map<ApiTopic, Set<{ readonly listener: () => void }>>();
  let stream: { close(): void } | null = null;
  /** Counts streams, so that a closed one that still delivers is not heard. */
  let generation = 0;

  const fire = (topic: ApiTopic) => {
    for (const entry of [...(listeners.get(topic) ?? [])]) entry.listener();
  };
  const listening = () => [...listeners.values()].some((set) => set.size > 0);

  const connect = () => {
    const mine = ++generation;
    const current = () => mine === generation;
    stream = open(url, {
      onMessage(data) {
        const topic = current() ? topicOf(data) : null;
        if (topic) fire(topic);
      },
      onOpen() {
        if (!current()) return;
        for (const [topic, set] of listeners) if (set.size > 0) fire(topic);
      },
      onError() {
        // The stream reconnects by itself; its next open fires every topic.
      },
    });
  };

  return (topic, listener) => {
    const entry = { listener };
    let set = listeners.get(topic);
    if (!set) listeners.set(topic, (set = new Set()));
    set.add(entry);
    if (!stream) connect();
    return () => {
      if (!set.delete(entry) || listening() || !stream) return;
      const closing = stream;
      stream = null;
      generation++;
      closing.close();
    };
  };
}
