import type { Source, SourceHealth } from '../../data/types';

/* The parts of this screen that are plain logic: no React, no strings. */

/** The longest repository address the backend takes. */
const MAX_ADDRESS = 2048;

/** What was typed as a repository address: the address to check, or why it is not one the backend takes. */
export type AddressReading = { readonly address: string } | { readonly problem: 'invalid' | 'insecure' | 'port' };

/**
 * A repository address as it is checked: trimmed, https, with a host, and
 * without a fragment. Written without a scheme (`plugins.example/list`, as
 * people paste them) it is taken as https. Refused as the backend refuses
 * it: not such an address at all (another scheme, a bare word, anything
 * with a space, over 2048 characters), or one that carries a user name or
 * a password (`invalid`: nothing here ever keeps a site's credentials);
 * plain http (`insecure`); a port (`port`).
 */
export function readAddress(text: string): AddressReading {
  const trimmed = text.trim();
  if (trimmed === '' || /\s/.test(trimmed)) return { problem: 'invalid' };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed);
  if (scheme && !/^https?$/i.test(scheme[1]!)) return { problem: 'invalid' };
  let url: URL;
  try {
    url = new URL(scheme ? trimmed : `https://${trimmed}`);
  } catch {
    return { problem: 'invalid' };
  }
  if (url.username || url.password) return { problem: 'invalid' };
  const host = url.hostname;
  if (!host.includes('.') && host !== 'localhost' && !host.startsWith('[')) return { problem: 'invalid' };
  if (url.protocol !== 'https:') return { problem: 'insecure' };
  if (url.port !== '') return { problem: 'port' };
  url.hash = '';
  url = normalizeRepositoryUrl(url);
  return url.href.length > MAX_ADDRESS ? { problem: 'invalid' } : { address: url.href };
}

/**
 * Converts common GitHub/Gist web file links into their raw URLs so users
 * pasting a link from a browser still land on the raw index.json.
 */
export function normalizeRepositoryUrl(url: URL): URL {
  if (/^(www\.)?github\.com$/.test(url.hostname)) {
    const match = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname);
    if (match) {
      return new URL(`https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}`);
    }
  }
  if (url.hostname === 'gist.github.com') {
    const match = /^\/([^/]+)\/([a-f0-9]+)\/raw(?:\/(.*))?$/i.exec(url.pathname);
    if (match) {
      const tail = match[3] ? `/${match[3]}` : '';
      return new URL(`https://gist.githubusercontent.com/${match[1]}/${match[2]}/raw${tail}`);
    }
  }
  return url;
}

/** Where a repository on GitHub keeps its list, the likelier place first. */
const LIST_PLACES = ['dist/index.json', 'index.json'];

/**
 * Where to look for the repository's list at an address from `readAddress`:
 * there, and only there, unless it is a page of a GitHub repository. Of that
 * the list is looked for in the branch and folder the page shows, or else in
 * the default branch (`HEAD`).
 */
export function listAddresses(address: string): readonly string[] {
  const url = new URL(address);
  if (!/^(www\.)?github\.com$/.test(url.hostname)) return [address];
  const [owner, name, page, branch, ...folder] = url.pathname.split('/').filter(Boolean);
  const repository = name?.replace(/\.git$/, '');
  if (!owner || !repository) return [address];
  const inBranch = page === 'tree' && branch ? [branch, ...folder] : ['HEAD'];
  const root = ['https://raw.githubusercontent.com', owner, repository, ...inBranch].join('/');
  return LIST_PLACES.map((place) => `${root}/${place}`);
}

/** Deduplicated repository addresses across installed sources, preserving order. */
export function uniqueRepositories(sources: readonly Pick<Source, 'address'>[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const source of sources) {
    const address = source.address?.trim();
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push(address);
  }
  return out;
}

/** The host of an address (`plugins.example`), or the text itself when it has none. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host || address;
  } catch {
    return address;
  }
}

/** `1.4` from `1.4.0`: how a required version is named in a sentence. */
export function shortVersion(version: string): string {
  return version.replace(/(\.0)+$/, '') || version;
}

/** Something this screen is doing with a source right now. */
export type Activity = 'checking' | 'verifying';

/** The one state a row shows. */
export type RowStatus = 'disabled' | 'checking' | 'verifying' | 'ok' | 'needs-verification' | 'error' | 'unknown';

/** A source that is switched off shows only that, whatever its last check found. */
export function rowStatus(
  source: { readonly enabled: boolean; readonly health: SourceHealth },
  activity?: Activity,
): RowStatus {
  if (!source.enabled) return 'disabled';
  if (activity) return activity;
  return source.health;
}

/** Splits a list in two by a test, keeping the order. */
export function partition<T>(items: readonly T[], test: (item: T) => boolean): [T[], T[]] {
  const yes: T[] = [];
  const no: T[] = [];
  for (const item of items) (test(item) ? yes : no).push(item);
  return [yes, no];
}
