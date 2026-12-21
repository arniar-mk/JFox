import type { ContentKind, Cue, SubtitlePackage } from '@jfox/subtitle-core';
import {
  encodeSignedFile,
  MemoryStorage,
  runSync,
  toBase64,
  toHex,
  utf8Encode,
  webCrypto,
  type EntryStatus,
  type FetchBytes,
  type FileSignature,
  type IndexEntry,
  type KeyStatement,
  type ShardLayout,
  type StoredPackage,
  type SubtitleIndex,
  type SubtleCryptoLike,
  type SyncEvent,
  type SyncOptions,
  type SyncResult,
  type SyncState,
  type SyncStorage,
} from '../src/index';

/*
 * The publisher's side, for tests only: throw-away keys, signing, a library of
 * fictional packages and a static host that can be told to misbehave. The
 * library itself never signs.
 */

interface TestSubtle extends SubtleCryptoLike {
  generateKey(
    algorithm: string,
    extractable: boolean,
    usages: string[],
  ): Promise<{ publicKey: unknown; privateKey: unknown }>;
  exportKey(format: 'raw', key: unknown): Promise<ArrayBuffer>;
  sign(algorithm: string, key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
}

/** What the test process offers. The package's compiler sees none of it, so it is named here. */
export const platform = globalThis as unknown as {
  readonly crypto: { readonly subtle: TestSubtle };
  readonly performance: { now(): number };
  setTimeout(callback: () => void, ms: number): unknown;
  readonly TextEncoder: new () => { encode(text: string): Uint8Array };
  readonly TextDecoder: new (
    label: string,
    options: { fatal: boolean; ignoreBOM: boolean },
  ) => { decode(bytes: Uint8Array): string };
  readonly console: { log(...values: unknown[]): void };
  /** Node's, for `test/measure.test.ts`; absent elsewhere. */
  readonly process?: { readonly env: Readonly<Record<string, string | undefined>>; readonly version: string };
};

export const crypto = webCrypto(platform.crypto.subtle);

/** Lets everything that is waiting on a timer or a promise run. */
export const tick = (ms = 0): Promise<void> => new Promise((resolve) => platform.setTimeout(resolve, ms));

export async function sha256(bytes: Uint8Array): Promise<string> {
  return toHex(await crypto.sha256(bytes));
}

export const json = (value: unknown): Uint8Array => utf8Encode(JSON.stringify(value));

// A seeded generator (mulberry32): a failing property prints its seed and runs again the same way.

export interface Random {
  /** In [0, 1). */
  next(): number;
  /** An integer in [0, below). */
  int(below: number): number;
  chance(probability: number): boolean;
  pick<T>(list: readonly T[]): T;
  bytes(length: number): Uint8Array;
  shuffle<T>(list: readonly T[]): T[];
}

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (below: number): number => Math.floor(next() * below);
  return {
    next,
    int,
    chance: (probability) => next() < probability,
    pick: (list) => list[int(list.length)]!,
    bytes: (length) => Uint8Array.from({ length }, () => int(256)),
    shuffle: (list) => {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    },
  };
}

/** A copy with one bit turned over. */
export function flipBit(bytes: Uint8Array, bit: number): Uint8Array {
  const out = bytes.slice();
  out[bit >> 3] = out[bit >> 3]! ^ (1 << (bit & 7));
  return out;
}

// Keys and signatures.

export interface TestKey {
  /** Raw public key, base64. */
  readonly publicKey: string;
  sign(payload: Uint8Array): Promise<FileSignature>;
}

export async function createKey(): Promise<TestKey> {
  const { subtle } = platform.crypto;
  const pair = await subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const publicKey = toBase64(new Uint8Array(await subtle.exportKey('raw', pair.publicKey)));
  return {
    publicKey,
    sign: async (payload) => ({
      key: publicKey,
      signature: toBase64(new Uint8Array(await subtle.sign('Ed25519', pair.privateKey, payload))),
    }),
  };
}

export async function signFile(payload: Uint8Array, ...keys: readonly TestKey[]): Promise<Uint8Array> {
  return encodeSignedFile(payload, await Promise.all(keys.map((key) => key.sign(payload))));
}

// Time. Fixed, so that nothing depends on the day the tests run.

export const NOW = Date.UTC(2026, 11, 14, 3, 0, 0);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const iso = (time: number): string => new Date(time).toISOString().replace('.000Z', 'Z');

// Packages. Lines of a fictional film; nothing here is a real title.

