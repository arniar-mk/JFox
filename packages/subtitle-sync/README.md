# @jfox/subtitle-sync

The client side of the published subtitle library: a signed static index, packages named by the hash of their bytes, and a sync that brings a local store in line with the index. It verifies and never signs; its only way to the network is the `fetch` it is given.

## Public API

```ts
// One sync, start to finish. Always resolves.
runSync(options: SyncOptions): Promise<SyncResult>

interface SyncOptions {
  fetch: (request: { path: string; maxBytes: number; signal?: AbortSignalLike }) => Promise<Uint8Array>;
  storage: SyncStorage;                       // the backend's; MemoryStorage in tests
  crypto: SyncCrypto;                         // webCrypto(crypto.subtle)
  rootKeys: readonly string[];                // shipped with the app: raw Ed25519 public keys, base64
  now?: () => number;                         // epoch ms; default Date.now
  mode?: 'packages' | 'shards';               // default 'packages'
  concurrency?: number;                       // requests in flight, 1 to 32 (clamped); default 4
  select?: (entry: IndexEntry) => boolean;    // which active entries to hold; default all
  signal?: { readonly aborted: boolean };     // an AbortSignal fits
  onEvent?: (event: SyncEvent) => void;       // keys, index, plan, removed, stored, failed, progress
  paths?: Partial<SyncPaths>;                 // default keys.signed, index.signed, p/<sha256>, s/<sha256>
  decode?: (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;   // for a library stored compressed
  audit?: boolean;                            // re-hash the store first; default false
  maxIndexBytes?: number;                     // default 32 MiB (also for NaN)
}

type SyncResult =
  | { status: 'complete' | 'partial' | 'aborted'; index; mode; stored; removed; failed; unchanged; bytesFetched }
  | { status: 'refused'; stage: 'keys' | 'index'; reason; detail }
  | { status: 'unavailable'; stage: 'keys' | 'index' | 'storage' | 'platform' | 'busy'; detail };

// The steps, for a caller that wants them one at a time. None of them touches storage or network.
// `sha256` is the payload's hash, the one SyncState remembers; `trusted*` and `indexSha256` are what it remembered.
verifyKeyStatement(file, { rootKeys, crypto, now, trustedVersion?, trustedSha256? })
  : Promise<{ ok: true; statement; sha256 } | Refused<KeyRefusal>>
verifyIndex(file, { keys: statement, crypto }): Promise<{ ok: true; index; key; sha256 } | Refused<IndexRefusal>>
planSync({ indexVersion, indexSha256?, packages }, index, { now, payloadSha256?, mode?, select? })
  : { ok: true; plan: SyncPlan } | Refused<PlanRefusal>
verifyPackage(bytes, entry, crypto, { decode? }): Promise<{ ok: true; package: SubtitlePackage } | Refused<PackageRefusal>>
verifyShard(bytes, index.shards, file, crypto): Promise<{ ok: true } | Refused<'size' | 'hash'>>
sliceShard(shard, entry): Uint8Array | null

// Schemas. Like checkPackage of subtitle-core: every problem with its path, [] for a usable value.
checkIndex(input): DocumentIssue[]            isSubtitleIndex(input)
checkKeyStatement(input): DocumentIssue[]     isKeyStatement(input)      signingKeys(statement): string[]

// The signed file format.
parseSignedFile(file): { payload: Uint8Array; signatures: FileSignature[] } | null
verifySignedFile(file, { trusted, revoked? }, crypto): Promise<{ ok: true; payload; key } | Refused<SignatureRefusal>>
encodeSignedFile(payload, signatures): Uint8Array     // writes the format around signatures made elsewhere

// Storage and platform.
interface SyncStorage { readState, writeState, list, read, write, remove }   // all async
class MemoryStorage implements SyncStorage { count; sizeBytes; clone() }
auditStorage(storage, crypto): Promise<string[]>      // ids whose stored bytes do not match their record
isSyncState(value): value is SyncState                // what readState must hand back, or null
webCrypto(subtle: SubtleCryptoLike): SyncCrypto       // sha256 and verifyEd25519 over WebCrypto
toHex fromHex toBase64 fromBase64 utf8Encode utf8Decode   // strict codecs, for publishers and tests
```

