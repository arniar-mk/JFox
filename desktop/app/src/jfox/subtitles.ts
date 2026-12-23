// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Local subtitle library storage and routes (M9):
//
//   R28  GET  /api/v1/jfox/subtitles/library   library status and imported entries
//   R29  POST /api/v1/jfox/subtitles/sync      rescan local subtitle folder
//   R30  POST /api/v1/jfox/subtitles/import    import .srt / .vtt track (merges bilingual tracks)
//   R31  POST /api/v1/jfox/subtitles/remove    remove one language of a unit, or all of them
//   R32  GET  /api/v1/jfox/subtitles/package   merged SubtitlePackage for a playable unit
//   R33  POST /api/v1/jfox/subtitles/search    cue text search across stored units
//   R44  POST /api/v1/jfox/subtitles/restore   put back a language that was removed or replaced
//
// Persists one atomic JSON file per playable unit under <dirname(jfoxDatabase)>/subtitles/
// keyed by base64url(unitKey) so no user/title string ever enters a filesystem path directly.
// Nothing of a removed or replaced file is kept: the answer hands it back, and whoever asked
// can restore it from that, also after a restart.
// This module does not import 'electron'.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ShellHooks } from '../shell-hooks.js';
import { body, query, textParam } from './calls.js';
import { badRequest, notFound } from './errors.js';
import { MAX_FILE_BYTES, MAX_LINE_HITS, createImportedPackage, parseSubtitles, searchCues, shareHits, type LanguageCode, type SubtitlePackage } from './libs.js';
import type { Jfox } from './service.js';
import type { Row } from './store.js';
import { b64u, type TitleStore } from './titles.js';
import type {
  ContentKind,
  ImportedSubtitles,
  ImportedTrack,
  SubtitleHit,
  SubtitleImportResponse,
  SubtitleLibraryResponse,
  SubtitlePackageResponse,
  SubtitleQuery,
  SubtitleRemoveResponse,
  SubtitleRestoreResponse,
  SubtitleSearchResponse,
  SubtitleSummary,
  TitleSummary,
} from './types.js';

const MAX_FILENAME = 512;
const MAX_LANGUAGE = 32;
const MAX_SEARCH_TEXT = 256;
const LANGUAGE_RE = /^[A-Za-z0-9-]+$/;
const KINDS: readonly ContentKind[] = ['live-action', 'animation'];

interface StoredTrack {
  readonly language: string;
  readonly filename: string;
  readonly importedAt: string;
  readonly cues: ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }>;
}

interface StoredSubtitleUnit {
  readonly version: 1;
  readonly titleId: string;
  readonly episodeId: string | null;
  readonly tracks: Readonly<Record<string, StoredTrack>>;
  readonly latestLanguage: string;
  readonly latestFilename: string;
  readonly importedAt: string;
  readonly package: SubtitlePackage;
}

interface CachedUnit {
  readonly unit: StoredSubtitleUnit;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

/** What a unit's package takes from its title. */
interface TitleFacts {
  readonly kind: ContentKind;
  readonly runtimeMinutes: number | null;
}

export interface ImportTrackInput extends TitleFacts {
  readonly titleId: string;
  readonly episodeId: string | null;
  readonly filename: string;
  readonly content: string;
  readonly language: string;
}

const factsOf = (row: Row): TitleFacts => ({
  kind: row.kind === 'animation' ? 'animation' : 'live-action',
  runtimeMinutes: row.runtime_minutes === null || row.runtime_minutes === undefined ? null : Number(row.runtime_minutes),
});

const unitKeyOf = (titleId: string, episodeId: string | null) => (episodeId ? `${titleId}#${episodeId}` : titleId);

/** A track as the answer hands it back when it goes. */
const handBack = ({ language, filename, importedAt, cues }: StoredTrack, replacedAt: string | null): ImportedTrack => ({
  language: language as LanguageCode,
  filename,
  importedAt,
  replacedAt,
  cues: cues.map(({ start, end, text }) => [start, end, text] as const),
});

function isStoredUnit(value: unknown): value is StoredSubtitleUnit {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    row.version === 1 &&
    typeof row.titleId === 'string' &&
    row.titleId !== '' &&
    (row.episodeId === null || typeof row.episodeId === 'string') &&
    typeof row.tracks === 'object' &&
    row.tracks !== null &&
    !Array.isArray(row.tracks) &&
    typeof row.latestLanguage === 'string' &&
    typeof row.latestFilename === 'string' &&
    typeof row.importedAt === 'string' &&
    typeof row.package === 'object' &&
    row.package !== null
  );
}

