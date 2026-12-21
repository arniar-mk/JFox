import type { SubtitlePackage } from '@jfox/subtitle-core';
import {
  encodeSignedFile,
  MemoryStorage,
  runSync,
  toBase64,
  toHex,
  utf8Decode,
  utf8Encode,
  webCrypto,
  type FetchBytes,
  type IndexEntry,
  type KeyStatement,
  type SubtitleIndex,
  type SyncCrypto,
  type SyncResult,
} from '@jfox/subtitle-sync';
import type { ContentKind, SyncFailureReason } from '../types';

/*
 * The subtitle library behind the mock: a real sync (@jfox/subtitle-sync)
 * against a publisher and a static host that live in memory.
 *
 * At start-up the publisher makes throw-away Ed25519 keys (a root key, whose
 * public half the client trusts, and a signing key named by a key statement
 * the root signs), packs the fixture packages, lists them in an index and
 * signs it. The client syncs with `runSync`: key statement, index, plan,
 * downloads, each package checked against its hash before it is stored in a
 * `MemoryStorage`. Nothing of this is hand-written: the figures the screen
 * shows (titles held, bytes, the index version, what a sync brought, why one
 * failed) are what the sync reports. What stands in for the world is the
 * host: it answers from memory, slowly enough that progress can be seen, and
 * can be told to fail or to lie.
 *
 * The story it tells, for the demo: index 317 was synced 38 minutes ago;
 * since then the publisher issued 318, in which one title gained English
 * subtitles (`UPDATED_TITLE`). "Sync now" brings it.
 */