const LINES: ReadonlyArray<readonly [zh: string, ja: string, en: string]> = [
  ['好久不见。', 'お久しぶりです。', 'It has been a while.'],
  ['外面雨很大。', '外はすごい雨ですね。', 'It is pouring outside.'],
  ['先进来吧，我去泡茶。', 'どうぞ、入ってください。', 'Come in, I will make tea.'],
  ['谢谢。', 'ありがとう。', 'Thank you.'],
  ['末班车几点？', '終電は何時ですか。', 'When is the last train?'],
  ['还有二十分钟。', 'あと二十分です。', 'In twenty minutes.'],
];

export interface PackageSpec {
  readonly kind?: ContentKind;
  readonly revision?: number;
  readonly languages?: readonly string[];
  readonly cues?: number;
  /** Changes the text, so that two revisions never share bytes. */
  readonly salt?: number;
}

export function makePackage(id: string, spec: PackageSpec = {}): SubtitlePackage {
  const languages = spec.languages ?? ['zh', 'ja'];
  const count = spec.cues ?? 4;
  const cues: Cue[] = [];
  for (let i = 0; i < count; i++) {
    const line = LINES[(i + (spec.salt ?? 0)) % LINES.length]!;
    const text: Record<string, string> = {};
    if (languages.includes('zh')) text.zh = line[0];
    if (languages.includes('ja')) text.ja = line[1];
    if (languages.includes('en')) text.en = line[2];
    cues.push({ start: 1000 + i * 4000, end: 3200 + i * 4000, text });
  }
  return {
    schema: 1,
    id,
    unit: { titleId: id, episodeId: null },
    revision: spec.revision ?? 1,
    kind: spec.kind ?? 'live-action',
    durationMs: Math.max(7_080_000, count * 4000 + 4000),
    languages: [...languages],
    cues,
    band: cues.map((cue) => [cue.start, cue.end] as const),
  };
}

// The publisher: a library, its keys, and the files it puts on the host.

export interface Published {
  readonly id: string;
  readonly kind: string;
  readonly revision: number;
  readonly languages: readonly string[];
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly status: EntryStatus;
  readonly supersededBy: string | null;
}

export interface IndexSpec {
  readonly version?: number;
  readonly issued?: number;
  readonly expires?: number;
  /** Who signs; default the current signing key. */
  readonly signers?: readonly TestKey[];
  /** Pack the active entries into shards of this size. */
  readonly shardSize?: number;
  /** Last word on the document before it is signed. */
  readonly edit?: (index: Mutable<SubtitleIndex>) => void;
  /** Where the file goes; default `index.signed`. */
  readonly path?: string;
}

