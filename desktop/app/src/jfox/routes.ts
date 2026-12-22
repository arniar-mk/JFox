// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Every JFox route (spec M8 2.3), registered in the `extend` stage of patch P7, when
// upstream's hooks and error handler exist. Each one goes on the outside allow-list with
// a body limit of 1 MiB and an audience (ShellHooks.route).
//
//   R1-R7    catalog.ts      catalogue, features, vocabulary, home, summaries, title, search
//   R8, R9   streams.ts      streams and the play address
//   R10-R11  images.ts       covers and stills
//   R12-R16  sources.ts      list, enable, check, verify, remove
//   R17-R18  repositories.ts inspect and install
//   R19-R23  here            the app lock
//   R24      here            change events
//   R25-R27  here            the network proxy and the restart it needs
//   R34-R36  here            a newer version of the app (update.ts)
//   R37-R41  here            phone access (phone/access.ts)
//   R42-R43  here            what the user keeps, shared with the phones (user-state.ts)
//
// This module does not import 'electron'.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { PhoneAccessError } from '../phone/access.js';
import type { ShellHooks } from '../shell-hooks.js';
import { body, textParam } from './calls.js';
import { registerCatalogRoutes } from './catalog.js';
import { badRequest, jfoxError, notFound, unavailable } from './errors.js';
import { registerImageRoutes } from './images.js';
import { LockError } from './lock.js';
import { registerRepositoryRoutes } from './repositories.js';
import type { Jfox } from './service.js';
import { registerSourceRoutes } from './sources.js';
import { registerStreamRoutes } from './streams.js';
import { registerSubtitleRoutes } from './subtitles.js';
import type { LockResponse, NetworkConfigResponse, PhoneAccessResponse, RestartResponse, SaveUserStateResponse, UpdateResponse, UserStateResponse, VerifyResponse } from './types.js';

function parseProxyUrl(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw badRequest('proxyUrl must be an http:// or https:// address, or null');
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > 512 || /[\s\x00-\x1f\x7f]/.test(trimmed)) {
    throw badRequest('proxyUrl must be an http:// or https:// address, or null');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw badRequest('proxyUrl must be an http:// or https:// address, or null');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw badRequest('proxyUrl must be an http:// or https:// address, or null');
  }
  return trimmed;
}

/** Turns the lock store's refusals into the envelope's codes. */
async function lockAnswer<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof LockError) {
      if (error.code === 'throttled') throw jfoxError(429, 'THROTTLED', 'too many wrong passcodes', { details: { retryAfterMs: Math.max(1, Math.ceil(error.retryAfterMs)) } });
      throw badRequest('wrong current passcode, or a new passcode that is not 4 to 8 digits');
    }
    throw error;
  }
}

const passcodeOf = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 64) throw badRequest('passcode must be a string');
  return value;
};

/** Turns the refusals of phone access into the envelope's codes. */
async function phoneAnswer(work: () => void | Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof PhoneAccessError)) throw error;
    throw error.code === 'not-found' ? notFound('no such device') : unavailable('no address of the home network can be listened on');
  }
}

