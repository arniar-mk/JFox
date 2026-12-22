// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Change events for the UI (spec M8 R24): an in-process topic bus and the server-sent
// event stream that carries it. A topic says that something changed, not what: the UI asks
// the route for it again (`names`: R3e). Topics and who emits them: `sources` (health,
// installs, switches), `subtitle-library`, `phone-access`, `app-lock`, `update`,
// `user-state` and `names` (service.ts, once for a burst of learnt names).
//
// The stream hijacks the reply, so the CSP hook (J3, onSend) does not run for it: the
// route sets the JFox policy itself. Every open stream is ended when the backend stops,
// otherwise the server's close would wait for it.
//
// This module does not import 'electron'.
import type { FastifyReply } from 'fastify';
import { JFOX_CSP } from '../shell-hooks.js';
import type { ApiTopic } from './types.js';

export const KEEP_ALIVE_MS = 25_000;

export class EventBus {
  private readonly listeners = new Set<(topic: ApiTopic) => void>();
  private readonly streams = new Set<FastifyReply>();

  emit(topic: ApiTopic): void {
    for (const listener of this.listeners) listener(topic);
  }

  /** Listens until the returned function is called. */
  listen(listener: (topic: ApiTopic) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Serves one event stream on a hijacked reply (R24). */
  stream(reply: FastifyReply, keepAliveMs = KEEP_ALIVE_MS): void {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': JFOX_CSP,
      'x-content-type-options': 'nosniff',
      connection: 'keep-alive',
    });
    raw.write('retry: 2000\n\n');
    const stop = this.listen((topic) => raw.write('event: change\ndata: ' + JSON.stringify({ topic }) + '\n\n'));
    const timer = setInterval(() => raw.write(': keep-alive\n\n'), keepAliveMs);
    timer.unref();
    this.streams.add(reply);
    raw.once('close', () => {
      clearInterval(timer);
      stop();
      this.streams.delete(reply);
    });
  }

  /** Open event streams (for tests). */
  get open(): number {
    return this.streams.size;
  }

  /** Ends every open stream (the backend is stopping). */
  closeAll(): void {
    for (const reply of this.streams) reply.raw.end();
  }
}
