// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The only addresses the interface may open in the system browser: pages of JFox's own
// public repository (its source code, its releases). windows.ts asks before it hands
// anything to the system; every other new window stays denied.
//
// This module does not import 'electron'.

export const PROJECT_PAGE = 'https://github.com/arniar-mk/JFox';
export const RELEASES_PAGE = PROJECT_PAGE + '/releases/latest';
export const RELEASES_API = 'https://api.github.com/repos/arniar-mk/JFox/releases/latest';

/** The address in canonical form when it is a page of the project, else `null`. */
export function projectAddress(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const page = new URL(PROJECT_PAGE);
  const inside = url.pathname === page.pathname || url.pathname.startsWith(page.pathname + '/');
  return url.host === page.host && inside ? url.href : null;
}
