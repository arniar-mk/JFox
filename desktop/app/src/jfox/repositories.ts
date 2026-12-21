// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Adding sources from a repository (spec M8 5.1-5.3):
//
//   R17  POST /api/v1/jfox/repositories/inspect    the repository's plugins, each previewed:
//                                                  hosts, permissions, state; installs nothing
//   R18  POST /api/v1/jfox/repositories/install    the confirmed ids, all or nothing
//
// Upstream downloads the exact bytes, checks them against the index's SHA-256 and inspects
// the manifest in the sandboxed runner (repository-preview); what it hands back is an
// install candidate that lives 15 minutes. JFox keeps the live candidates per (repository,
// key) and reuses one while its bytes, version and the installed version are unchanged,
// so six inspections in a row still fit upstream's 24 live candidates.
//
// A confirmation installs what its dialog showed, and nothing else: each inspection whose
// answer was sent records, per plugin, the exact candidate behind its row, and R18
// installs those candidates by id (renewed, when they are about to expire, only with the
// same bytes). Candidates a later inspection previewed are reused by inspections only.
//
// Installing is all or nothing: new plugins first, then updates; on the first failure
// what this request did is undone in reverse (an update rolled back, a new plugin removed).
//
// This module does not import 'electron'.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { PLUGIN_COMPATIBILITY_VERSION } from '../../../packages/core/dist/index.js';
import type { InnerCall, ShellHooks } from '../shell-hooks.js';
import { body, inBatches, list, ok, record, until, type Value } from './calls.js';
import { badRequest, conflict, internal, unavailable, upstreamFailure } from './errors.js';
import { added, derive, provides } from './permissions.js';
import { requestKey, type Candidate, type InspectedPlugin, type Inspection, type Jfox } from './service.js';
import { probe, toSource, upstreamSources } from './sources.js';
import type { InspectResponse, InstallResponse, PluginPreview, RepositoryProblem, SourceRole } from './types.js';

export const MAX_ADDRESS = 2048;
/** More entries and failures than one confirmation shows (and upstream keeps 24 candidates). */
export const MAX_PLUGINS = 16;
export const PREVIEWS_AT_ONCE = 4;
/** A candidate that expires sooner than this is renewed before use. */
export const CANDIDATE_MARGIN_MS = 60_000;

/** Validates a repository address (spec M8 5.1 step 1) and returns it canonical (URL.href, as upstream does). */
export function repositoryAddress(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > MAX_ADDRESS || value.includes('#')) throw badRequest('the address must be an https address without a fragment');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw badRequest('the address is not a URL');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) throw badRequest('the address must be https, without credentials, port or fragment');
  return url.href;
}

