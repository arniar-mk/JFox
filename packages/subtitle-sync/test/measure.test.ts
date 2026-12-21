import { describe, expect, it, vi } from 'vitest';
import { utf8DecodeFallback } from '../src/bytes';
import type * as SubtitleSync from '../src/index';
import {
  auditStorage,
  checkIndex,
  fromBase64,
  parseSignedFile,
  planSync,
  toHex,
  utf8Decode,
  verifyIndex,
  verifyPackage,
  type IndexEntry,
  type KeyStatement,
  type StoredPackage,
  type SubtitleIndex,
} from '../src/index';
import {
  Client,
  DAY,
  HOUR,
  NOW,
  Publisher,
  createKey,
  createRandom,
  crypto,
  iso,
  json,
  makePackage,
  platform,
  sha256,
  signFile,
} from './helpers';

/*
 * The numbers of the README's "Measured" section. Not part of the suite: it
 * takes about half a minute and holds a few hundred megabytes. Run it with
 *
 *   JFOX_MEASURE=1 pnpm exec vitest run packages/subtitle-sync/test/measure.test.ts --reporter=verbose
 *
 * and copy the table it prints. Every figure is the median of several runs
 * after a warm-up. "Own decoder" is the same work where the platform has no
 * `TextDecoder`, so that `utf8Decode` falls back to the library's decoder.
 */

const enabled = platform.process?.env.JFOX_MEASURE === '1';
const rows: [string, string][] = [];
const note = (label: string, value: string) => rows.push([label, value]);

