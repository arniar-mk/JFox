// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Shared by JFox's routes: reading a request, making source calls (inner calls that run
// a plugin) with their effect on health, and waiting up to a route's deadline.
//
// This module does not import 'electron'.
import type { FastifyRequest } from 'fastify';
import type { InnerCall, InnerResponse } from '../shell-hooks.js';
import { badRequest, internal, outcomeOf, unavailable, upstreamFailure, verificationRequired, type Outcome, type UpstreamFailure } from './errors.js';
import type { SourceInfo } from './permissions.js';
import type { Jfox } from './service.js';

export type Value = Record<string, unknown>;
export const record = (value: unknown): Value => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Value) : {});
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const params = (request: FastifyRequest) => record(request.params);
export const query = (request: FastifyRequest) => record(request.query);

/** A JSON object body, or 400. */
export function body(request: FastifyRequest): Value {
  const given = request.body;
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw badRequest('the body must be a JSON object');
  return given as Value;
}

/** A path segment or a string field: 1 to `max` characters, or 400. */
export function textParam(value: unknown, name: string, max = 512): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) throw badRequest(name + ' must be 1 to ' + max + ' characters');
  return value;
}

/** One path segment of an inner address, encoded so that no value can name another route. */
export const segment = (value: string) => encodeURIComponent(value);

export const ok = (response: InnerResponse) => response.status >= 200 && response.status < 300;

/**
 * The route's own inner request was wrong, or upstream refused it for capacity: neither
 * is a source's failure. Throws what the route answers then (spec M8 2.2); otherwise
 * returns the outcome for the source.
 */
export function judge(outcome: Outcome): Outcome {
  if (outcome.kind === 'defect') throw internal('an inner request was refused as malformed');
  if (outcome.kind === 'capacity') throw unavailable('upstream refused an inner call for capacity');
  return outcome;
}

/** The result of one source call: the answer, or what its failure meant. */
export type SourceResult = { readonly ok: true; readonly json: Value } | { readonly ok: false; readonly outcome: Outcome };

/** An inner call that runs a plugin: its answer sets the source's health (spec M8 2.2). */
export async function sourceCall(jfox: Jfox, source: SourceInfo, response: Promise<InnerResponse>, session?: string): Promise<SourceResult> {
  const answer = await response;
  const failure = upstreamFailure(answer);
  if (!failure) {
    jfox.health.ok(source.key);
    return { ok: true, json: record(answer.json) };
  }
  return { ok: false, outcome: sourceFailed(jfox, source, failure, session) };
}

type SourceFailure = Pick<UpstreamFailure, 'code' | 'causeCategory' | 'verificationId'>;

/** What the failure of a source means, with its effect on health. */
function sourceFailed(jfox: Jfox, source: SourceInfo, failure: SourceFailure, session?: string): Outcome {
  if (session && failure.verificationId) {
    jfox.sessions.setVerificationId(session, source.key, failure.verificationId, jfox.now());
  }
  const outcome = judge(outcomeOf(failure, source.browserMode && !jfox.capabilities.browserSources));
  jfox.health.failed(source.key, outcome);
  return outcome;
}

/** The failure in the status of a source, in the answer to a search. */
function statusFailure(status: Value): SourceFailure {
  const { verificationId } = record(status.details);
  return { code: typeof status.code === 'string' ? status.code : 'HTTP', causeCategory: 'source', ...(typeof verificationId === 'string' ? { verificationId } : {}) };
}

/**
 * POST /api/v1/search: its health effects come per source, in `sources[]` of a 200 or in
 * `details.sources` when every source failed. Returns the items (absorbed by the caller)
 * or the outcomes of the sources that failed.
 */
export async function searchCall(
  jfox: Jfox,
  call: InnerCall,
  request: Value,
  session?: string,
): Promise<{ readonly items: unknown[] | null; readonly outcomes: Outcome[]; readonly nextCursor: string | null }> {
  const answer = await call('POST', '/api/v1/search', request);
  const failure = upstreamFailure(answer);
  const statuses = failure ? list(record(record(record(answer.json).error).details).sources) : list(record(answer.json).sources);
  const sources = jfox.sources();
  const outcomes: Outcome[] = [];
  for (const raw of statuses) {
    const status = record(raw);
    const source = sources.get(String(status.source));
    if (!source) continue;
    if (status.status === 'error') {
      outcomes.push(sourceFailed(jfox, source, statusFailure(status), session));
    } else {
      jfox.health.ok(source.key);
    }
  }
  if (!failure) {
    const rawNext = record(record(answer.json).page).nextCursor;
    return {
      items: list(record(answer.json).items),
      outcomes,
      nextCursor: typeof rawNext === 'string' && rawNext ? rawNext : null,
    };
  }
  // The whole call failed without per-source statuses: one outcome for the request.
  if (!statuses.length) outcomes.push(judge(outcomeOf(failure, false)));
  return { items: null, outcomes, nextCursor: null };
}