const release = (value: string) => value.split('.').map((part) => Number(part));
/** a > b for x.y.z versions. */
export function newerThan(a: string, b: string): boolean {
  const left = release(a);
  const right = release(b);
  for (let index = 0; index < 3; index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

interface Entry {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly sha256: string;
  readonly minAppVersion: string;
  readonly metadataOnly: boolean;
}
const entryOf = (raw: unknown): Entry => {
  const value = record(raw);
  return {
    key: String(value.key),
    name: typeof value.name === 'string' ? value.name : String(value.key),
    version: typeof value.version === 'string' ? value.version : '',
    sha256: typeof value.sha256 === 'string' ? value.sha256 : '',
    minAppVersion: typeof value.minAppVersion === 'string' ? value.minAppVersion : '0.0.0',
    metadataOnly: value.metadataOnly === true,
  };
};

const UNREACHABLE = new Set(['BLOCKED', 'PRIVATE_ADDRESS', 'NETWORK', 'TIMEOUT', 'HTTP', 'RATE_LIMITED', 'CANCELLED']);
const UNREADABLE = new Set(['BAD_REQUEST', 'INVALID_MANIFEST', 'PARSE', 'CONFIG']);

/** Thrown inside an inspection when the whole inspection answers a problem. */
export class Problem extends Error {
  constructor(readonly problem: RepositoryProblem) {
    super(problem);
  }
}

const candidateKey = (address: string, key: string) => address + '\n' + key;

/** An inspection R18 may still install from; its candidates are renewed when they expire. */
export const INSPECTION_TTL_MS = 60 * 60 * 1000;

/** Keeps a live candidate for the next inspection; candidates that have expired go first. */
export function holdCandidate(jfox: Pick<Jfox, 'now' | 'candidates'>, candidate: Candidate): void {
  for (const [key, held] of jfox.candidates) if (held.expiresAt <= jfox.now()) jfox.candidates.delete(key);
  jfox.candidates.set(candidateKey(candidate.address, candidate.key), candidate);
}

/** Records an inspection whose answer was sent; records past INSPECTION_TTL_MS go first. */
export function recordInspection(jfox: Pick<Jfox, 'now' | 'inspections'>, address: string, plugins: Map<string, InspectedPlugin>): void {
  for (const [key, inspection] of jfox.inspections) if (jfox.now() - inspection.at >= INSPECTION_TTL_MS) jfox.inspections.delete(key);
  jfox.inspections.set(address, { at: jfox.now(), plugins });
}

/** The browser rule (spec M8 5.2): while JFox has no browser transport, such a plugin is not installed. */
const needsBrowser = (jfox: Jfox, manifest: Value) => !jfox.capabilities.browserSources && derive(manifest).permissions.includes('browser');

/** The repository's index: { url (canonical), entries, failures }, or a Problem. */
async function readIndex(call: InnerCall, address: string): Promise<{ url: string; entries: Entry[]; failures: string[] }> {
  const answer = await call('POST', '/api/v1/source-packages/repository', { url: address });
  const failure = upstreamFailure(answer);
  if (failure) throw new Problem(UNREADABLE.has(failure.code) ? 'unreadable' : 'unreachable');
  const json = record(answer.json);
  return { url: typeof json.url === 'string' ? json.url : address, entries: list(json.entries).map(entryOf), failures: Object.keys(record(json.failures)) };
}

/** A new candidate from upstream (repository-preview), or what its refusal means. The caller decides whether to keep it. */
async function preview(call: InnerCall, address: string, key: string): Promise<Candidate | { refused: string }> {
  const answer = await call('POST', '/api/v1/source-packages/repository-preview', { url: address, key });
  const failure = upstreamFailure(answer);
  if (failure) return { refused: failure.code };
  const json = record(answer.json);
  return {
    address,
    key,
    candidateId: String(json.candidateId),
    sha256: String(json.sha256),
    version: String(json.version),
    currentVersion: typeof json.currentVersion === 'string' ? json.currentVersion : null,
    expiresAt: Number(json.expiresAt),
    manifest: record(json.manifest),
  };
}

function row(entry: Entry, state: PluginPreview['state'], extra: Partial<PluginPreview> = {}): PluginPreview {
  return {
    id: entry.key,
    name: entry.name,
    role: entry.metadataOnly ? 'metadata' : 'video',
    version: entry.version,
    provides: [],
    hosts: [],
    permissions: [],
    requires: null,
    state,
    current: null,
    added: null,
    rejection: null,
    ...extra,
  };
}

/** The fields a manifest gives a row. */
function fromManifest(manifest: Value): Pick<PluginPreview, 'name' | 'role' | 'version' | 'provides' | 'hosts' | 'permissions'> {
  const derived = derive(manifest);
  return {
    name: typeof manifest.name === 'string' ? manifest.name : '',
    role: (manifest.metadataOnly === true ? 'metadata' : 'video') as SourceRole,
    version: typeof manifest.version === 'string' ? manifest.version : '',
    provides: provides(manifest),
    hosts: derived.hosts,
    permissions: derived.permissions,
  };
}

/**
 * R17's work (spec M8 5.1); a Problem when the whole inspection answers one.
 *
 * Every candidate previewed is kept for the next inspection to reuse, whatever this one
 * answers (a later preview refused for capacity makes the whole answer `unreachable`, and
 * the next try should not preview everything again). What R18 may install is recorded
 * apart: per plugin, the exact candidate its row showed, and only for an inspection that
 * finished and whose answer is still `wanted()` (the route has not answered without it).
 */
export async function inspectRepository(jfox: Jfox, call: InnerCall, given: string, wanted: () => boolean = () => true): Promise<InspectResponse> {
  const index = await readIndex(call, given);
  const address = index.url;
  const total = index.entries.length + index.failures.length;
  if (total === 0) throw new Problem('empty');
  if (total > MAX_PLUGINS) throw new Problem('too-large');
  const installed = new Map((await upstreamSources(call)).map((item) => [String(item.source), item]));
  const registry = jfox.sources();
  const rows: Array<PluginPreview | null> = index.entries.map(() => null);
  const pending: Array<{ at: number; entry: Entry }> = [];
  index.entries.forEach((entry, at) => {
    const current = installed.get(entry.key);
    if (current && record(current.candidate).sha256 === entry.sha256) {
      rows[at] = row(entry, 'installed', { ...fromManifest(record(current.manifest)), current: typeof current.version === 'string' ? current.version : null });
    } else if (current && registry.get(entry.key)?.address !== address) {
      // A repository never replaces a source that came from somewhere else.
      rows[at] = row(entry, 'rejected', { rejection: 'other-repository' });
    } else if (newerThan(entry.minAppVersion, PLUGIN_COMPATIBILITY_VERSION)) {
      rows[at] = row(entry, 'incompatible');
    } else {
      pending.push({ at, entry });
    }
  });
  const previews = await inBatches(pending, PREVIEWS_AT_ONCE, async ({ at, entry }) => {
    const current = installed.get(entry.key);
    const currentVersion = typeof current?.version === 'string' ? current.version : null;
    const held = jfox.candidates.get(candidateKey(address, entry.key));
    const reusable = held && held.sha256 === entry.sha256 && held.version === entry.version && held.currentVersion === currentVersion && held.expiresAt - jfox.now() > CANDIDATE_MARGIN_MS;
    if (reusable) return { at, entry, candidate: held, current };
    const candidate = await preview(call, address, entry.key);
    if (!('refused' in candidate)) holdCandidate(jfox, candidate);
    return { at, entry, candidate, current };
  });
  const shown = new Map<string, Candidate>();
  for (const { at, entry, candidate, current } of previews) {
    if ('refused' in candidate) {
      if (candidate.refused === 'INCOMPATIBLE') rows[at] = row(entry, 'incompatible');
      else if (UNREACHABLE.has(candidate.refused)) throw new Problem('unreachable');
      else rows[at] = row(entry, 'rejected', { rejection: 'checks' });
      continue;
    }
    const manifest = candidate.manifest;
    shown.set(entry.key, candidate);
    rows[at] =
      candidate.currentVersion === null
        ? row(entry, 'new', fromManifest(manifest))
        : row(entry, 'update', { ...fromManifest(manifest), current: candidate.currentVersion, added: added(record(current?.manifest), manifest) });
  }
  const plugins = [...rows.filter((item): item is PluginPreview => item !== null), ...index.failures.map((key) => row({ key, name: key, version: '', sha256: '', minAppVersion: '0.0.0', metadataOnly: false }, 'rejected', { rejection: 'checks' }))];
  if (wanted()) recordInspection(jfox, address, new Map(plugins.map((plugin) => [plugin.id, { state: plugin.state, candidate: shown.get(plugin.id) ?? null }])));
  if (plugins.some((plugin) => plugin.state === 'new' || plugin.state === 'update')) return { status: 'ok', repository: { address, plugins } };
  // A plugin rejected because another repository installed it is shown (ok), not called a
  // hash mismatch: the dialog lists it with its reason.
  const problem: RepositoryProblem | null = plugins.every((plugin) => plugin.state === 'installed')
    ? 'installed'
    : !plugins.some((plugin) => plugin.state === 'rejected')
      ? 'incompatible'
      : !plugins.some((plugin) => plugin.state === 'incompatible' || plugin.rejection === 'other-repository')
        ? 'hash-mismatch'
        : null;
  return problem ? { status: 'problem', problem, requires: null } : { status: 'ok', repository: { address, plugins } };
}

interface Applied {
  readonly key: string;
  readonly update: boolean;
}

/**
 * R18, before anything is installed: the installed versions are still the ones shown, and
 * each candidate about to expire is renewed, only with the bytes, version and installed
 * version that were shown and without the browser. A renewal that passes is kept (and
 * recorded); one that does not is never used.
 */
async function prepare(jfox: Jfox, call: InnerCall, address: string, inspection: Inspection, shown: readonly Candidate[]): Promise<Candidate[]> {
  const versions = new Map((await upstreamSources(call)).map((item) => [String(item.source), typeof item.version === 'string' ? item.version : null]));
  let index: Awaited<ReturnType<typeof readIndex>> | undefined;
  const ready: Candidate[] = [];
  for (const candidate of shown) {
    const id = candidate.key;
    if ((versions.get(id) ?? null) !== candidate.currentVersion) throw conflict('the installed version changed since the inspection: ' + id, { id });
    if (candidate.expiresAt - jfox.now() > CANDIDATE_MARGIN_MS) {
      ready.push(candidate);
      continue;
    }
    try {
      index ??= await readIndex(call, address);
    } catch (error) {
      if (error instanceof Problem) throw conflict('the repository cannot be read again', { id });
      throw error;
    }
    const entry = index.entries.find((item) => item.key === id);
    if (!entry || entry.sha256 !== candidate.sha256 || entry.version !== candidate.version) throw conflict('the repository changed since the inspection: ' + id, { id });
    const renewed = await preview(call, address, id);
    if ('refused' in renewed) throw renewed.refused === 'RATE_LIMITED' ? unavailable('upstream holds too many candidates') : conflict('the candidate could not be renewed: ' + id, { id });
    if (renewed.sha256 !== candidate.sha256 || renewed.version !== candidate.version || renewed.currentVersion !== candidate.currentVersion || needsBrowser(jfox, renewed.manifest)) {
      throw conflict('the candidate changed: ' + id, { id });
    }
    holdCandidate(jfox, renewed);
    const plugin = inspection.plugins.get(id);
    if (plugin) inspection.plugins.set(id, { ...plugin, candidate: renewed });
    ready.push(renewed);
  }
  return ready;
}

/**
 * R18's work (spec M8 5.3): installs exactly the candidates the last inspection of the
 * address showed, all or nothing. `deadline` applies before the first install only: past
 * it nothing is installed, now or later (503). Once installing has begun, it runs to the
 * end and the answer says what happened. Each installed source is then checked once with
 * R14's probe; the answer waits for those checks until `deadline` at most.
 */
export async function installPlugins(jfox: Jfox, call: InnerCall, address: string, ids: readonly string[], deadline = Infinity, session?: string): Promise<InstallResponse> {
  const inspection = jfox.inspections.get(address);
  if (!inspection || jfox.now() - inspection.at >= INSPECTION_TTL_MS) throw conflict('no inspection of this address to install from');
  const shown = ids.map((id) => {
    const plugin = inspection.plugins.get(id);
    if (!plugin?.candidate || (plugin.state !== 'new' && plugin.state !== 'update') || needsBrowser(jfox, plugin.candidate.manifest)) throw conflict('not installable from the last inspection: ' + id, { id });
    return plugin.candidate;
  });
  const candidates = await until(prepare(jfox, call, address, inspection, shown), deadline, jfox.now);
  if (!candidates) throw unavailable('the install could not start in time; nothing was installed');
  // New plugins first, then updates; each group in index order.
  const order = [...inspection.plugins.keys()];
  const ordered = [...candidates].sort((a, b) => Number(a.currentVersion !== null) - Number(b.currentVersion !== null) || order.indexOf(a.key) - order.indexOf(b.key));
  const applied: Applied[] = [];
  for (const candidate of ordered) {
    const answer = await call('POST', '/api/v1/source-packages/install', {
      source: candidate.key,
      candidateId: candidate.candidateId,
      expectedSha256: candidate.sha256,
      expectedVersion: candidate.version,
      expectedCurrentVersion: candidate.currentVersion,
      confirmed: true,
      requestKey: requestKey(),
    });
    // A candidate that was tried is not tried again: installed, or refused, it is spent.
    jfox.candidates.delete(candidateKey(address, candidate.key));
    const plugin = inspection.plugins.get(candidate.key);
    if (plugin) inspection.plugins.set(candidate.key, { ...plugin, candidate: null });
    const failure = upstreamFailure(answer);
    if (!failure) {
      applied.push({ key: candidate.key, update: candidate.currentVersion !== null });
      jfox.invalidate(candidate.key);
      continue;
    }
    await undo(jfox, call, applied);
    // JFox always confirms: CONFIRM_REQUIRED can only be a defect of JFox's own request.
    if (failure.code === 'CONFIRM_REQUIRED' || failure.code === 'BAD_REQUEST') throw internal('the install request was refused as malformed');
    throw failure.code === 'CONFLICT' || failure.code === 'NOT_FOUND' ? conflict('the install was refused: ' + candidate.key, { id: candidate.key }) : unavailable('the install failed: ' + candidate.key, { id: candidate.key });
  }
  jfox.reconcile();
  for (const done of applied) {
    if (done.update) jfox.titles.resetDetails(done.key);
  }
  jfox.events.emit('sources');
  // Each installed source is checked once (spec M8 5.5), so that it is not shown unchecked
  // after Home has already used it; a check not back by the deadline still writes its
  // health (and the `sources` event) afterwards.
  const installed = jfox.sources();
  const checks = inBatches(applied, PREVIEWS_AT_ONCE, async ({ key }) => {
    const source = installed.get(key);
    if (source) await probe(jfox, call, source, session).catch(() => false);
  });
  await until(checks, deadline, jfox.now);
  const items = await upstreamSources(call);
  return { sources: items.filter((item) => applied.some((done) => done.key === item.source)).map((item) => toSource(jfox, item)) };
}

/** Undoes, in reverse order, what one install request did. Throws 500 naming what stayed changed. */
async function undo(jfox: Jfox, call: InnerCall, applied: readonly Applied[]): Promise<void> {
  const left: string[] = [];
  for (const done of [...applied].reverse()) {
    const answer = done.update
      ? await call('POST', '/api/v1/sources/' + encodeURIComponent(done.key) + '/update', { action: 'rollback', requestKey: requestKey() })
      : await call('DELETE', '/api/v1/sources/' + encodeURIComponent(done.key), { requestKey: requestKey() });
    jfox.invalidate(done.key);
    if (!ok(answer)) left.push(done.key);
  }
  jfox.reconcile();
  if (applied.length) jfox.events.emit('sources');
  if (left.length) {
    console.error('[jfox] an install was not undone completely; changed: ' + left.join(', '));
    throw internal('the install could not be undone', { undo: left });
  }
}

export function registerRepositoryRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  const base = '/api/v1/jfox/repositories';
  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');

  // R17
  hooks.route(
    app,
    'POST',
    base + '/inspect',
    async (request, reply): Promise<InspectResponse> => {
      const address = repositoryAddress(body(request).address);
      const call = hooks.inner(app, request, reply, { budget: 18 });
      noStore(reply);
      // An inspection that finishes after the answer was sent was shown to nobody: not recorded.
      let late = false;
      const work = inspectRepository(jfox, call, address, () => !late).catch((error: unknown): InspectResponse => {
        if (error instanceof Problem) return { status: 'problem', problem: error.problem, requires: null };
        throw error;
      });
      const answer = await until(work, jfox.now() + jfox.deadlines.repository, jfox.now);
      late = answer === undefined;
      return answer ?? { status: 'problem', problem: 'unreachable', requires: null };
    },
    { audience: 'computer' },
  );

  // R18
  hooks.route(
    app,
    'POST',
    base + '/install',
    async (request, reply): Promise<InstallResponse> => {
      const given = body(request);
      const address = repositoryAddress(given.address);
      const ids = given.ids;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_PLUGINS || ids.some((id) => typeof id !== 'string' || id.length < 1 || id.length > 128) || new Set(ids).size !== ids.length) {
        throw badRequest('ids must be 1 to ' + MAX_PLUGINS + ' distinct plugin ids');
      }
      // Worst path: the source list, the index once, 16 renewals, 16 installs, 16 checks and
      // the source list again (a failure instead makes at most 15 undos, and no check).
      const call = hooks.inner(app, request, reply, { budget: 51 });
      const session = hooks.sessionOf(request, reply);
      noStore(reply);
      return installPlugins(jfox, call, address, ids as string[], jfox.now() + jfox.deadlines.repository, session);
    },
    { audience: 'computer' },
  );
}