async function median(runs: number, work: () => unknown): Promise<number> {
  // Warm-up: the first runs measure the compiler, not the code.
  for (let i = 0; i < Math.min(10, runs); i++) await work();
  const times: number[] = [];
  for (let run = 0; run < runs; run++) {
    const start = platform.performance.now();
    await work();
    times.push(platform.performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

const ms = (time: number): string =>
  time < 1 ? `${time.toFixed(2)} ms` : time < 10 ? `${time.toFixed(1)} ms` : `${Math.round(time)} ms`;
const kb = (bytes: number): string => `${Math.round(bytes / 1000)} KB`;

type Library = typeof SubtitleSync;

/** The library as a page without `TextDecoder` gets it: a fresh copy of the module, loaded with the global gone. */
async function withoutTextDecoder<T>(work: (library: Library) => Promise<T>): Promise<T> {
  vi.resetModules();
  vi.stubGlobal('TextDecoder', undefined);
  try {
    return await work(await import('../src/index'));
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
}

/** An index of `count` live-action entries in three languages, and a store that is a step behind it. */
function library(count: number): { index: SubtitleIndex; local: StoredPackage[] } {
  const random = createRandom(count);
  const entries: IndexEntry[] = [];
  const local: StoredPackage[] = [];
  for (let i = 0; i < count; i++) {
    const revision = 1 + random.int(5);
    const entry: IndexEntry = {
      id: `JFX-${String(i).padStart(5, '0')}`,
      kind: 'live-action',
      revision,
      sha256: toHex(random.bytes(32)),
      size: 40_000 + random.int(80_000),
      languages: ['zh', 'ja', 'en'],
      status: random.chance(0.03) ? 'withdrawn' : 'active',
    };
    entries.push(entry);
    if (!random.chance(0.9)) continue;
    const { id, size, languages } = entry;
    const same = random.chance(0.8);
    local.push({
      id,
      kind: 'live-action',
      revision: same ? revision : revision + 1,
      sha256: same ? entry.sha256 : toHex(random.bytes(32)),
      size,
      languages,
    });
  }
  const index: SubtitleIndex = {
    type: 'jfox.subtitle-index',
    schema: 1,
    version: 7,
    issued: iso(NOW - HOUR),
    expires: iso(NOW + 14 * DAY),
    entries,
  };
  return { index, local };
}

describe.runIf(enabled)('measurements (JFOX_MEASURE=1)', () => {
  it('the index', { timeout: 300_000 }, async () => {
    const signer = await createKey();
    const keys: KeyStatement = {
      type: 'jfox.subtitle-keys',
      schema: 1,
      version: 1,
      issued: iso(NOW - HOUR),
      expires: iso(NOW + 365 * DAY),
      current: signer.publicKey,
      next: null,
      revoked: [],
    };
    for (const count of [1000, 10_000]) {
      const { index, local } = library(count);
      const payload = json(index);
      const file = await signFile(payload, signer);
      const signature = fromBase64(parseSignedFile(file)!.signatures[0]!.signature)!;
      const key = fromBase64(signer.publicKey)!;
      const runs = count === 1000 ? 101 : 21;
      const at = `${count} entries (${kb(payload.length)}, ${Math.round(payload.length / count)} bytes an entry)`;
      expect(await verifyIndex(file, { keys, crypto })).toMatchObject({ ok: true });

      note(`${at}: verifyIndex`, ms(await median(runs, () => verifyIndex(file, { keys, crypto }))));
      note(
        `${at}: verifyIndex, own decoder`,
        ms(await withoutTextDecoder((own) => median(runs, () => own.verifyIndex(file, { keys, crypto })))),
      );
      note(`${at}:   signature`, ms(await median(runs, () => crypto.verifyEd25519(key, signature, payload))));
      note(`${at}:   SHA-256 of the payload`, ms(await median(runs, () => sha256(payload))));
      note(`${at}:   UTF-8, platform`, ms(await median(runs, () => utf8Decode(payload))));
      note(`${at}:   UTF-8, own decoder`, ms(await median(runs, () => utf8DecodeFallback(payload))));
      const text = utf8Decode(payload)!;
      note(`${at}:   JSON.parse`, ms(await median(runs, () => JSON.parse(text))));
      const parsed: unknown = JSON.parse(text);
      note(`${at}:   checkIndex`, ms(await median(runs, () => checkIndex(parsed))));

      note(
        `${at}: planSync, first sync`,
        ms(await median(runs, () => planSync({ indexVersion: 0, packages: [] }, index, { now: NOW }))),
      );
      const update = planSync({ indexVersion: 7, packages: local }, index, { now: NOW });
      if (!update.ok) throw new Error(update.detail);
      const { plan } = update;
      const share = (n: number) => `${Math.round((100 * n) / count)}%`;
      note(
        `${at}: planSync, update (${share(plan.unchanged)} unchanged, ${share(plan.replace.length)} replaced, ` +
          `${share(plan.download.length)} new, ${share(plan.remove.length)} removed)`,
        ms(await median(runs, () => planSync({ indexVersion: 7, packages: local }, index, { now: NOW }))),
      );
    }
  });

  it('a package', { timeout: 300_000 }, async () => {
    const pack = makePackage('JFX-204', { cues: 700, languages: ['zh', 'ja', 'en'] });
    const bytes = json(pack);
    const entry: IndexEntry = {
      id: pack.id,
      kind: pack.kind,
      revision: pack.revision,
      sha256: await sha256(bytes),
      size: bytes.length,
      languages: pack.languages,
      status: 'active',
    };
    expect(await verifyPackage(bytes, entry, crypto)).toMatchObject({ ok: true });
    const at = `a package of 700 cues in three languages (${kb(bytes.length)})`;
    note(`${at}: verifyPackage`, ms(await median(201, () => verifyPackage(bytes, entry, crypto))));
    note(
      `${at}: verifyPackage, own decoder`,
      ms(await withoutTextDecoder((own) => median(201, () => own.verifyPackage(bytes, entry, crypto)))),
    );
    note(`${at}:   UTF-8, platform`, ms(await median(201, () => utf8Decode(bytes))));
    note(`${at}:   UTF-8, own decoder`, ms(await median(201, () => utf8DecodeFallback(bytes))));
  });

  it('whole syncs', { timeout: 600_000 }, async () => {
    const publisher = await Publisher.create();
    for (let i = 0; i < 1000; i++) {
      await publisher.add(`JFX-${String(i).padStart(4, '0')}`, { cues: 700, languages: ['zh', 'ja', 'en'] });
    }
    await publisher.publishIndex();
    const total = publisher.active.reduce((sum, p) => sum + p.bytes.length, 0);
    const at = `1,000 such packages (${Math.round(total / 1e6)} MB), host and storage in memory`;

    note(
      `${at}: first sync`,
      ms(
        await median(5, async () => {
          const result = await new Client(publisher).sync();
          if (result.status !== 'complete') throw new Error(result.status);
        }),
      ),
    );
    note(
      `${at}: first sync, own decoder`,
      ms(
        await withoutTextDecoder(async (own) => {
          const host = new Client(publisher).host;
          return median(5, async () => {
            const result = await own.runSync({
              fetch: host.fetch,
              storage: new own.MemoryStorage(),
              crypto: own.webCrypto(platform.crypto.subtle),
              rootKeys: [publisher.root.publicKey],
              now: () => NOW,
            });
            if (result.status !== 'complete') throw new Error(result.status);
          });
        }),
      ),
    );
    const client = new Client(publisher);
    await client.sync();
    note(
      `${at}: a sync that finds nothing changed`,
      ms(
        await median(21, async () => {
          const result = await client.sync();
          if (result.status !== 'complete' || result.stored.length > 0) throw new Error(result.status);
        }),
      ),
    );
    note(`${at}: auditStorage`, ms(await median(5, () => auditStorage(client.memory, crypto))));
  });

  it('prints the table', () => {
    const width = Math.max(...rows.map(([label]) => label.length));
    const lines = rows.map(([label, value]) => `${label.padEnd(width)}  ${value}`);
    const node = platform.process?.version ?? 'unknown';
    platform.console.log(`Node ${node}, WebCrypto of the platform; medians\n${lines.join('\n')}`);
    expect(rows.length).toBeGreaterThan(0);
  });
});