export interface KeysSpec {
  readonly version?: number;
  readonly issued?: number;
  readonly expires?: number;
  readonly signers?: readonly TestKey[];
  readonly edit?: (statement: Mutable<KeyStatement>) => void;
}

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export class Publisher {
  /** The static host's content: path to bytes. */
  readonly files = new Map<string, Uint8Array>();
  readonly packages = new Map<string, Published>();
  /** Every package file ever issued, by hash. */
  readonly issued = new Map<string, Uint8Array>();
  indexVersion = 0;
  keysVersion = 0;
  revoked: string[] = [];

  private constructor(
    readonly root: TestKey,
    public current: TestKey,
    public next: TestKey | null,
  ) {}

  /** A publisher with a root key, a signing key and a next key, and a first key statement on the host. */
  static async create(): Promise<Publisher> {
    const publisher = new Publisher(await createKey(), await createKey(), await createKey());
    await publisher.publishKeys();
    return publisher;
  }

  /** Adds a package, or issues a new revision of one, and puts the file on the host. */
  async add(id: string, spec: PackageSpec = {}): Promise<Published> {
    const before = this.packages.get(id);
    const revision = spec.revision ?? (before ? before.revision + 1 : 1);
    const pack = makePackage(id, { ...spec, revision, salt: spec.salt ?? revision });
    return this.addBytes(id, json(pack), { kind: pack.kind, revision, languages: pack.languages });
  }

  /** Lists arbitrary bytes as a package: for packages that are wrong on purpose. */
  async addBytes(
    id: string,
    bytes: Uint8Array,
    listed: { kind?: string; revision?: number; languages?: readonly string[] } = {},
  ): Promise<Published> {
    const hash = await sha256(bytes);
    const published: Published = {
      id,
      kind: listed.kind ?? 'live-action',
      revision: listed.revision ?? 1,
      languages: listed.languages ?? ['zh', 'ja'],
      bytes,
      sha256: hash,
      status: 'active',
      supersededBy: null,
    };
    this.packages.set(id, published);
    this.issued.set(hash, bytes);
    this.files.set(`p/${hash}`, bytes);
    return published;
  }

  /** Leaves a tombstone and takes the file off the host. */
  withdraw(id: string, supersededBy: string | null = null): void {
    const published = this.packages.get(id);
    if (!published) throw new Error(`no package ${id}`);
    this.packages.set(id, { ...published, status: 'withdrawn', supersededBy });
    this.files.delete(`p/${published.sha256}`);
  }

  /** Forgets a package without a tombstone, and with it any mention of it as a successor. */
  drop(id: string): void {
    const published = this.packages.get(id);
    if (published) this.files.delete(`p/${published.sha256}`);
    this.packages.delete(id);
    for (const [other, entry] of this.packages) {
      if (entry.supersededBy === id) this.packages.set(other, { ...entry, supersededBy: null });
    }
  }

  get active(): Published[] {
    return Array.from(this.packages.values()).filter((p) => p.status === 'active');
  }

  /** The signing key changes: the next key becomes the current one, and a new next key is made. */
  async rotate(): Promise<void> {
    if (!this.next) throw new Error('no next key');
    this.current = this.next;
    this.next = await createKey();
  }

  /** Signs a key statement with the root and puts it on the host. */
  async publishKeys(spec: KeysSpec = {}): Promise<Uint8Array> {
    this.keysVersion = spec.version ?? this.keysVersion + 1;
    const statement: Mutable<KeyStatement> = {
      type: 'jfox.subtitle-keys',
      schema: 1,
      version: this.keysVersion,
      issued: iso(spec.issued ?? NOW - HOUR),
      expires: iso(spec.expires ?? NOW + 365 * DAY),
      current: this.current.publicKey,
      next: this.next?.publicKey ?? null,
      revoked: [...this.revoked],
    };
    spec.edit?.(statement);
    const file = await signFile(json(statement), ...(spec.signers ?? [this.root]));
    this.files.set('keys.signed', file);
    return file;
  }

  /** The index document for the library as it stands, with shards if asked. Does not publish. */
  async buildIndex(spec: IndexSpec = {}): Promise<Mutable<SubtitleIndex>> {
    const entries: Mutable<IndexEntry>[] = Array.from(this.packages.values(), (p) => ({
      id: p.id,
      kind: p.kind,
      revision: p.revision,
      sha256: p.sha256,
      size: p.bytes.length,
      languages: [...p.languages],
      status: p.status,
      ...(p.supersededBy === null ? {} : { supersededBy: p.supersededBy }),
    }));
    const index: Mutable<SubtitleIndex> = {
      type: 'jfox.subtitle-index',
      schema: 1,
      version: spec.version ?? this.indexVersion + 1,
      issued: iso(spec.issued ?? NOW - HOUR),
      expires: iso(spec.expires ?? NOW + 14 * DAY),
      entries,
    };
    if (spec.shardSize !== undefined) index.shards = await this.pack(entries, spec.shardSize);
    spec.edit?.(index);
    return index;
  }

  /** Signs an index with the signing key and puts it on the host. */
  async publishIndex(spec: IndexSpec = {}): Promise<{ index: SubtitleIndex; file: Uint8Array }> {
    const index = await this.buildIndex(spec);
    this.indexVersion = index.version;
    const file = await signFile(json(index), ...(spec.signers ?? [this.current]));
    this.files.set(spec.path ?? 'index.signed', file);
    return { index, file };
  }

  /** First fit, in index order: fills fixed-size shards, pads them with zeros, puts them on the host. */
  private async pack(entries: Mutable<IndexEntry>[], size: number): Promise<ShardLayout> {
    const shards: { used: number; parts: { offset: number; bytes: Uint8Array }[] }[] = [];
    for (const entry of entries) {
      if (entry.status !== 'active') continue;
      const bytes = this.packages.get(entry.id)!.bytes;
      if (bytes.length > size) throw new Error(`${entry.id} does not fit a shard of ${size} bytes`);
      let file = shards.findIndex((shard) => shard.used + bytes.length <= size);
      if (file < 0) file = shards.push({ used: 0, parts: [] }) - 1;
      const shard = shards[file]!;
      entry.shard = [file, shard.used];
      shard.parts.push({ offset: shard.used, bytes });
      shard.used += bytes.length;
    }
    if (shards.length === 0) shards.push({ used: 0, parts: [] });
    const files: string[] = [];
    for (const shard of shards) {
      const bytes = new Uint8Array(size);
      for (const part of shard.parts) bytes.set(part.bytes, part.offset);
      const hash = await sha256(bytes);
      files.push(hash);
      this.files.set(`s/${hash}`, bytes);
    }
    return { size, files };
  }
}