export class SubtitleStore {
  private readonly units = new Map<string, CachedUnit>();
  private lastSyncedAt: string | null = null;
  private indexRevision: number | null = null;
  private lastSync: { readonly added: number; readonly updated: number } | null = null;
  private tempCounter = 0;
  private titles: Pick<TitleStore, 'resolve' | 'revision'> | null = null;
  /** The titles' revision the units were last followed at. */
  private followedAt = -1;
  private inPass = false;

  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.hydrate();
    if (this.units.size > 0) this.indexRevision = 1;
  }

  private fileFor(key: string): string {
    return join(this.dir, b64u(key) + '.json');
  }

  private readEntry(filePath: string): CachedUnit | null {
    try {
      const stat = statSync(filePath);
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
      if (!isStoredUnit(parsed)) return null;
      return { unit: parsed, sizeBytes: stat.size, mtimeMs: stat.mtimeMs };
    } catch {
      return null;
    }
  }

  private hydrate(): { added: number; updated: number } {
    let added = 0;
    let updated = 0;
    let entries: string[];
    try {
      entries = readdirSync(this.dir);
    } catch {
      return { added, updated };
    }
    const seen = new Set<string>();
    for (const name of entries) {
      if (name.startsWith('.') || !name.endsWith('.json')) continue;
      const entry = this.readEntry(join(this.dir, name));
      if (!entry) continue;
      const key = unitKeyOf(entry.unit.titleId, entry.unit.episodeId);
      seen.add(key);
      const prev = this.units.get(key);
      if (!prev) {
        this.units.set(key, entry);
        added++;
      } else if (entry.mtimeMs > prev.mtimeMs || entry.sizeBytes !== prev.sizeBytes) {
        this.units.set(key, entry);
        updated++;
      }
    }
    for (const key of [...this.units.keys()]) {
      if (!seen.has(key)) this.units.delete(key);
    }
    this.followedAt = -1;
    return { added, updated };
  }

  /** Whose subtitles these are: called once, when the titles are there. */
  attachTo(titles: Pick<TitleStore, 'resolve' | 'revision'>): void {
    this.titles = titles;
    this.follow();
  }

  /**
   * Files a unit under its title's present id. A title without a code goes over to another
   * id once a source states the code (titles.ts, superseded_by), and so does one whose code
   * was corrected. Where both ids have the same language, the newer import stays.
   */
  private follow(): void {
    const { titles } = this;
    if (!titles || this.units.size === 0 || titles.revision === this.followedAt) return;
    for (const { unit } of [...this.units.values()]) {
      const row = titles.resolve(unit.titleId);
      if (!row || row.id === unit.titleId) continue;
      const id = String(row.id);
      const tracks = [...this.tracksOf(id, unit.episodeId), ...Object.values(unit.tracks)]
        .sort((a, b) => a.importedAt.localeCompare(b.importedAt));
      try {
        this.write(id, unit.episodeId, tracks, factsOf(row));
        this.write(unit.titleId, unit.episodeId, [], factsOf(row));
      } catch {
        // The disk refused it: the unit stays where it is until the titles change again.
      }
    }
    this.followedAt = titles.revision;
  }

  private tracksOf(titleId: string, episodeId: string | null): StoredTrack[] {
    return Object.values(this.units.get(unitKeyOf(titleId, episodeId))?.unit.tracks ?? {});
  }

  /** Stores what a unit holds from now on, the last track of a language counting; without a track nothing is left of it. */
  private write(titleId: string, episodeId: string | null, given: readonly StoredTrack[], facts: TitleFacts): void {
    const key = unitKeyOf(titleId, episodeId);
    const target = this.fileFor(key);
    const tracks = Object.fromEntries(given.map((track) => [track.language, track]));
    const kept = Object.values(tracks);
    if (kept.length === 0) {
      rmSync(target, { force: true });
      this.units.delete(key);
    } else {
      const latest = kept.reduce((a, b) => (b.importedAt >= a.importedAt ? b : a));
      const unit: StoredSubtitleUnit = {
        version: 1,
        titleId,
        episodeId,
        tracks,
        latestLanguage: latest.language,
        latestFilename: latest.filename,
        importedAt: latest.importedAt,
        package: createImportedPackage({
          id: 'local:' + key,
          unit: { titleId, episodeId },
          kind: facts.kind,
          durationMs: (facts.runtimeMinutes ?? 0) * 60_000,
          tracks: kept,
        }),
      };
      mkdirSync(this.dir, { recursive: true });
      const temp = target + `.tmp-${process.pid}-${++this.tempCounter}`;
      writeFileSync(temp, JSON.stringify(unit), 'utf8');
      renameSync(temp, target);
      const stat = statSync(target);
      this.units.set(key, { unit, sizeBytes: stat.size, mtimeMs: stat.mtimeMs });
    }
    this.indexRevision = (this.indexRevision ?? 0) + 1;
  }

  summaryOf(titleId: string, episodeId: string | null = null): SubtitleSummary | null {
    // Asked for every title of the index in one pass: looking for changed ids once is enough for it.
    if (!this.inPass) {
      this.inPass = true;
      queueMicrotask(() => { this.inPass = false; });
      this.follow();
    }
    const entry = this.units.get(unitKeyOf(titleId, episodeId));
    if (!entry) return null;
    const { unit } = entry;
    const pack = unit.package;
    return {
      languages: pack.languages,
      revision: 0,
      origin: 'local',
      updatedAt: unit.importedAt,
      durationMs: pack.durationMs,
      band: pack.band,
    };
  }

  packageOf(titleId: string, episodeId: string | null = null): SubtitlePackage | null {
    this.follow();
    return this.units.get(unitKeyOf(titleId, episodeId))?.unit.package ?? null;
  }

  importTrack(input: ImportTrackInput): SubtitleImportResponse {
    const parsed = parseSubtitles(input.content, input.filename);
    if (!parsed || parsed.cues.length === 0) {
      throw badRequest('subtitle file has no usable cues');
    }
    this.follow();
    const { titleId, episodeId, language, filename } = input;
    const tracks = this.tracksOf(titleId, episodeId);
    const before = tracks.find((track) => track.language === language);
    const importedAt = new Date(this.now()).toISOString();
    const cues = parsed.cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }));
    this.write(titleId, episodeId, [...tracks, { language, filename, importedAt, cues }], input);
    return {
      cueCount: parsed.cues.length,
      diagnostics: parsed.diagnostics,
      replaced: before ? handBack(before, importedAt) : null,
    };
  }

  /** Takes out one language, or all of them, and hands back what went. */
  remove(titleId: string, episodeId: string | null, facts: TitleFacts, language?: string): ImportedTrack[] {
    this.follow();
    const tracks = this.tracksOf(titleId, episodeId);
    const going = tracks.filter((track) => language === undefined || track.language === language);
    if (going.length > 0) this.write(titleId, episodeId, tracks.filter((track) => !going.includes(track)), facts);
    return going.map((track) => handBack(track, null));
  }

  /** Puts back a track that was removed or replaced, unless its language was imported again since. */
  restore(titleId: string, episodeId: string | null, facts: TitleFacts, track: StoredTrack, replacedAt: string | null): boolean {
    this.follow();
    const tracks = this.tracksOf(titleId, episodeId);
    const there = tracks.find(({ language }) => language === track.language);
    if (there && there.importedAt !== replacedAt) return false;
    this.write(titleId, episodeId, [...tracks, track], facts);
    return true;
  }

  sync(): { added: number; updated: number } {
    const result = this.hydrate();
    this.lastSyncedAt = new Date(this.now()).toISOString();
    this.indexRevision = this.indexRevision ?? 1;
    this.lastSync = result;
    return result;
  }

  status(resolveTitle: (titleId: string) => TitleSummary | null): SubtitleLibraryResponse {
    this.follow();
    const imported: ImportedSubtitles[] = [];
    const distinctTitles = new Set<string>();
    let sizeBytes = 0;
    for (const entry of this.units.values()) {
      sizeBytes += entry.sizeBytes;
      distinctTitles.add(entry.unit.titleId);
      const title = resolveTitle(entry.unit.titleId);
      if (!title) continue;
      imported.push({
        target: {
          titleId: entry.unit.titleId,
          ...(entry.unit.episodeId ? { episodeId: entry.unit.episodeId } : {}),
        },
        title,
        languages: entry.unit.package.languages,
        language: entry.unit.latestLanguage as LanguageCode,
        cueCount: entry.unit.package.cues.length,
        filename: entry.unit.latestFilename,
        importedAt: entry.unit.importedAt,
      });
    }
    imported.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    return {
      state: 'idle',
      progress: null,
      titleCount: distinctTitles.size,
      sizeBytes,
      lastSyncedAt: this.lastSyncedAt,
      indexRevision: this.indexRevision,
      failure: null,
      lastSync: this.lastSync,
      recent: [],
      imported,
    };
  }

  search(input: SubtitleQuery, resolveTitle: (titleId: string) => TitleSummary | null): SubtitleSearchResponse {
    if (input.text.trim() === '') return { hits: [], total: 0 };
    this.follow();
    const limit = input.limit ?? 50;
    const allowedIds = input.titleIds ? new Set(input.titleIds) : null;
    const films: SubtitleHit[][] = [];
    let total = 0;
    for (const entry of this.units.values()) {
      const pack = entry.unit.package;
      const { titleId, episodeId } = pack.unit;
      if (input.titleId && input.titleId !== titleId) continue;
      if (allowedIds && !allowedIds.has(titleId)) continue;
      if (input.titleId && input.episodeId && input.episodeId !== episodeId) continue;
      const title = resolveTitle(titleId);
      if (!title) continue;
      if (input.kind && title.kind !== input.kind) continue;
      const matches = searchCues(pack.cues, input.text, { languages: input.languages });
      total += matches.length;
      films.push(matches.slice(0, limit).map((match) => ({
        title,
        episodeId,
        episodeNumber: pack.unit.episodeNumber ?? null,
        cueIndex: match.index,
        startMs: match.cue.start,
        endMs: match.cue.end,
        text: match.cue.text,
        ranges: match.ranges,
      })));
    }
    return { hits: shareHits(films, limit), total };
  }
}

