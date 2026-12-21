// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Shared by JFox's routes: reading a request, making source calls (inner calls that run
// a plugin) with their effect on health, and waiting up to a route's deadline.
//
// This module does not import 'electron'.
import type { FastifyRequest } from 'fastify';
import type { InnerCall, InnerResponse } from '../shell-hooks.js';
import { badRequest, internal, outcomeOf, unavailable, upstreamFailure, verificationRequired, type Outcome } from './errors.js';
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
  if (session && failure.verificationId) {
    jfox.sessions.setVerificationId(session, source.key, failure.verificationId, jfox.now());
  }
  const outcome = judge(outcomeOf(failure, source.browserMode && !jfox.capabilities.browserSources));
  jfox.health.failed(source.key, outcome);
  return { ok: false, outcome };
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
      const details = record(status.details);
      if (session && typeof details.verificationId === 'string') {
        jfox.sessions.setVerificationId(session, source.key, details.verificationId, jfox.now());
      }
      const outcome = judge(outcomeOf({ code: typeof status.code === 'string' ? status.code : 'HTTP', causeCategory: 'source' }, source.browserMode && !jfox.capabilities.browserSources));
      jfox.health.failed(source.key, outcome);
      outcomes.push(outcome);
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
