// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Deep links (jfox://add-repo?url=https%3A%2F%2F...): parsed and validated strictly before
// anything is opened in the UI. A link never installs anything by itself; it only opens
// the Sources screen and runs the normal inspection preview for user confirmation.
//
// This module does not import 'electron'.
export type DeepLinkAction = { readonly kind: 'add-repo'; readonly url: string };

const MAX_TARGET_LENGTH = 2048;

export function parseDeepLink(raw: string): DeepLinkAction | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) return null;
  let outer: URL;
  try {
    outer = new URL(raw.trim());
  } catch {
    return null;
  }
  if (outer.protocol.toLowerCase() !== 'jfox:') return null;
  const action = (outer.hostname || outer.pathname.replace(/^\/+/, '')).toLowerCase();
  if (action !== 'add-repo') return null;

  const target = outer.searchParams.get('url')?.trim() ?? '';
  if (!target || target.length > MAX_TARGET_LENGTH || /\s/.test(target) || target.includes('#')) return null;

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hash) return null;
  return { kind: 'add-repo', url: parsed.href };
}

export function extractDeepLinkFromArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (typeof arg === 'string' && /^jfox:\/\//i.test(arg.trim())) return arg.trim();
  }
  return null;
}