const recordOf = (raw: unknown, name: string): Record<string, unknown> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest(name + ' must be an object');
  return raw as Record<string, unknown>;
};

function readTarget(raw: unknown): { titleId: string; episodeId: string | null } {
  const row = recordOf(raw, 'target');
  const titleId = textParam(row.titleId, 'target.titleId', 512);
  let episodeId: string | null = null;
  if (row.episodeId !== undefined && row.episodeId !== null) {
    episodeId = textParam(row.episodeId, 'target.episodeId', 512);
  }
  return { titleId, episodeId };
}

function readLanguage(raw: unknown): string {
  const language = textParam(raw, 'language', MAX_LANGUAGE);
  if (!LANGUAGE_RE.test(language)) throw badRequest('invalid language code');
  return language;
}

function readTime(raw: unknown, name: string): string {
  const time = textParam(raw, name, 32);
  if (Number.isNaN(Date.parse(time))) throw badRequest(name + ' must be an ISO timestamp');
  return time;
}

/** What `handBack` made, on its way back. */
function readTrack(raw: unknown): { track: StoredTrack; replacedAt: string | null } {
  const row = recordOf(raw, 'track');
  if (!Array.isArray(row.cues) || row.cues.length === 0) throw badRequest('track.cues must be a list of cues');
  const cues = row.cues.map((cue: unknown) => {
    const [start, end, text] = Array.isArray(cue) ? (cue as unknown[]) : [];
    if (typeof start !== 'number' || typeof end !== 'number' || typeof text !== 'string') throw badRequest('a cue must be [start, end, text]');
    return { start, end, text };
  });
  return {
    track: {
      language: readLanguage(row.language),
      filename: textParam(row.filename, 'track.filename', MAX_FILENAME),
      importedAt: readTime(row.importedAt, 'track.importedAt'),
      cues,
    },
    replacedAt: row.replacedAt === null ? null : readTime(row.replacedAt, 'track.replacedAt'),
  };
}