/** A page of a list of one source: what it finds for a word, a page it keeps of somebody or something, or a feed. */
export interface ListPage {
  /** null: the source failed. */
  readonly items: readonly unknown[] | null;
  /** Where the list goes on; null at its end, or when the source failed. */
  readonly next: string | null;
  /** What was wrong. A search can fail after it has found something. */
  readonly failure?: { readonly code: string; readonly outcome: Outcome };
  /** Upstream no longer knows the cursor: it keeps one for ten minutes, or until the source is set up anew. */
  readonly lost?: true;
}

/** Reads the answer to POST /api/v1/search or GET /api/v1/works for one source, with its effect on health. `cursor`: the one it was asked with. */
export function listPage(jfox: Jfox, source: SourceInfo, cursor: string, answer: InnerResponse, session?: string): ListPage {
  const failure = upstreamFailure(answer);
  if (cursor && failure?.code === 'BAD_REQUEST') return { items: null, next: null, lost: true };
  if (failure) return { items: null, next: null, failure: { code: failure.code, outcome: sourceFailed(jfox, source, failure, session) } };
  const json = record(answer.json);
  const { nextCursor } = record(json.page);
  const page = { items: list(json.items), next: typeof nextCursor === 'string' && nextCursor ? nextCursor : null };
  const status = list(json.sources).map(record).find((row) => row.status === 'error');
  if (status) {
    const cut = statusFailure(status);
    return { ...page, failure: { code: cut.code, outcome: sourceFailed(jfox, source, cut, session) } };
  }
  jfox.health.ok(source.key);
  return page;
}

/** Nothing succeeded: needs-verification when any source asked for it, else unavailable. */
export function nothingSucceeded(outcomes: readonly Outcome[], problems: ReadonlyArray<{ source: string; problem: string }> = []): Error {
  if (outcomes.some((outcome) => outcome.kind === 'verification')) return verificationRequired('the sources ask for verification');
  return unavailable('no source answered', { problems });
}

/**
 * Waits for `promise` until `deadline` (an absolute time, or Infinity for no deadline);
 * undefined when it did not settle by then.
 */
export function until<T>(promise: Promise<T>, deadline: number, now: () => number): Promise<T | undefined> {
  if (deadline === Infinity) return promise;
  const left = deadline - now();
  if (left <= 0) {
    // Not waited for: what it does still counts (index, health), a failure of it nowhere.
    promise.catch(() => {});
    return Promise.resolve(undefined);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), left);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Runs `work` over `items`, at most `limit` at a time, in order of start. */
export async function inBatches<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

/** Whether the source worked the last time it was asked. */
export function isHealthy(jfox: Jfox, source: string): boolean {
  const health = jfox.health.get(source)?.health;
  return health !== 'error' && health !== 'needs-verification';
}

/** How long a request still waits for the slower sources: when it has enough to answer with, and when it has something. */
const ENOUGH_MS = 1_500;
const SOMETHING_MS = 5_000;
export type Gathered = 'nothing' | 'something' | 'enough';
/** Tells until when the rest is worth waiting for. */
export type Patience<T> = (open: ReadonlySet<T>) => number;

/**
 * As long as there is nothing, until `deadline`. After that nobody waits long, least of all
 * for a source that did not work the last time either.
 */
export function patience<T extends { readonly source: string }>(jfox: Jfox, deadline: number, gathered: (open: ReadonlySet<T>) => Gathered): Patience<T> {
  let something: number | undefined;
  let enough: number | undefined;
  return (open) => {
    const state = gathered(open);
    if (state === 'nothing') return deadline;
    const now = jfox.now();
    something ??= now;
    if (state === 'enough') enough ??= now;
    if (enough !== undefined) return Math.min(deadline, enough + ENOUGH_MS);
    return Math.min(deadline, something + ([...open].some(({ source }) => isHealthy(jfox, source)) ? SOMETHING_MS : ENOUGH_MS));
  };
}

/** How many calls of one request one source gets at a time. It works on six at once, and there are other requests. */
const AT_ONCE = 4;

/**
 * Does `work`, which never fails, for all of these at once, for those of one source a few at
 * a time. How long that is worth waiting for is asked again whenever one is done. What is not
 * done by then goes on by itself, but nothing more is begun: `work` can ask whether it is over.
 */
export async function together<T extends { readonly source: string }>(
  items: readonly T[],
  work: (item: T, isOver: () => boolean) => Promise<unknown>,
  patient: Patience<T>,
  now: () => number,
): Promise<void> {
  const open = new Set(items);
  let over = false;
  let done = () => {};
  for (const source of new Set(items.map((item) => item.source))) {
    void inBatches(items.filter((item) => item.source === source), AT_ONCE, async (item) => {
      if (over) return;
      await work(item, () => over);
      open.delete(item);
      done();
    });
  }
  while (open.size && !over) {
    const next = new Promise<true>((resolve) => {
      done = () => resolve(true);
    });
    over = (await until(next, patient(open), now)) === undefined;
  }
}