A refusal is `{ ok: false, reason, detail }`: `reason` is for code, `detail` is English for a log. Neither is interface text.

## One sync

```ts
import { runSync, webCrypto } from '@jfox/subtitle-sync';

const stop = new AbortController(); // stop.abort() ends the sync; the next one goes on from there
const result = await runSync({
  fetch: async ({ path, maxBytes }) => {
    const response = await fetch(`${libraryUrl}/${path}`, { signal: stop.signal });
    if (!response.ok) throw new Error(`${response.status} ${path}`);
    if (Number(response.headers.get('content-length')) > maxBytes) throw new Error(`too long: ${path}`);
    return new Uint8Array(await response.arrayBuffer());
  },
  storage,
  crypto: webCrypto(crypto.subtle),
  rootKeys: [ROOT_KEY],
  select: (entry) => entry.kind === 'live-action',
  signal: stop.signal,
  onEvent: (event) => {
    if (event.type === 'progress') setProgress(event.bytesDone / event.bytesTotal);
  },
});

if (result.status === 'complete') {
  // result.stored: { id, revision, previous }[]  (previous is null for a new package)
  // result.removed: { id, reason, successor }[]
}
```

`test/index.test.ts` runs the same call against a throw-away publisher and host. The `fetch` above uses a controller of its own because `request.signal` is typed `AbortSignalLike`, which the platform's `fetch` does not take. In order, a sync:

1. fetches the key statement and checks it against the root keys, its version and its expiry, and remembers its version and payload hash;
2. fetches the index and checks it against the statement's signing keys and the schema;
3. plans, which is where an older index, another copy of the version already accepted, or an expired index is refused, and remembers the index version and payload hash;
4. removes what must go, before anything is downloaded;
5. downloads with the given concurrency, storing each package the moment it has been verified;
6. notes the index as applied if nothing failed.

It keeps nothing in memory between runs, and runs one at a time per storage: a second `runSync` on a storage object while one runs resolves at once with `unavailable`, stage `busy`, and does nothing. The storage is the checkpoint: a sync cut short by a lost connection, a stop (`signal`) or the end of the process is resumed by calling `runSync` again, which plans against what is stored and fetches only the rest. `partial` and `aborted` are that state; `failed` lists what the next run will try again.

## What is published

Four kinds of static file. Paths are relative to wherever the library is hosted (`SyncPaths`).

### A signed file (`keys.signed`, `index.signed`)

```
{"signatures":[{"key":"<base64, 32 bytes>","signature":"<base64, 64 bytes>"}]}
<payload>
```

The first line is JSON; the payload is every byte after the first line feed, and the signature is plain Ed25519 over exactly those bytes. One file, so a static host can never serve a document of one version beside a signature of another; verbatim bytes, so nothing needs a canonical form; and only the first line (at most 2,048 bytes, at most 8 signatures) is parsed before a signature has been checked. A file is accepted when one trusted, unrevoked key has signed it; further signatures do not matter. Base64 is the standard alphabet with padding, in its canonical spelling only, so keys compare as strings.

### The key statement (signed by a root key)

```json
{
  "type": "jfox.subtitle-keys",
  "schema": 1,
  "version": 3,
  "issued": "2026-12-14T03:00:00Z",
  "expires": "2027-12-14T03:00:00Z",
  "current": "<signing key>",
  "next": "<the key after it, or null>",
  "revoked": ["<a withdrawn key>"]
}
```

An index counts when `current` or `next` has signed it. The publisher can therefore start signing with `next` at any moment without the root key; a later statement makes it `current` and names a new `next`. A key that a later statement leaves out is no longer accepted; listing it under `revoked` says why (the refusal then reads `revoked-key` rather than `untrusted-key`). What makes either stick is `version`: a client remembers the newest statement version it accepted and refuses anything older, so the statement that named a withdrawn key cannot be replayed. It also remembers the SHA-256 of that statement's payload and refuses any other statement under the same version (`equivocation`): a statement re-issued without a new version, say one that revokes a key the first copy still named, cannot be swapped for the first copy, nor the first for it. The copy a client accepted first is the one it holds to until a newer version comes.

### The index (signed by a signing key)

