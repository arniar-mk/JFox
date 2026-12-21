// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/browser-worker/src/challenge.ts under the
// same file and export names.
//
// Upstream's waitForChallenge polled a hidden page until a challenge cleared by itself
// and clicked the challenge checkbox up to three times. JFox does neither. This module
// keeps the signature network-executor.ts calls and classifies the main document once
// (hidden-page rules H2 and H3): any challenge, firewall block, or refusal status (403,
// 429, 503) fails immediately so the user can complete verification by hand in a visible
// window.
import { toAbortError } from '@hentai-park/source-contract';
import { responseChallenge } from '@hentai-park/source-host';
import type { Page, Response } from './page-shim.js';
import { READ_ONLY_PROBES } from './probes.js';

/** Error shape of a verification that did not complete. Unchanged from upstream (error mapping only). */
export const challengeFailure = (code: string, stage: string) =>
  Object.assign(new Error('Site verification did not complete'), {
    code,
    retryable: false,
    details: { reason: code === 'BLOCKED' ? 'FIREWALL_BLOCKED' : 'SITE_CHALLENGE', stage },
  });

/**
 * Classifies the current main document once (hidden-page rules H2 and H3).
 * Never polls, never waits for a page to change, and never sends input.
 */
export async function waitForChallenge(
  page: Page,
  response: () => Response | undefined,
  signal: AbortSignal,
  stage: string,
  _deadline: number,
  _challengeDeadlineAt?: number,
): Promise<void> {
  if (signal.aborted) throw toAbortError(signal);
  if (page.isClosed()) throw challengeFailure('VERIFICATION_REQUIRED', stage);

  const doc = response();
  if (!doc) return;

  const status = doc.status();
  const headers = await doc.allHeaders();
  let body = '';
  try {
    const snap = await page.evaluate(READ_ONLY_PROBES.documentSnapshot);
    body = snap.body;
  } catch {
    try {
      body = (await doc.body()).toString('utf8');
    } catch {
      body = '';
    }
  }
  if (signal.aborted) throw toAbortError(signal);

  const classified = responseChallenge({ status, headers, body });
  if (classified) throw challengeFailure(classified, stage);

  // Rule H3: unrecognised refusal or interstitial status fails immediately without waiting.
  if (status === 503 || status === 429) throw challengeFailure('VERIFICATION_REQUIRED', stage);
  if (status === 403) throw challengeFailure('BLOCKED', stage);
}
