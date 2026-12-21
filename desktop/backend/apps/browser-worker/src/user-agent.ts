// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/browser-worker/src/user-agent.ts. Upstream
// read the Chromium version from Playwright's browsers.json at import time. JFox takes it
// from the Chromium it actually runs (process.versions.chrome) and configures nothing as
// an import side effect: the application calls configureChromiumUserAgent() at startup.
//
// The string keeps upstream's format, so the Node client and Chromium send the same value
// (source-host's withDefaultUserAgent uses it for native requests). It names the real
// Chromium version and does not name Electron; whether to add an Electron token is the
// owner's decision (plan: open questions).
import { configureSourceUserAgent, getSourceUserAgent } from '@hentai-park/source-host';

export function chromiumUserAgent(chromeVersion: string, platform: NodeJS.Platform = process.platform): string {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(chromeVersion)) throw new Error('Chromium version is missing or invalid');
  const system = platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

/** Sets the one user agent used by native requests and by every source session. Returns it. */
export function configureChromiumUserAgent(chromeVersion: string | undefined = process.versions.chrome): string {
  if (!chromeVersion) throw new Error('Not running inside Electron: process.versions.chrome is not set');
  const value = chromiumUserAgent(chromeVersion);
  configureSourceUserAgent(value);
  return value;
}

export { getSourceUserAgent };
