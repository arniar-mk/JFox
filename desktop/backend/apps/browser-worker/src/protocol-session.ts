// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// Adapts Electron's `webContents.debugger` (CDP 1.3) to upstream interception.ts's
// `ProtocolSession` interface, enforcing a strict CDP method allow-list and tracking
// main-frame document responses for `Page.on('response')`.
//
// This module holds the single `cdp-debugger` exemption in desktop/scripts/lint-policy.mjs.
// Only network, fetch, IO, frame-tree and target-attach commands are allowed; Input,
// Emulation, DOM and Page script-injection commands are unconditionally refused.
import type { EventEmitter } from 'node:events';
import type { ElectronWebContents } from './electron-bridge.js';
import type { ProtocolSession } from './interception.js';

type Payload = Record<string, any>;

interface ElectronDebugger extends EventEmitter {
  attach(protocolVersion?: string): void;
  detach(): void;
  isAttached(): boolean;
  sendCommand(method: string, commandParams?: Payload, sessionId?: string): Promise<Payload>;
}

const ALLOWED_PREFIXES = ['Network.', 'Fetch.', 'IO.'];
const ALLOWED_EXACT = new Set([
  'Page.enable',
  'Page.getFrameTree',
  'Target.setAutoAttach',
  'Target.sendMessageToTarget',
  'Target.closeTarget',
  'Runtime.runIfWaitingForDebugger',
]);

function assertAllowedCdpMethod(method: string): void {
  if (ALLOWED_EXACT.has(method) || ALLOWED_PREFIXES.some((prefix) => method.startsWith(prefix))) return;
  throw Object.assign(new Error('Disallowed CDP method: ' + method), { code: 'BLOCKED', retryable: false });
}

export interface MainDocumentResponse {
  readonly status: number;
  readonly url: string;
  readonly headers: Record<string, string>;
  body(): Promise<Buffer>;
}

export interface AttachedProtocolSession {
  readonly session: ProtocolSession;
  detach(): void;
}