```json
{
  "type": "jfox.subtitle-index",
  "schema": 1,
  "version": 42,
  "issued": "2026-12-14T03:00:00Z",
  "expires": "2026-12-28T03:00:00Z",
  "shards": { "size": 1048576, "files": ["<sha256>", "<sha256>"] },
  "entries": [
    {
      "id": "JFX-204",
      "kind": "live-action",
      "revision": 3,
      "sha256": "<64 hex>",
      "size": 61234,
      "languages": ["zh", "ja"],
      "status": "active",
      "shard": [0, 0]
    },
    {
      "id": "JFX-199",
      "kind": "live-action",
      "revision": 2,
      "sha256": "<64 hex>",
      "size": 58010,
      "languages": ["zh", "ja"],
      "status": "withdrawn",
      "supersededBy": "JFX-231"
    }
  ]
}
```

- `version` only increases and names one index: a client that has accepted a version refuses other content under it (`equivocation`), and takes the same payload again (under any signatures) to go on with an interrupted sync. `expires` bounds how long a copy of this index can be replayed to a client that has seen nothing newer. Timestamps are UTC in exactly this spelling (fractions of a second allowed); a date that does not exist is invalid, not rounded.
- `id` is the package's id, unique in the index. `sha256` and `size` are those of the package file as it is fetched.
- `status: "withdrawn"` is a tombstone: the entry stays, with the fields of its last revision, for as long as a client may have been offline. `supersededBy` names the entry that replaces it and must be an entry of the same index.
- `shards` and `shard` are optional together: see below.
- Unknown fields are ignored. An entry of a `kind` this client does not know is valid and left alone. `type` keeps a key statement from passing as an index and the other way round.

### A package (`p/<sha256>`)

The bytes whose SHA-256 the entry lists: a `SubtitlePackage` of `@jfox/subtitle-core` as UTF-8 JSON. `verifyPackage` checks the length, then the hash, and only then decodes, parses, runs `checkPackage` and compares id, revision, kind and the set of languages with the entry. For a library stored compressed, `sha256` and `size` describe the compressed file and `decode` unpacks it; it is never called on bytes that failed the hash. What is stored is the file as fetched.

### A shard (`s/<sha256>`), optional

A shard is a file of exactly `shards.size` bytes holding several packages, so that a request names a shard and not a title. `entry.shard = [file, offset]` places the entry's `size` bytes inside `shards.files[file]`; the rest of the file is padding. With `mode: 'shards'` a sync fetches whole shards only, checks each one's length and hash, cuts out the entries it needs and verifies each as a package. If the index has no shards the sync is refused (`no-shards`); it never falls back to single packages. Any assignment of entries to shards works; keeping an id in the same shard across revisions means one revision changes one shard.

What the host still learns: the address, the time, and which shards or packages were asked for. Shards hide a title among the others in its shard, which matters only with a narrow `select`; a client that holds the whole library tells the host nothing about taste in either mode.

## What is refused

| Where                | `reason`                         | Meaning                                                                                |
| -------------------- | -------------------------------- | -------------------------------------------------------------------------------------- |
| signed file          | `malformed`                      | not a signed file, or longer than allowed                                              |
|                      | `untrusted-key`                  | no signature by a key that counts                                                      |
|                      | `revoked-key`                    | signed only by a revoked key                                                           |
|                      | `bad-signature`                  | a key that counts is named, but its signature does not fit the payload                 |
| key statement, index | `invalid`                        | signed, but not a document of this type and schema (`issues`)                          |
| key statement, plan  | `rollback`                       | older than the version already accepted                                                |
|                      | `equivocation`                   | the version already accepted, with another payload                                     |
|                      | `expired`                        | at or past `expires` on this device's clock                                            |
| plan                 | `no-shards`                      | shards were asked for and the index offers none                                        |
| package, shard       | `size` `hash`                    | not the listed length; not the listed bytes                                            |
| package              | `unreadable` `schema` `mismatch` | not UTF-8 JSON; not a subtitle package (`issues`); not the package the entry describes |
| sync (`failed`)      | `fetch` `storage`                | the request failed; the storage refused the write or the removal                       |

A refused key statement or index changes no package. A refused package is not stored, and the one it would have replaced stays readable.

## Rules worth knowing

