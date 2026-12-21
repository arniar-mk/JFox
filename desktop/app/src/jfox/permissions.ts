// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// What JFox reads from a plugin's manifest (spec M8 5.4): the hosts and permissions a
// plugin asks for (`derive`, the same manifest fields upstream's permissionChanges reads),
// whether it needs the browser transport, what it provides, and the facts of an installed
// source the title service and the routes need (`sourceInfo`).
//
// Pure functions of a manifest; this module does not import 'electron'.
import type { SourceCapability, SourcePermission } from './types.js';

type Manifest = Record<string, unknown>;
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []);

/** A manifest declares a browser network, image or media mode: it needs M6 to work. */
export function browserMode(manifest: Manifest): boolean {
  return ['network', 'imageNetwork', 'media'].some((key) => record(manifest[key]).mode === 'browser');
}

export interface Derived {
  readonly hosts: readonly string[];
  readonly permissions: readonly SourcePermission[];
}

/** Every host a plugin may contact and what it asks to be allowed to do. */
export function derive(manifest: Manifest): Derived {
  const media = record(manifest.media);
  const account = record(manifest.account);
  const hosts = [
    ...strings(manifest.domains),
    ...strings(media.domains),
    ...strings(record(manifest.imageNetwork).domains),
    ...strings(manifest.navigationDomains),
    ...strings(manifest.frameDomains),
    ...strings(account.loginDomains),
    ...strings(record(manifest.chat).domains),
    ...strings(media.referrerDomains),
  ];
  const network = record(manifest.network);
  const hasAccount = manifest.account !== undefined && manifest.account !== null;
  const permissions: SourcePermission[] = [];
  if (browserMode(manifest)) permissions.push('browser');
  if (network.mode === 'auto' || network.mode === 'browser' || network.confirmation !== undefined || hasAccount) permissions.push('verification');
  if (hasAccount) permissions.push('session');
  if (strings(account.localStorageKeys).length) permissions.push('storage');
  return { hosts: [...new Set(hosts)].sort(), permissions };
}

/** What `derive(next)` has and `derive(previous)` has not. */
export function added(previous: Manifest, next: Manifest): Derived {
  const before = derive(previous);
  const after = derive(next);
  return {
    hosts: after.hosts.filter((host) => !before.hosts.includes(host)),
    permissions: after.permissions.filter((permission) => !before.permissions.includes(permission)),
  };
}

const capabilitiesOf = (manifest: Manifest) => record(manifest.capabilities);

/** The capabilities a plugin declares, as JFox shows them. */
export function provides(manifest: Manifest): SourceCapability[] {
  const caps = capabilitiesOf(manifest);
  const metadataOnly = manifest.metadataOnly === true;
  const out: SourceCapability[] = [];
  if (caps.videos === true) out.push('streams');
  if (metadataOnly || caps.metadataSearch === true) out.push('codes');
  if (caps.detail === true || caps.metadataDetail === true) out.push('cast', 'series');
  if (caps.thumbnails === true || caps.metadataDetail === true) out.push('stills');
  if (caps.rankings === true) out.push('charts');
  return out;
}

/** An installed source as the title service and the routes see it. */
export interface SourceInfo {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly enabled: boolean;
  /** Position in upstream's registry list: the source order of every precedence rule. */
  readonly order: number;
  readonly role: 'video' | 'metadata';
  /** manifest.type is 'video' and its category is not 'anime': its video works become titles. */
  readonly liveAction: boolean;
  readonly category: string;
  /** manifest.language, or 'ja'. */
  readonly language: string;
  readonly browserMode: boolean;
  /** The capability names the manifest declares (search, feed, detail, videos, metadataSearch, …). */
  readonly capabilities: ReadonlySet<string>;
  readonly feeds: readonly string[];
  readonly defaultFeed: string | null;
  readonly manifest: Manifest;
  /** Where it was installed from: origin.repository, else origin.url, else null. */
  readonly address: string | null;
}

export interface RegistryRecord {
  readonly source: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly manifest: unknown;
  readonly origin?: { readonly url?: string; readonly repository?: string } | undefined;
}

export function sourceInfo(item: RegistryRecord, order: number): SourceInfo {
  const manifest = record(item.manifest);
  const caps = capabilitiesOf(manifest);
  const feeds = (Array.isArray(manifest.feeds) ? manifest.feeds : []).map((feed) => record(feed).key).filter((key): key is string => typeof key === 'string' && key !== '');
  const category = typeof manifest.category === 'string' ? manifest.category : '';
  return {
    key: item.source,
    name: typeof manifest.name === 'string' ? manifest.name : item.source,
    version: item.version,
    enabled: item.enabled,
    order,
    role: manifest.metadataOnly === true ? 'metadata' : 'video',
    liveAction: manifest.type === 'video' && category !== 'anime',
    category,
    language: typeof manifest.language === 'string' && manifest.language ? manifest.language : 'ja',
    browserMode: browserMode(manifest),
    capabilities: new Set(Object.keys(caps).filter((name) => caps[name] === true)),
    feeds,
    defaultFeed: typeof manifest.defaultFeed === 'string' && feeds.includes(manifest.defaultFeed) ? manifest.defaultFeed : (feeds[0] ?? null),
    manifest,
    address: item.origin?.repository ?? item.origin?.url ?? null,
  };
}