export function registerJfoxRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  registerCatalogRoutes(app, hooks, jfox);
  registerStreamRoutes(app, hooks, jfox);
  registerImageRoutes(app, hooks, jfox);
  registerSourceRoutes(app, hooks, jfox);
  registerRepositoryRoutes(app, hooks, jfox);
  registerSubtitleRoutes(app, hooks, jfox);

  const base = '/api/v1/jfox';
  const any = { audience: 'any' } as const;
  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');

  // R19
  hooks.route(app, 'GET', base + '/lock', async (request, reply): Promise<LockResponse> => {
    noStore(reply);
    return jfox.lock.status(hooks.deviceOf(request));
  }, any);

  // R20
  hooks.route(app, 'POST', base + '/lock/verify', async (request, reply): Promise<VerifyResponse> => {
    const passcode = passcodeOf(body(request).passcode);
    noStore(reply);
    return { ok: await lockAnswer(() => jfox.lock.verify(passcode)) };
  }, any);

  // R21
  hooks.route(app, 'POST', base + '/lock/passcode', async (request, reply): Promise<LockResponse> => {
    const given = body(request);
    const passcode = given.passcode === null ? null : passcodeOf(given.passcode);
    const current = given.current === undefined ? undefined : passcodeOf(given.current);
    noStore(reply);
    return lockAnswer(() => jfox.lock.setPasscode(passcode, current));
  }, { audience: 'computer' });

  // R25
  hooks.route(app, 'GET', base + '/network', async (_request, reply): Promise<NetworkConfigResponse> => {
    noStore(reply);
    const saved = await jfox.networkControl.readSavedProxy();
    return {
      proxyUrl: saved,
      activeProxyUrl: jfox.networkControl.activeProxyUrl,
      restartRequired: saved !== jfox.networkControl.activeProxyUrl,
      canRestart: jfox.networkControl.canRestart,
    };
  }, { audience: 'computer' });

  // R26
  hooks.route(app, 'POST', base + '/network', async (request, reply): Promise<NetworkConfigResponse> => {
    const proxyUrl = parseProxyUrl(body(request).proxyUrl);
    noStore(reply);
    const saved = await jfox.networkControl.saveProxy(proxyUrl);
    return {
      proxyUrl: saved,
      activeProxyUrl: jfox.networkControl.activeProxyUrl,
      restartRequired: saved !== jfox.networkControl.activeProxyUrl,
      canRestart: jfox.networkControl.canRestart,
    };
  }, { audience: 'computer' });

  // R27
  hooks.route(app, 'POST', base + '/app/restart', async (request, reply): Promise<RestartResponse> => {
    body(request);
    noStore(reply);
    if (jfox.networkControl.canRestart && jfox.networkControl.restart) {
      jfox.networkControl.restart();
      return { restarting: true };
    }
    return { restarting: false };
  }, { audience: 'computer' });

  // R34
  hooks.route(app, 'GET', base + '/update', async (_request, reply): Promise<UpdateResponse> => {
    noStore(reply);
    return jfox.update.status();
  }, { audience: 'computer' });

  // R35
  hooks.route(app, 'POST', base + '/update/check', async (request, reply): Promise<UpdateResponse> => {
    body(request);
    noStore(reply);
    try {
      return await jfox.update.check();
    } catch {
      throw unavailable('the releases could not be read');
    }
  }, { audience: 'computer' });

  // R36
  hooks.route(app, 'POST', base + '/update/automatic', async (request, reply): Promise<UpdateResponse> => {
    const { automatic } = body(request);
    if (typeof automatic !== 'boolean') throw badRequest('automatic must be true or false');
    noStore(reply);
    return jfox.update.setAutomatic(automatic);
  }, { audience: 'computer' });

  // R37. A paired phone sees which devices are paired, and nothing that lets another one in.
  hooks.route(app, 'GET', base + '/phone-access', async (request, reply): Promise<PhoneAccessResponse> => {
    noStore(reply);
    return jfox.phone.status(hooks.deviceOf(request));
  }, any);

  // R38
  hooks.route(app, 'POST', base + '/phone-access/enabled', async (request, reply): Promise<PhoneAccessResponse> => {
    const { enabled } = body(request);
    if (typeof enabled !== 'boolean') throw badRequest('enabled must be true or false');
    noStore(reply);
    await phoneAnswer(() => jfox.phone.setEnabled(enabled));
    return jfox.phone.status(null);
  }, { audience: 'computer' });

  // R39-R41
  for (const [action, act] of [
    ['approve', (id: string) => jfox.phone.approve(id)],
    ['decline', (id: string) => jfox.phone.decline(id)],
    ['remove', (id: string) => jfox.phone.remove(id)],
  ] as const) {
    hooks.route(app, 'POST', base + '/phone-access/devices/:id/' + action, async (request, reply): Promise<PhoneAccessResponse> => {
      body(request);
      const id = textParam((request.params as Record<string, unknown>).id, 'id', 64);
      noStore(reply);
      await phoneAnswer(() => act(id));
      return jfox.phone.status(null);
    }, { audience: 'computer' });
  }

  // R42
  hooks.route(app, 'GET', base + '/user-state', async (request, reply): Promise<UserStateResponse> => {
    const { since } = request.query as Record<string, unknown>;
    if (since !== undefined && (typeof since !== 'string' || !/^\d{1,15}$/.test(since))) throw badRequest('since must be a revision');
    noStore(reply);
    return jfox.userState.read(since === undefined ? undefined : Number(since));
  }, any);

  // R43
  hooks.route(app, 'POST', base + '/user-state', async (request, reply): Promise<SaveUserStateResponse> => {
    const { base: revision, state } = body(request);
    if (!Number.isSafeInteger(revision) || (revision as number) < 0) throw badRequest('base must be a revision');
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw badRequest('state must be a JSON object');
    noStore(reply);
    return jfox.userState.save(revision as number, state as Record<string, unknown>);
  }, any);

  // R22
  hooks.route(app, 'POST', base + '/lock/unlock', async (request, reply): Promise<LockResponse> => {
    const passcode = passcodeOf(body(request).passcode);
    noStore(reply);
    return jfox.lock.unlock(passcode, hooks.deviceOf(request));
  }, any);

  // R23
  hooks.route(app, 'POST', base + '/lock/lock', async (request, reply): Promise<LockResponse> => {
    body(request);
    noStore(reply);
    return jfox.lock.lock(hooks.deviceOf(request));
  }, any);

  // R24: GET only; the stream hijacks its reply, and a hijacked HEAD is never answered.
  hooks.route(app, 'GET', base + '/events', async (_request, reply) => {
    jfox.events.stream(reply, jfox.keepAliveMs);
  }, { audience: 'any', head: false });
}