- **Selection is strict.** After a complete sync the store holds exactly the active entries that `select` accepts, of kinds this client knows. Packages that are withdrawn, no longer listed, or no longer selected are removed (`reason`: `withdrawn`, `superseded` with the `successor`, `unlisted`, `unselected`). To keep what is already held, select it. Both content kinds live in one index; holding one of them is a `select`.
- **Withdrawal comes first.** Removals run before the first download and do not depend on it: a withdrawn package is gone even if every download then fails or the sync is stopped.
- **The index decides, not the revision number.** A package is replaced when its hash differs from the listed one, also when the publisher has gone back to an earlier revision.
- **Two versions are remembered** (`SyncState`): the newest key statement and the newest index accepted, each with the SHA-256 of its signed payload (`keysSha256`, `indexSha256`, `null` exactly while the version is 0). They are written to storage the moment they are accepted, before anything else happens. `appliedVersion` and `syncedAt` move only on a complete sync. A stored state that is damaged is an error (`unavailable`, `storage`), never a reason to start from zero: `readState` returns `null` on a fresh install and only then, and anything else that `isSyncState` refuses (`undefined`, a state without the hashes, an applied version above the accepted one) is damage. A clock or a version that is not a number refuses.
- **Asking first.** The `plan` event carries the size of what is about to be fetched and comes before the first download. A listener that sets `signal.aborted` there stops the sync with nothing downloaded (`aborted`); the removals still run.
- **The storage contract** is in `storage.ts`: `write` is atomic per package, files are named by `sha256` and never by `id`, one sync at a time per storage. `audit: true` re-hashes the store first for a storage that cannot promise the first of these. The last is enforced for one storage object in one process (`busy`): two syncs over one store would undo each other's removals, and the one that ended last would write back the versions it started with. Two objects over the same files, or two processes, it cannot see.
- **UTF-8** is decoded by the platform's `TextDecoder` (fatal, byte order mark kept) where there is one that reads a handful of telling inputs exactly as the library's own decoder does; otherwise by that decoder, which also answers for any input the platform's decoder throws on for a reason of its own. Tests hold both to the platform's fatal decoder on 1,500 near-valid samples.
- **`fetch` owns the network**: retries, time-outs, caching, proxies. `maxBytes` tells it where to stop reading; `signal` is passed through. It may resolve with an `ArrayBuffer`.

## What it protects against, and what it does not

Covered by tests: an index or a package changed on the way; one genuine file served in place of another; a package or a shard cut short or padded; an older index or key statement replayed, also after a restart; a second copy of an index or key statement under a version already accepted, also one that would put a revoked key back in use; an expired index; a signing key that was retired or revoked; a key statement written by a signing key; a withdrawn package kept on the host by an attacker; two syncs started at once on one storage.

Not covered, by design:

- A client that has never synced has no versions to compare with. It can be shown any index or key statement that has not expired. Expiry is the only bound, so keep the index's short (days) and the statement's no longer than the root key is willing to re-sign. Likewise, of two copies of one version a client takes whichever it sees first.
- The clock is the device's. A clock set far back accepts an expired index (never one older than the last accepted); a clock set ahead refuses a good one.
- The root key cannot be changed by a statement. A new root ships with a new app version; `rootKeys` takes several for the overlap.
- `crypto.subtle` exists only in a secure context. The desktop shell has one; a page opened over plain http on the home network does not, so the phone does not sync: the desktop does.
- Ed25519 verification is the platform's. Whether it accepts every edge case identically across engines is not tested here; content is bound by SHA-256, not by signatures, so this cannot substitute a package.

## For the publisher

- Bump `version` on every index and every statement, also when only `expires` moves. Never sign a second payload under a version that is out: every client that took the first refuses it (`equivocation`) until a newer version comes, and a fresh client may take either.
- Changing keys: sign with `next` (alone or beside `current`), then have the root issue a statement with it as `current`. Never change keys twice without a statement in between.
- A leaked key: issue a statement under a new version that lists it under `revoked` and names the next key as `current`, then re-issue the index.
- Withdrawing: set `status` to `withdrawn`, keep the entry, delete the file. Replacing an id: withdraw it with `supersededBy`.
- What an index does not list as active is removed from every client that syncs. An index that lost entries by mistake empties libraries; they fill again from the next good one, at the cost of the downloads.
- `checkIndex` and `checkKeyStatement` are the validators clients run; run them before signing. A document that fails them is refused by every client.

