import {
  deriveBand,
  parseSubtitles,
  toCues,
  type Cue,
  type Diagnostic,
  type SubtitlePackage,
} from '@jfox/subtitle-core';
import type { Api, ApiErrorCode } from '../api';
import { summarize, type TitleRecord } from '../fixtures/catalog';
import { RECENT_UPDATES, SUBTITLE_LIBRARY, updateTime } from '../fixtures/system';
import { playableKey, type ImportedSubtitles, type LanguageCode, type SubtitleLibraryStatus } from '../types';
import type { ImportRecord, MockContext } from './context';
import {
  ADDED_LANGUAGE,
  createLibraryClient,
  createPublisher,
  HELD_INDEX,
  LATEST_INDEX,
  UPDATED_TITLE,
  withoutLanguage,
  type LibraryClient,
  type Publisher,
  type SyncOutcome,
} from './library';

const MINUTE = 60_000;

export function createSubtitlesMock(
  ctx: MockContext,
): Pick<
  Api,
  'getSubtitlePackage' | 'getSubtitleLibrary' | 'syncSubtitleLibrary' | 'importSubtitles' | 'removeImportedSubtitles'
> {
  let running: Promise<SubtitleLibraryStatus> | null = null;
  /** The sync a `syncing` scenario starts with, which never ends: asking for another joins it. */
  let stuck: Promise<SubtitleLibraryStatus> | null = null;
  // Update times are fixed when the mock starts: they do not creep forward while the app stays open.
  const started = ctx.now();
  const { state } = ctx;
  const scenario = ctx.options.library ?? 'synced';
  /** Set once the publisher is up and the device is where the scenario starts it. */
  let library: { publisher: Publisher; client: LibraryClient } | null = null;
  // The records and packages as the fixtures have them, to put back when an import goes.
  const original = new Map<string, TitleRecord>();
  const originalPackages = new Map<string, SubtitlePackage | undefined>();

  /** Puts a package the library holds into the catalogue: the title (or episode) now has these subtitles. */
  const apply = (pack: SubtitlePackage) => {
    const key = playableKey(pack.unit);
    const update = RECENT_UPDATES.find(
      (u) =>
        u.id === pack.unit.titleId && (u.episodeId ?? null) === pack.unit.episodeId && u.revision === pack.revision,
    );
    const at = update ? new Date(updateTime(update, started)).toISOString() : null;
    // An import stands in for the library's subtitles: the library's come back when it goes.
    if (state.imports.some((i) => playableKey(i.target) === key)) {
      originalPackages.set(key, pack);
      return;
    }
    ctx.packages.set(key, pack);
    const record = ctx.records.get(pack.unit.titleId);
    if (!record) return;
    if (pack.unit.episodeId) {
      const episodes = record.episodes.map((e) =>
        e.id === pack.unit.episodeId ? { ...e, subtitles: summarize(pack, at) } : e,
      );
      ctx.records.set(record.id, { ...record, episodes });
    } else {
      ctx.records.set(record.id, { ...record, subtitles: summarize(pack, at) });
    }
  };

  /*
   * The library: what the publisher issues is the fixtures' packages. Index
   * 317 had the updated title one revision back, without English; 318 has it
   * as the fixtures do. Unless the device never synced, the catalogue starts
   * as 317 left it.
   */
  const latest = [...ctx.packages.values()];
  const newest = ctx.packages.get(playableKey({ titleId: UPDATED_TITLE }));
  const before = newest && withoutLanguage(newest, ADDED_LANGUAGE, newest.revision - 1);
  const held = latest.map((pack) => (pack === newest && before ? before : pack));
  if (scenario !== 'never' && before) apply(before);

  /** Runs one sync and records what it came to. */
  const runOnce = async (library: { client: LibraryClient }, now: () => number): Promise<SyncOutcome> => {
    state.syncProgress = 0;
    ctx.emit('subtitle-library');
    try {
      const outcome = await library.client.sync(now, (share) => {
        state.syncProgress = share;
        ctx.emit('subtitle-library');
      });
      outcome.stored.forEach(apply);
      if (outcome.ok) {
        state.syncFailure = null;
        state.lastSync = { added: outcome.added, updated: outcome.updated };
      } else {
        state.syncFailure = { reason: outcome.reason, at: now() };
      }
      return outcome;
    } finally {
      state.syncProgress = null;
      ctx.emit('subtitle-library');
    }
  };

  /**
   * Keys, index and the device's starting point, made the first time the
   * library is asked about. `null`: this page cannot verify signatures (no
   * WebCrypto Ed25519).
   */
  const start = async (): Promise<{ publisher: Publisher; client: LibraryClient } | null> => {
    try {
      const publisher = await createPublisher(started);
      const client = createLibraryClient(publisher, ctx.kinds);
      const library = { publisher, client };
      const { host } = publisher;
      host.durationMs = 0;
      await publisher.publish(HELD_INDEX, held, started - 2 * 24 * 60 * MINUTE);
      if (scenario !== 'never') {
        const at = started - SUBTITLE_LIBRARY.lastSyncedMinutesAgo * MINUTE;
        await client.sync(
          () => at,
          () => undefined,
        );
      }
      await publisher.publish(LATEST_INDEX, latest, started - SUBTITLE_LIBRARY.latestIssuedMinutesAgo * MINUTE);
      host.durationMs = ctx.syncMs;
      if (scenario === 'failing' || scenario === 'tampered') {
        host.mode = scenario === 'failing' ? 'down' : 'tampered';
        await runOnce(library, () => started - SUBTITLE_LIBRARY.failedMinutesAgo * MINUTE);
      } else if (scenario === 'syncing') {
        host.mode = 'stalled';
        const stalled = new Promise<void>((resolve) => (host.onStall = resolve));
        stuck = runOnce(library, ctx.now).then(() => status());
        await stalled;
      }
      return library;
    } catch {
      return null;
    }
  };

  const status = (): SubtitleLibraryStatus => {
    const holding = library?.client.holding() ?? { titleCount: 0, sizeBytes: 0, indexVersion: null, syncedAt: null };
    const synced = holding.syncedAt !== null;
    return {
      state: state.syncProgress !== null ? 'syncing' : state.syncFailure ? 'error' : 'idle',
      progress: state.syncProgress,
      titleCount: holding.titleCount,
      sizeBytes: holding.sizeBytes,
      lastSyncedAt: synced ? new Date(holding.syncedAt!).toISOString() : null,
      indexRevision: holding.indexVersion,
      failure: state.syncFailure && {
        reason: state.syncFailure.reason,
        at: new Date(state.syncFailure.at).toISOString(),
      },
      lastSync: state.lastSync,
      // What changed lately, as far as this device holds it: an update it has not synced yet is not listed.
      recent: synced
        ? RECENT_UPDATES.flatMap((update) => {
            const title = ctx.summary(update.id);
            if (!title || !ctx.kinds.includes(title.kind)) return [];
            const pack = originalPackages.get(playableKey({ titleId: update.id, episodeId: update.episodeId }));
            const holds = pack ?? ctx.packages.get(playableKey({ titleId: update.id, episodeId: update.episodeId }));
            if (!holds || holds.revision < update.revision) return [];
            return [
              {
                title,
                episodeId: update.episodeId ?? null,
                change: update.change,
                language: update.language,
                revision: update.revision,
                at: new Date(updateTime(update, started)).toISOString(),
              },
            ];
          })
        : [],
      imported: state.imports.flatMap((entry): ImportedSubtitles[] => {
        const title = ctx.summary(entry.target.titleId);
        const pack = ctx.packages.get(playableKey(entry.target));
        if (!title || !pack || pack.revision !== 0 || !ctx.kinds.includes(title.kind)) return [];
        return [
          {
            target: entry.target,
            title,
            language: entry.language as LanguageCode,
            cueCount: pack.cues.length,
            filename: entry.filename,
            importedAt: new Date(entry.at).toISOString(),
          },
        ];
      }),
    };
  };
  /** Without a central library (`capabilities.subtitleSync` false): what was imported, and nothing to sync. */
  const importedOnly = (): SubtitleLibraryStatus => ({
    ...status(),
    titleCount: new Set(state.imports.map((entry) => entry.target.titleId)).size,
    sizeBytes: state.imports.reduce((sum, entry) => sum + entry.content.length, 0),
  });
  // Never rejects: a page that cannot verify reports a library that has never synced.
  let starting: Promise<{ publisher: Publisher; client: LibraryClient } | null> | null = null;
  const loaded = () =>
    (starting ??= start().then((value) => {
      library = value;
      if (!value) state.syncFailure = { reason: 'unavailable', at: started };
      return value;
    }));

  /** Attaches parsed subtitles to a title or an episode; an error code when the target or the file is unusable. */
  const attach = (
    entry: ImportRecord,
  ): { readonly error: ApiErrorCode } | { readonly cues: Cue[]; readonly diagnostics: readonly Diagnostic[] } => {
    const record = ctx.records.get(entry.target.titleId);
    const episodeId = entry.target.episodeId ?? null;
    const episode = episodeId ? record?.episodes.find((e) => e.id === episodeId) : undefined;
    if (!record || (episodeId && !episode)) return { error: 'not-found' };
    // A series takes subtitles per episode.
    if (!episodeId && record.episodeCount !== null) return { error: 'invalid' };
    const parsed = parseSubtitles(entry.content, entry.filename);
    if (!parsed || parsed.cues.length === 0) return { error: 'invalid' };

    const key = playableKey(entry.target);
    if (!original.has(record.id)) original.set(record.id, record);
    if (!originalPackages.has(key)) originalPackages.set(key, ctx.packages.get(key));

    const cues = toCues(parsed.cues, entry.language as LanguageCode);
    const end = cues.reduce((latest, cue) => Math.max(latest, cue.end), 0);
    const minutes = episode ? episode.runtimeMinutes : record.runtimeMinutes;
    const durationMs = Math.max((minutes ?? 0) * 60_000, end);
    const pack: SubtitlePackage = {
      schema: 1,
      id: `local:${key}`,
      unit: { titleId: record.id, episodeId, ...(episode ? { episodeNumber: episode.number } : {}) },
      revision: 0,
      kind: record.kind,
      durationMs,
      languages: [entry.language as LanguageCode],
      cues,
      band: deriveBand(cues, { durationMs }),
    };
    ctx.packages.set(key, pack);
    const at = new Date(entry.at).toISOString();

    // The title (or the episode) now has subtitles everywhere it is listed.
    if (episode) {
      const episodes = record.episodes.map((e) => (e.id === episode.id ? { ...e, subtitles: summarize(pack, at) } : e));
      const available = episodes.map((e) => e.subtitles !== null);
      ctx.records.set(record.id, {
        ...record,
        episodes,
        coverage: { total: episodes.length, withSubtitles: available.filter(Boolean).length, available },
      });
    } else {
      ctx.records.set(record.id, { ...record, subtitles: summarize(pack, at) });
    }
    return { cues, diagnostics: parsed.diagnostics };
  };

  // What was imported before a reload is there again.
  for (const entry of [...state.imports].reverse()) attach(entry);

  return {
    getSubtitlePackage: (ref) => ctx.reply(ctx.packages.get(playableKey(ref)) ?? null),

    getSubtitleLibrary: () =>
      ctx.capabilities.subtitleSync ? loaded().then(() => ctx.reply(status())) : ctx.reply(importedOnly()),

    syncSubtitleLibrary() {
      if (!ctx.capabilities.subtitleSync) return ctx.reply(importedOnly());
      // One sync at a time: a second call joins the one in flight.
      if (stuck) return stuck;
      running ??= (async () => {
        try {
          const ready = await loaded();
          if (stuck) return stuck;
          if (!ready) return ctx.fail('unavailable');
          const outcome = await runOnce(ready, ctx.now);
          if (!outcome.ok) return ctx.fail('unavailable');
          return status();
        } finally {
          running = null;
        }
      })();
      return running;
    },

    importSubtitles(request) {
      const entry: ImportRecord = {
        target: {
          titleId: request.target.titleId,
          ...(request.target.episodeId ? { episodeId: request.target.episodeId } : {}),
        },
        filename: request.filename,
        language: request.language,
        content: request.content,
        at: ctx.now(),
      };
      const result = attach(entry);
      if ('error' in result) return ctx.fail(result.error);
      const key = playableKey(entry.target);
      state.imports = [entry, ...state.imports.filter((i) => playableKey(i.target) !== key)];
      ctx.save();
      ctx.emit('subtitle-library');
      return ctx.reply({ cueCount: result.cues.length, diagnostics: result.diagnostics });
    },

    removeImportedSubtitles(target) {
      const key = playableKey(target);
      if (!state.imports.some((i) => playableKey(i.target) === key)) return ctx.fail('not-found');
      state.imports = state.imports.filter((i) => playableKey(i.target) !== key);
      const pack = originalPackages.get(key);
      if (pack) ctx.packages.set(key, pack);
      else ctx.packages.delete(key);
      originalPackages.delete(key);
      // Put the record back as the fixtures had it, keeping other imports of the same series.
      const record = original.get(target.titleId);
      if (record) {
        original.delete(target.titleId);
        ctx.records.set(record.id, record);
        for (const other of [...state.imports].reverse()) {
          if (other.target.titleId === target.titleId) attach(other);
        }
      }
      ctx.save();
      ctx.emit('subtitle-library');
      return ctx.reply(undefined);
    },
  };
}