/** Content and size of what is published: one package per unit, as in the fixtures. */
export interface Published {
  readonly pack: SubtitlePackage;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/** How the host behaves. */
export type HostMode =
  /** Answers everything. */
  | 'ok'
  /** Answers nothing: every request fails. */
  | 'down'
  /** Serves an index whose bytes were changed after it was signed. */
  | 'tampered'
  /** Sends 42% of a package and then nothing more, for ever. */
  | 'stalled';

/** The library as the client holds it, after the last sync (or the start-up). */
export interface Holding {
  /** Distinct titles with at least one package held. */
  readonly titleCount: number;
  readonly sizeBytes: number;
  /** Version of the index last applied completely; `null` before the first sync. */
  readonly indexVersion: number | null;
  /** Epoch ms; `null` before the first complete sync. */
  readonly syncedAt: number | null;
}

/** What one sync came to. */
export type SyncOutcome =
  | { readonly ok: true; readonly added: number; readonly updated: number; readonly stored: readonly SubtitlePackage[] }
  | { readonly ok: false; readonly reason: SyncFailureReason; readonly stored: readonly SubtitlePackage[] };

/** The index the demo device last synced, and the one the publisher has issued since. */
export const HELD_INDEX = 317;
export const LATEST_INDEX = 318;
/** The title whose package changed between the two: index 318 adds English. */
export const UPDATED_TITLE = 'JFX-209';
/** The language 318 adds to it. */
export const ADDED_LANGUAGE = 'en';
/** Where the host stops in `stalled` mode. */
export const STALL_SHARE = 0.42;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A package arrives in this many pieces, so progress moves. */
const CHUNKS = 4;

const iso = (time: number) => new Date(time).toISOString();
const json = (value: unknown) => utf8Encode(JSON.stringify(value));

/** The revision before `pack`: the same lines without `language`. */
export function withoutLanguage(pack: SubtitlePackage, language: string, revision: number): SubtitlePackage {
  return {
    ...pack,
    revision,
    languages: pack.languages.filter((l) => l !== language),
    cues: pack.cues.map((cue) => {
      const { [language]: _dropped, ...text } = cue.text;
      return { ...cue, text };
    }),
  };
}

/** The WebCrypto of this page, or `null` where there is none (a page opened over plain http on the home network). */
function platformSubtle(): SubtleCrypto | null {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  return subtle ?? null;
}

interface Signer {
  readonly publicKey: string;
  sign(payload: Uint8Array): Promise<Uint8Array>;
}

async function createSigner(subtle: SubtleCrypto): Promise<Signer> {
  const pair = await subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
  const publicKey = toBase64(new Uint8Array(await subtle.exportKey('raw', pair.publicKey)));
  return {
    publicKey,
    async sign(payload) {
      const signed = await subtle.sign({ name: 'Ed25519' }, pair.privateKey, new Uint8Array(payload));
      const signature = toBase64(new Uint8Array(signed));
      return encodeSignedFile(payload, [{ key: publicKey, signature }]);
    },
  };
}

/** The publisher's side: keys, the files it puts on the host, and the host itself. */
export interface Publisher {
  /** The root's public key: what the app ships with. */
  readonly rootKey: string;
  readonly crypto: SyncCrypto;
  /** Signs and publishes an index of these packages under `version`. */
  publish(version: number, packages: readonly SubtitlePackage[], issuedAt: number): Promise<void>;
  /** What is published under a package's id. */
  published(id: string): Published | undefined;
  readonly host: Host;
}

export interface Host {
  mode: HostMode;
  /** Milliseconds the next sync should take, about. */
  durationMs: number;
  /** Called with the bytes of a package received so far, while it arrives. */
  onBytes: ((path: string, received: number) => void) | null;
  /** Called once when the host stops answering in `stalled` mode. */
  onStall: (() => void) | null;
  /** Packages the plan will fetch: the host paces itself by it. */
  planned: number;
  readonly fetch: FetchBytes;
}

/**
 * Makes the keys, signs a first key statement and starts an empty host.
 * Rejects where the platform has no WebCrypto Ed25519.
 */
export async function createPublisher(now: number): Promise<Publisher> {
  const subtle = platformSubtle();
  if (!subtle) throw new Error('no WebCrypto on this page');
  const crypto = webCrypto(subtle);
  const root = await createSigner(subtle);
  const signing = await createSigner(subtle);
  const files = new Map<string, Uint8Array>();
  const byId = new Map<string, Published>();

  const statement: KeyStatement = {
    type: 'jfox.subtitle-keys',
    schema: 1,
    version: 1,
    issued: iso(now - 30 * DAY),
    // Far ahead: the shots harness runs the page's clock hours or days ahead.
    expires: iso(now + 5 * 365 * DAY),
    current: signing.publicKey,
    next: null,
    revoked: [],
  };
  files.set('keys.signed', await root.sign(json(statement)));

  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const host: Host = {
    mode: 'ok',
    durationMs: 1600,
    onBytes: null,
    onStall: null,
    planned: 0,
    fetch: async ({ path, signal }) => {
      const document = path === 'keys.signed' || path === 'index.signed';
      await wait(document ? host.durationMs / 8 : 0);
      if (host.mode === 'down') throw new Error(`no answer for ${path}`);
      const bytes = files.get(path);
      if (!bytes) throw new Error(`404 ${path}`);
      if (document) {
        if (host.mode !== 'tampered' || path !== 'index.signed') return bytes;
        // One byte of the payload changed after signing: the signature no longer fits.
        const forged = bytes.slice();
        forged[forged.length - 2] = forged[forged.length - 2]! ^ 1;
        return forged;
      }
      // A package arrives in pieces, at a pace that spreads the plan over about `durationMs`.
      const step = (host.durationMs * 0.75) / (CHUNKS * Math.max(1, host.planned));
      for (let piece = 1; piece <= CHUNKS; piece++) {
        if (signal?.aborted) throw new Error('stopped');
        const received = Math.round((bytes.length * piece) / CHUNKS);
        if (host.mode === 'stalled' && received / bytes.length > STALL_SHARE) {
          host.onBytes?.(path, Math.round(bytes.length * STALL_SHARE));
          host.onStall?.();
          await new Promise<never>(() => undefined);
        }
        await wait(step);
        host.onBytes?.(path, received);
      }
      return bytes;
    },
  };

  return {
    rootKey: root.publicKey,
    crypto,
    host,
    published: (id) => byId.get(id),
    async publish(version, packages, issuedAt) {
      const entries: IndexEntry[] = [];
      for (const pack of packages) {
        const bytes = json(pack);
        const sha256 = toHex(await crypto.sha256(bytes));
        byId.set(pack.id, { pack, bytes, sha256 });
        files.set(`p/${sha256}`, bytes);
        entries.push({
          id: pack.id,
          kind: pack.kind,
          revision: pack.revision,
          sha256,
          size: bytes.length,
          languages: [...pack.languages],
          status: 'active',
        });
      }
      const index: SubtitleIndex = {
        type: 'jfox.subtitle-index',
        schema: 1,
        version,
        issued: iso(issuedAt),
        expires: iso(issuedAt + 365 * DAY),
        entries,
      };
      files.set('index.signed', await signing.sign(json(index)));
    },
  };
}

/** Why a sync that did not complete failed, as the interface says it. */
export function failureOf(result: SyncResult): SyncFailureReason {
  switch (result.status) {
    case 'refused':
      return 'rejected';
    case 'unavailable':
      return 'unavailable';
    default:
      // A sync that stored part of the index: the rest did not arrive.
      return 'unavailable';
  }
}

export interface LibraryClient {
  holding(): Holding;
  /** One real sync. `now` is the device's clock; `onProgress` gets 0..1 while packages arrive. */
  sync(now: () => number, onProgress: (share: number) => void): Promise<SyncOutcome>;
}

/**
 * The client: a `MemoryStorage` and `runSync` against the publisher's host,
 * holding the packages of the content kinds on offer.
 */
export function createLibraryClient(publisher: Publisher, kinds: readonly ContentKind[]): LibraryClient {
  const storage = new MemoryStorage();
  /** Package id to its title, read from the packages as they are stored. */
  const titleOf = new Map<string, string>();
  let indexVersion: number | null = null;
  let syncedAt: number | null = null;
  let titles = 0;

  /** A package as it was stored: the bytes the sync verified, read back. */
  const read = async (id: string): Promise<SubtitlePackage | null> => {
    const bytes = await storage.read(id);
    const text = bytes && utf8Decode(bytes);
    if (!text) return null;
    const pack = JSON.parse(text) as SubtitlePackage;
    titleOf.set(id, pack.unit.titleId);
    return pack;
  };

  return {
    holding: () => ({ titleCount: titles, sizeBytes: storage.sizeBytes, indexVersion, syncedAt }),

    async sync(now, onProgress) {
      const { host } = publisher;
      const received = new Map<string, number>();
      let done = 0;
      let total = 0;
      const report = () => {
        if (total === 0) return;
        let inFlight = 0;
        for (const bytes of received.values()) inFlight += bytes;
        onProgress(Math.min(1, (done + inFlight) / total));
      };
      host.onBytes = (path, bytes) => {
        received.set(path, bytes);
        report();
      };
      try {
        const result = await runSync({
          fetch: host.fetch,
          storage,
          crypto: publisher.crypto,
          rootKeys: [publisher.rootKey],
          now,
          concurrency: 1,
          select: (entry) => (kinds as readonly string[]).includes(entry.kind),
          onEvent: (event) => {
            if (event.type === 'plan') {
              total = event.bytes;
              host.planned = event.download + event.replace;
            } else if (event.type === 'progress') {
              done = event.bytesDone;
              received.clear();
              report();
            }
          },
        });
        const changes = 'stored' in result ? result.stored : [];
        const stored = (await Promise.all(changes.map((change) => read(change.id)))).filter(
          (pack): pack is SubtitlePackage => pack !== null,
        );
        const held = await storage.list();
        titles = new Set(held.map((record) => titleOf.get(record.id) ?? record.id)).size;
        if (result.status !== 'complete') return { ok: false, reason: failureOf(result), stored };

        const state = await storage.readState();
        indexVersion = state?.appliedVersion ?? result.index.version;
        syncedAt = state?.syncedAt ?? now();
        // What arrived, counted by title: new to this device, or held before in another revision.
        const added = new Set<string>();
        const updated = new Set<string>();
        for (const change of changes) {
          const title = titleOf.get(change.id) ?? change.id;
          (change.previous === null ? added : updated).add(title);
        }
        for (const title of added) updated.delete(title);
        return { ok: true, added: added.size, updated: updated.size, stored };
      } finally {
        host.onBytes = null;
      }
    },
  };
}