This differs from the research note in two places: signatures are plain Ed25519 over the payload (what WebCrypto verifies) rather than minisign's format, and version and expiry are fields of the signed payload rather than a trusted comment.

## Measured

Apple M4, Node 25.6, WebCrypto of the platform. Medians of many runs after a warm-up, typical of six sessions of `test/measure.test.ts` (see Tests) on a machine shared with other work, where single figures ran up to about 1.5 times slower. The index has three languages per entry (189 bytes an entry).

|                                                                             | 1,000 entries (189 KB) | 10,000 entries (1.9 MB) |
| --------------------------------------------------------------------------- | ---------------------- | ----------------------- |
| `verifyIndex`, all of it                                                    | 0.9 ms                 | 9 ms                    |
| of which the signature                                                      | 0.18 ms                | 1.2 ms                  |
| of which the payload's SHA-256 (for `equivocation`)                         | 0.08 ms                | 0.65 ms                 |
| of which UTF-8, by the platform's `TextDecoder`                             | 0.02 ms                | 0.1 ms                  |
| of which `JSON.parse`                                                       | 0.3 ms                 | 3 ms                    |
| of which `checkIndex`                                                       | 0.25 ms                | 3.1 ms                  |
| `verifyIndex` where the platform has no `TextDecoder`                       | 1.7 ms                 | 17 ms                   |
| of which UTF-8, by the library's own decoder                                | 0.85 ms                | 8.5 ms                  |
| `planSync`, first sync                                                      | 0.07 ms                | 0.9 ms                  |
| `planSync`, update (about 70% unchanged, 20% replaced, 10% new, 3% removed) | 0.11 ms                | 1.4 ms                  |

A package of 700 cues in three languages (102 KB): `verifyPackage` 0.4 ms, and 0.8 ms where the platform has no `TextDecoder`; its UTF-8 takes 0.05 ms with the platform's decoder and 0.35 ms with the library's own, 7 times as long (on the index above, about 40 times at 1,000 entries and 80 at 10,000). A first sync of 1,000 such packages (102 MB), host and storage in memory: 0.36 to 0.50 s, against 0.67 to 0.91 s with the library's own decoder. A sync that finds nothing changed: 1.1 to 2.5 ms. `audit` over those 102 MB: 56 to 81 ms.

## Tests

`pnpm exec vitest run packages/subtitle-sync`: 12 files, 258 tests, and the 4 of `measure.test.ts` skipped. `run.test.ts` has the named cases (tampered index, tampered package, replayed old index, a second copy of a version, expired index, revoked key, change of key, withdrawal, interrupted sync resumed, two syncs at once, shards); `history.test.ts` runs 60 seeded histories of a publisher against a host that fails, lies, replays, serves second copies of a version and is cut off, 600 syncs under trouble, and checks after each that the store holds only genuine packages the accepted index lists as active; `plan.test.ts` has the planner's properties and the timing bounds; `bytes.test.ts` runs every decoding case against both UTF-8 decoders. `test/helpers.ts` is the publisher's side (throw-away keys, signing, shard packing, a seeded generator) and exists only for tests.

`test/measure.test.ts` is skipped unless asked for; it prints the numbers of "Measured" (about half a minute, a few hundred megabytes):

```
JFOX_MEASURE=1 pnpm exec vitest run packages/subtitle-sync/test/measure.test.ts --reporter=verbose
```

## Rules

- Pure TypeScript with zero runtime dependencies. It imports `@jfox/subtitle-core` (types and `checkPackage`) and nothing else.
- The compiler sees `ES2023` only (no DOM, no Node types): fetch, storage, the clock and WebCrypto come in as parameters, and `SubtleCryptoLike` is typed so that `crypto.subtle` of a browser and of Node both fit. The one thing it looks up itself is `globalThis.TextDecoder`, and it works without one.
- The public surface is `src/index.ts`; tests live in `test/*.test.ts` (vitest, no snapshots).
- Fixtures and examples are fictional and safe for work (JFX-204, `ani-yoru-no-eki`).

```
pnpm --filter @jfox/subtitle-sync typecheck
pnpm exec vitest run packages/subtitle-sync
pnpm exec eslint packages/subtitle-sync
pnpm format packages/subtitle-sync
```