function readSearchQuery(raw: unknown): SubtitleQuery {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!row || typeof row.text !== 'string' || row.text.length > MAX_SEARCH_TEXT) {
    throw badRequest('text must be a string of at most ' + MAX_SEARCH_TEXT + ' characters');
  }
  let languages: string[] | undefined;
  if (row.languages !== undefined) {
    if (!Array.isArray(row.languages) || row.languages.length > 16) {
      throw badRequest('languages must be an array of at most 16 codes');
    }
    languages = row.languages.map((item) => textParam(item, 'language', MAX_LANGUAGE));
  }
  let titleId: string | undefined;
  if (row.titleId !== undefined) titleId = textParam(row.titleId, 'titleId', 512);
  let episodeId: string | undefined;
  if (row.episodeId !== undefined) episodeId = textParam(row.episodeId, 'episodeId', 512);
  let titleIds: string[] | undefined;
  if (row.titleIds !== undefined) {
    if (!Array.isArray(row.titleIds) || row.titleIds.length > 2000) {
      throw badRequest('titleIds must be an array of at most 2000 ids');
    }
    titleIds = row.titleIds.map((item) => textParam(item, 'titleId', 512));
  }
  let kind: ContentKind | undefined;
  if (row.kind !== undefined) {
    if (!KINDS.includes(row.kind as ContentKind)) throw badRequest('unknown kind');
    kind = row.kind as ContentKind;
  }
  let limit: number | undefined;
  if (row.limit !== undefined) {
    if (typeof row.limit !== 'number' || !Number.isInteger(row.limit) || row.limit < 1 || row.limit > MAX_LINE_HITS) {
      throw badRequest('limit must be 1..' + MAX_LINE_HITS);
    }
    limit = row.limit;
  }
  return {
    text: row.text,
    ...(languages ? { languages } : {}),
    ...(titleId ? { titleId } : {}),
    ...(episodeId ? { episodeId } : {}),
    ...(titleIds ? { titleIds } : {}),
    ...(kind ? { kind } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

export function registerSubtitleRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  const base = '/api/v1/jfox/subtitles';
  const any = { audience: 'any' } as const;
  const computer = { audience: 'computer' } as const;
  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');
  const resolveSummary = (titleId: string): TitleSummary | null => {
    const row = jfox.titles.resolve(titleId);
    return row ? jfox.titles.summary(row) : null;
  };
  const changed = (titleId: string) => {
    jfox.titles.touchTitle(titleId);
    jfox.events.emit('subtitle-library');
  };
  jfox.subtitles.attachTo(jfox.titles);

  // R28
  hooks.route(app, 'GET', base + '/library', async (_request, reply): Promise<SubtitleLibraryResponse> => {
    noStore(reply);
    return jfox.subtitles.status(resolveSummary);
  }, any);

  // R29
  hooks.route(app, 'POST', base + '/sync', async (request, reply): Promise<SubtitleLibraryResponse> => {
    body(request);
    noStore(reply);
    jfox.subtitles.sync();
    jfox.events.emit('subtitle-library');
    return jfox.subtitles.status(resolveSummary);
  }, computer);

  /** The title a request names: its present id, and what a package takes from it. */
  const titleOf = (titleId: string) => {
    const row = jfox.titles.resolve(titleId);
    if (!row) throw notFound('unknown title');
    return { id: String(row.id), facts: factsOf(row) };
  };

  // R30
  hooks.route(app, 'POST', base + '/import', async (request, reply): Promise<SubtitleImportResponse> => {
    const given = body(request);
    const target = readTarget(given.target);
    const filename = textParam(given.filename, 'filename', MAX_FILENAME);
    if (typeof given.content !== 'string' || given.content.length < 1 || Buffer.byteLength(given.content) > MAX_FILE_BYTES) {
      throw badRequest('content must be 1..' + MAX_FILE_BYTES + ' bytes of text');
    }
    const language = readLanguage(given.language);
    const { id, facts } = titleOf(target.titleId);
    const result = jfox.subtitles.importTrack({ ...facts, titleId: id, episodeId: target.episodeId, filename, content: given.content, language });
    changed(id);
    noStore(reply);
    return result;
  }, computer);

  // R31
  hooks.route(app, 'POST', base + '/remove', async (request, reply): Promise<SubtitleRemoveResponse> => {
    const given = body(request);
    const target = readTarget(given.target);
    const language = given.language === undefined ? undefined : readLanguage(given.language);
    const { id, facts } = titleOf(target.titleId);
    const removed = jfox.subtitles.remove(id, target.episodeId, facts, language);
    if (removed.length > 0) changed(id);
    noStore(reply);
    return { ok: true, removed };
  }, computer);

  // R32
  hooks.route(app, 'GET', base + '/package', async (request, reply): Promise<SubtitlePackageResponse> => {
    const given = query(request);
    const titleId = textParam(given.titleId, 'titleId', 512);
    const episodeId = given.episodeId === undefined ? null : textParam(given.episodeId, 'episodeId', 512);
    const resolved = jfox.titles.resolve(titleId);
    const canonicalId = resolved ? String(resolved.id) : titleId;
    noStore(reply);
    return { package: jfox.subtitles.packageOf(canonicalId, episodeId) };
  }, any);

  // R33
  hooks.route(app, 'POST', base + '/search', async (request, reply): Promise<SubtitleSearchResponse> => {
    const given = readSearchQuery(body(request));
    const canonicalTitleId = given.titleId ? String(jfox.titles.resolve(given.titleId)?.id ?? given.titleId) : undefined;
    const canonicalTitleIds = given.titleIds
      ? given.titleIds.map((item) => String(jfox.titles.resolve(item)?.id ?? item))
      : undefined;
    noStore(reply);
    return jfox.subtitles.search(
      {
        ...given,
        ...(canonicalTitleId ? { titleId: canonicalTitleId } : {}),
        ...(canonicalTitleIds ? { titleIds: canonicalTitleIds } : {}),
      },
      resolveSummary,
    );
  }, any);

  // R44
  hooks.route(app, 'POST', base + '/restore', async (request, reply): Promise<SubtitleRestoreResponse> => {
    const given = body(request);
    const target = readTarget(given.target);
    const { track, replacedAt } = readTrack(given.track);
    const { id, facts } = titleOf(target.titleId);
    if (jfox.subtitles.restore(id, target.episodeId, facts, track, replacedAt)) changed(id);
    noStore(reply);
    return { ok: true };
  }, computer);
}
