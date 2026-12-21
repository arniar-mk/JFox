// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/browser-worker/src/confirmation.ts under the
// same file and export names.
//
// Upstream's confirmPage clicked declared age-gate buttons, ticked checkboxes, filled a
// fixed birth date and answered questionnaires. JFox never acts on such a page. This
// module keeps the signature network-executor.ts calls and only reports whether a
// declared gate is visible and whether the page is ready; `acted` and `navigated` are
// always false, so a visible gate ends the hidden request with VERIFICATION_REQUIRED and
// the user confirms by hand in a visible window. The manifest fields under
// network.confirmation.auto are never read.
import type { NetworkConfirmation } from '@hentai-park/source-contract';
import { toPluginError } from '@hentai-park/source-contract';
import type { Page } from './page-shim.js';
import { READ_ONLY_PROBES } from './probes.js';

/** A navigation can destroy an evaluation context; that is a transport failure, never invalid plugin data. Unchanged from upstream. */
export function browserOperationError(error: unknown) {
  if (
    error instanceof Error &&
    /Execution context was destroyed|Cannot find context|Target (?:page|closed)|(?:page|context|browser) has been closed|Failed to fetch|NetworkError when attempting to fetch/i.test(
      error.message,
    )
  ) {
    return toPluginError({ code: 'NETWORK', details: { reason: 'RESPONSE_STREAM', transport: 'browser' } });
  }
  return toPluginError(error);
}

/**
 * Read-only gate/ready probe. `act` is accepted for signature compatibility and ignored.
 */
export async function confirmPage(
  page: Pick<Page, 'evaluate'>,
  declaration: NetworkConfirmation,
  _act: boolean,
  _timeout = 20000,
): Promise<{ gate: boolean; ready: boolean; acted: boolean; navigated: boolean }> {
  const state = await page.evaluate(READ_ONLY_PROBES.confirmState, {
    selector: declaration.selector,
    readySelector: declaration.readySelector,
  });
  return { gate: state.gate, ready: state.ready, acted: false, navigated: false };
}
