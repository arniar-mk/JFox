import { MAX_FILE_BYTES, createImportedPackage, parseSubtitles, type SubtitlePackage } from '@jfox/subtitle-core';
import type { Api, ApiErrorCode } from '../api';
import { summarize, type TitleRecord } from '../fixtures/catalog';
import { RECENT_UPDATES, SUBTITLE_LIBRARY, updateTime } from '../fixtures/system';
import {
  playableKey,
  type Episode,
  type ImportedSubtitles,
  type PlayableRef,
  type SubtitleLibraryStatus,
} from '../types';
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

/** The file imported last. */
const lastOf = (tracks: ImportRecord['tracks']) => tracks.reduce((a, b) => (b.importedAt >= a.importedAt ? b : a));

export function createSubtitlesMock(
  ctx: MockContext,
): Pick<
  Api,
  | 'getSubtitlePackage'
  | 'getSubtitleLibrary'
  | 'syncSubtitleLibrary'
  | 'importSubtitles'
  | 'removeImportedSubtitles'
  | 'restoreImportedSubtitles'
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
      imported: state.imports
        .flatMap(({ target, tracks }): ImportedSubtitles[] => {
          const title = ctx.summary(target.titleId);
          const pack = ctx.packages.get(playableKey(target));
          if (!title || !pack || pack.revision !== 0 || !ctx.kinds.includes(title.kind)) return [];
          const { language, filename, importedAt } = lastOf(tracks);
          return [
            { target, title, languages: pack.languages, language, cueCount: pack.cues.length, filename, importedAt },
          ];
        })
        .sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
    };
  };
  /** Without a central library (`capabilities.subtitleSync` false): what was imported, and nothing to sync. */
  const importedOnly = (): SubtitleLibraryStatus => ({
    ...status(),
    titleCount: new Set(state.imports.map((entry) => entry.target.titleId)).size,
    sizeBytes: JSON.stringify(state.imports).length,
  });
  // Never rejects: a page that cannot verify reports a library that has never synced.
  let starting: Promise<{ publisher: Publisher; client: LibraryClient } | null> | null = null;
  const loaded = () =>
    (starting ??= start().then((value) => {
      library = value;
      if (!value) state.syncFailure = { reason: 'unavailable', at: started };
      return value;
    }));

  /** The title, and the episode if one is named, that a file can be bound to; or why there is none. */
  const unitOf = (target: PlayableRef): ApiErrorCode | { record: TitleRecord; episode: Episode | null } => {
    const record = ctx.records.get(target.titleId);
    const episode = record?.episodes.find((e) => e.id === target.episodeId) ?? null;
    if (!record || (target.episodeId && !episode)) return 'not-found';
    // A series takes subtitles per episode.
    if (!episode && record.episodeCount !== null) return 'invalid';
    return { record, episode };
  };

  /** Gives a title or an episode the subtitles imported for it. */
  const attach = ({ target, tracks }: ImportRecord) => {
    const unit = unitOf(target);
    if (typeof unit === 'string') return;
    const { record, episode } = unit;
    const key = playableKey(target);
    if (!original.has(record.id)) original.set(record.id, record);
    if (!originalPackages.has(key)) originalPackages.set(key, ctx.packages.get(key));

    const minutes = episode ? episode.runtimeMinutes : record.runtimeMinutes;
    const pack = createImportedPackage({
      id: `local:${key}`,
      unit: {
        titleId: record.id,
        episodeId: episode?.id ?? null,
        ...(episode ? { episodeNumber: episode.number } : {}),
      },
      kind: record.kind,
      durationMs: (minutes ?? 0) * 60_000,
      tracks: tracks.map(({ language, cues }) => ({
        language,
        cues: cues.map(([start, end, text]) => ({ start, end, text })),
      })),
    });
    ctx.packages.set(key, pack);
    const at = lastOf(tracks).importedAt;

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
  };

  /** Puts the unit back as the library has it, keeping other imports of the same series. */
  const detach = (target: PlayableRef) => {
    const key = playableKey(target);
    const pack = originalPackages.get(key);
    if (pack) ctx.packages.set(key, pack);
    else ctx.packages.delete(key);
    originalPackages.delete(key);
    const record = original.get(target.titleId);
    if (!record) return;
    original.delete(target.titleId);
    ctx.records.set(record.id, record);
    for (const other of [...state.imports].reverse()) {
      if (other.target.titleId === target.titleId) attach(other);
    }
  };

  const tracksOf = (target: PlayableRef) =>
    state.imports.find((entry) => playableKey(entry.target) === playableKey(target))?.tracks ?? [];

  /** What is imported for a unit from here on. */
  const hold = ({ titleId, episodeId }: PlayableRef, tracks: ImportRecord['tracks']) => {
    const target = { titleId, ...(episodeId ? { episodeId } : {}) };
    const others = state.imports.filter((entry) => playableKey(entry.target) !== playableKey(target));
    if (tracks.length > 0) {
      state.imports = [{ target, tracks }, ...others];
      attach({ target, tracks });
    } else {
      state.imports = others;
      detach(target);
    }
    ctx.save();
    ctx.emit('subtitle-library');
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

    importSubtitles({ target, filename, content, language }) {
      const unit = unitOf(target);
      if (typeof unit === 'string') return ctx.fail(unit);
      const parsed = new Blob([content]).size > MAX_FILE_BYTES ? null : parseSubtitles(content, filename);
      if (!parsed || parsed.cues.length === 0) return ctx.fail('invalid');
      const importedAt = new Date(ctx.now()).toISOString();
      const cues = parsed.cues.map(({ start, end, text }) => [start, end, text] as const);
      const before = tracksOf(target).find((track) => track.language === language);
      const others = tracksOf(target).filter((track) => track !== before);
      hold(target, [...others, { language, filename, importedAt, cues }]);
      return ctx.reply({
        cueCount: cues.length,
        diagnostics: parsed.diagnostics,
        replaced: before ? { ...before, replacedAt: importedAt } : null,
      });
    },

    removeImportedSubtitles(target, language) {
      if (!ctx.records.has(target.titleId)) return ctx.fail('not-found');
      const tracks = tracksOf(target);
      const removed = tracks.filter((track) => language === undefined || track.language === language);
      if (removed.length > 0)
        hold(
          target,
          tracks.filter((track) => !removed.includes(track)),
        );
      return ctx.reply(removed.map((track) => ({ ...track, replacedAt: null })));
    },

    restoreImportedSubtitles(target, tracks) {
      const unit = unitOf(target);
      if (typeof unit === 'string') return ctx.fail(unit);
      for (const { replacedAt, ...track } of tracks) {
        const there = tracksOf(target).find(({ language }) => language === track.language);
        if (there && there.importedAt !== replacedAt) continue;
        hold(target, [...tracksOf(target).filter((other) => other !== there), track]);
      }
      return ctx.reply(undefined);
    },
  };
}