// The host: serves the publisher's files, and can be told to fail or to lie.

export class Host {
  /** Every path asked for, in order. */
  readonly requests: string[] = [];
  inFlight = 0;
  maxInFlight = 0;
  /** Milliseconds a request takes; requests overlap only if this lets them. */
  latency: (path: string) => number = () => 0;
  /**
   * Stands between the files and the client: return other bytes to tamper,
   * throw to fail the request. Gets `undefined` for a file the host does not have.
   */
  intercept: (path: string, bytes: Uint8Array | undefined) => Uint8Array | undefined = (_path, bytes) => bytes;

  constructor(readonly files: ReadonlyMap<string, Uint8Array>) {}

  readonly fetch: FetchBytes = async ({ path }) => {
    this.requests.push(path);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const ms = this.latency(path);
      // Without latency a request still takes a turn of the event loop's microtasks, so requests overlap.
      if (ms > 0) await tick(ms);
      else await Promise.resolve();
      const bytes = this.intercept(path, this.files.get(path));
      if (bytes === undefined) throw new Error(`404 ${path}`);
      return bytes;
    } finally {
      this.inFlight--;
    }
  };

  /** Requests for packages (`p/`) and shards (`s/`), without the two signed files. */
  get downloads(): string[] {
    return this.requests.filter((path) => path.startsWith('p/') || path.startsWith('s/'));
  }

  forget(): void {
    this.requests.length = 0;
    this.maxInFlight = 0;
  }
}

/** A storage with a say before every call: throw to fail it, or look at what is about to happen. */
export class HookedStorage implements SyncStorage {
  beforeReadState: () => void = () => {};
  beforeWriteState: (state: SyncState) => void = () => {};
  beforeList: () => void = () => {};
  beforeWrite: (record: StoredPackage, bytes: Uint8Array) => void = () => {};
  beforeRemove: (id: string) => void = () => {};
  /** Every package written, in order. */
  readonly written: string[] = [];

  constructor(readonly inner: MemoryStorage) {}

  async readState(): Promise<SyncState | null> {
    this.beforeReadState();
    return this.inner.readState();
  }
  async writeState(state: SyncState): Promise<void> {
    this.beforeWriteState(state);
    return this.inner.writeState(state);
  }
  async list(): Promise<StoredPackage[]> {
    this.beforeList();
    return this.inner.list();
  }
  read(id: string): Promise<Uint8Array | null> {
    return this.inner.read(id);
  }
  async write(record: StoredPackage, bytes: Uint8Array): Promise<void> {
    this.beforeWrite(record, bytes);
    await this.inner.write(record, bytes);
    this.written.push(record.id);
  }
  async remove(id: string): Promise<void> {
    this.beforeRemove(id);
    return this.inner.remove(id);
  }
}

/** A client of one publisher: its storage, its host, and `sync()` with the test clock. */
export class Client {
  readonly host: Host;
  /** What `sync()` writes to; a test may put a wrapper around `memory` here. */
  storage: SyncStorage;
  readonly events: SyncEvent[] = [];

  constructor(
    readonly publisher: Publisher,
    readonly memory: MemoryStorage = new MemoryStorage(),
  ) {
    this.host = new Host(publisher.files);
    this.storage = memory;
  }

  sync(overrides: Partial<SyncOptions> = {}): Promise<SyncResult> {
    return runSync({
      fetch: this.host.fetch,
      storage: this.storage,
      crypto,
      rootKeys: [this.publisher.root.publicKey],
      now: () => NOW,
      onEvent: (event) => this.events.push(event),
      ...overrides,
    });
  }

  /** Ids held, sorted. */
  async ids(): Promise<string[]> {
    return (await this.memory.list()).map((record) => record.id).sort();
  }
}

/** Ids of the publisher's active packages, sorted. */
export const activeIds = (publisher: Publisher): string[] => publisher.active.map((p) => p.id).sort();

/** Narrowing for results: fails the test with the result in the message when the status is another. */
export function expectApplied(result: SyncResult): Extract<SyncResult, { index: SubtitleIndex }> {
  if (result.status === 'refused' || result.status === 'unavailable') {
    throw new Error(`expected an applied sync, got ${JSON.stringify(result)}`);
  }
  return result;
}