export function attachProtocolSession(
  contents: ElectronWebContents,
  options: { onMainDocumentResponse?: (response: MainDocumentResponse) => void } = {},
): AttachedProtocolSession {
  const dbg = (contents as unknown as { debugger: ElectronDebugger }).debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');

  const listeners = new Map<string, Array<(params: Payload) => void>>();
  let emulateFlatten = false;
  let mainFrameId: string | undefined;
  let detached = false;

  const loading = new Map<string, { promise: Promise<void>; resolve: () => void; reject: (err: Error) => void }>();

  const emitLocal = (method: string, params: Payload) => {
    for (const handler of listeners.get(method) ?? []) {
      try {
        handler(params);
      } catch {}
    }
  };

  const trackRootEvent = (method: string, params: Payload) => {
    if (method === 'Page.frameNavigated' && params.frame && !params.frame.parentId) {
      mainFrameId = String(params.frame.id);
    } else if (method === 'Network.responseReceived') {
      const response = params.response as Payload | undefined;
      const status = Number(response?.status ?? 0);
      const isMainDoc =
        params.type === 'Document' &&
        (!mainFrameId || params.frameId === mainFrameId) &&
        ![301, 302, 303, 307, 308].includes(status);
      if (isMainDoc && response) {
        const requestId = String(params.requestId ?? '');
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers ?? {})) {
          headers[name.toLowerCase()] = String(value);
        }
        let deferred = loading.get(requestId);
        if (!deferred) {
          let resolve!: () => void;
          let reject!: (err: Error) => void;
          const promise = new Promise<void>((res, rej) => {
            resolve = res;
            reject = rej;
          });
          promise.catch(() => {});
          deferred = { promise, resolve, reject };
          loading.set(requestId, deferred);
        }
        let cachedBody: Promise<Buffer> | undefined;
        options.onMainDocumentResponse?.({
          status,
          url: String(response.url ?? ''),
          headers,
          body() {
            cachedBody ??= (async () => {
              await deferred!.promise.catch(() => {});
              if (detached || !dbg.isAttached()) return Buffer.alloc(0);
              const result = await dbg.sendCommand('Network.getResponseBody', { requestId });
              return result.base64Encoded ? Buffer.from(String(result.body ?? ''), 'base64') : Buffer.from(String(result.body ?? ''), 'utf8');
            })();
            return cachedBody;
          },
        });
      }
    } else if (method === 'Network.loadingFinished') {
      const requestId = String(params.requestId ?? '');
      const deferred = loading.get(requestId);
      if (deferred) {
        deferred.resolve();
        setTimeout(() => loading.delete(requestId), 30_000).unref();
      }
    } else if (method === 'Network.loadingFailed') {
      const requestId = String(params.requestId ?? '');
      const deferred = loading.get(requestId);
      if (deferred) {
        deferred.reject(new Error(String(params.errorText ?? 'loading failed')));
        loading.delete(requestId);
      }
    }
  };

  const onMessage = (_event: unknown, method: string, params: Payload = {}, sessionId = '') => {
    if (detached) return;
    const redirectResponse = method === 'Network.requestWillBeSent' ? (params.redirectResponse as Payload | undefined) : undefined;
    const redirectEvent = redirectResponse
      ? { requestId: params.requestId, frameId: params.frameId, type: params.type, response: redirectResponse }
      : undefined;
    if (sessionId && emulateFlatten) {
      if (redirectEvent) {
        emitLocal('Target.receivedMessageFromTarget', {
          sessionId,
          message: JSON.stringify({ method: 'Network.responseReceived', params: redirectEvent }),
        });
      }
      emitLocal('Target.receivedMessageFromTarget', {
        sessionId,
        message: JSON.stringify({ method, params }),
      });
      return;
    }
    if (redirectEvent && !sessionId) {
      trackRootEvent('Network.responseReceived', redirectEvent);
      emitLocal('Network.responseReceived', redirectEvent);
    }
    if (!sessionId) trackRootEvent(method, params);
    emitLocal(method, params);
  };

  const onDetach = () => {
    detached = true;
    for (const entry of loading.values()) entry.reject(new Error('Target closed'));
    loading.clear();
  };

  dbg.on('message', onMessage);
  dbg.on('detach', onDetach);

  const session: ProtocolSession = {
    on(event, handler) {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    },
    async send(method, params = {}) {
      if (detached || !dbg.isAttached()) throw new Error('Target closed');
      assertAllowedCdpMethod(method);

      if (method === 'Target.setAutoAttach') {
        try {
          return await dbg.sendCommand(method, params);
        } catch {
          emulateFlatten = true;
          return await dbg.sendCommand(method, { ...params, flatten: true });
        }
      }

      if (method === 'Target.sendMessageToTarget' && emulateFlatten) {
        const targetSessionId = String(params.sessionId ?? '');
        const msg = JSON.parse(String(params.message ?? '{}')) as { id?: number; method: string; params?: Payload };
        assertAllowedCdpMethod(msg.method);
        try {
          const result = await dbg.sendCommand(msg.method, msg.params ?? {}, targetSessionId);
          emitLocal('Target.receivedMessageFromTarget', {
            sessionId: targetSessionId,
            message: JSON.stringify({ id: msg.id, result: result ?? {} }),
          });
        } catch (error) {
          emitLocal('Target.receivedMessageFromTarget', {
            sessionId: targetSessionId,
            message: JSON.stringify({ id: msg.id, error: { message: error instanceof Error ? error.message : String(error) } }),
          });
        }
        return {};
      }

      const result = await dbg.sendCommand(method, params);
      if (method === 'Page.getFrameTree' && result?.frameTree?.frame?.id) {
        mainFrameId = String(result.frameTree.frame.id);
      }
      return result ?? {};
    },
  };

  const detach = () => {
    if (detached) return;
    detached = true;
    dbg.off('message', onMessage);
    dbg.off('detach', onDetach);
    for (const entry of loading.values()) entry.reject(new Error('Target closed'));
    loading.clear();
    listeners.clear();
    if (dbg.isAttached()) {
      try {
        dbg.detach();
      } catch {}
    }
  };

  return { session, detach };
}
