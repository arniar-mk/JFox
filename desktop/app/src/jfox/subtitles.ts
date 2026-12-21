// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Local subtitle library storage and routes (M9):
//
//   R28  GET  /api/v1/jfox/subtitles/library   library status and imported entries
//   R29  POST /api/v1/jfox/subtitles/sync      rescan local subtitle folder
//   R30  POST /api/v1/jfox/subtitles/import    import .srt / .vtt track (merges bilingual tracks)
//   R31  POST /api/v1/jfox/subtitles/remove    remove imported subtitle unit
//   R32  GET  /api/v1/jfox/subtitles/package   merged SubtitlePackage for a playable unit
//   R33  POST /api/v1/jfox/subtitles/search    cue text search across stored units
//
// Persists one atomic JSON file per playable unit under <dirname(jfoxDatabase)>/subtitles/
// keyed by base64url(unitKey) so no user/title string ever enters a filesystem path directly.
// This module does not import 'electron'.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ShellHooks } from '../shell-hooks.js';
import { body, query, textParam } from './calls.js';
import { badRequest, notFound } from './errors.js';
import {
  createLocalPackage,
  deriveBand,
  pairCues,
  parseSubtitles,
  searchCues,
  toCues,
  type Cue,
  type LanguageCode,
  type SubtitlePackage,
  type SubtitleTrack,
} from './libs.js';
import type { Jfox } from './service.js';
import { b64u } from './titles.js';
import type {
  ContentKind,
  ImportedSubtitles,
  SubtitleHit,
  SubtitleImportResponse,
  SubtitleLibraryResponse,
  SubtitlePackageResponse,
  SubtitleQuery,
  SubtitleRemoveResponse,
  SubtitleSearchResponse,
  SubtitleSummary,
  TitleSummary,
} from './types.js';

const MAX_FILENAME = 512;
const MAX_CONTENT = 750_000;
const MAX_LANGUAGE = 32;
const MAX_SEARCH_TEXT = 256;
const MAX_SEARCH_LIMIT = 500;
const LANGUAGE_RE = /^[A-Za-z0-9-]+$/;
const PREFERRED_LANG_ORDER: readonly string[] = ['zh', 'ja', 'en'];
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

export interface ImportTrackInput {
  readonly titleId: string;
  readonly episodeId: string | null;
  readonly kind: ContentKind;
  readonly runtimeMinutes: number | null;
  readonly filename: string;
  readonly content: string;
  readonly language: string;
}

const unitKeyOf = (titleId: string, episodeId: string | null) => (episodeId ? `${titleId}#${episodeId}` : titleId);

function orderLanguages(languages: readonly string[]): string[] {
  const rank = (lang: string) => {
    const idx = PREFERRED_LANG_ORDER.indexOf(lang);
    return idx >= 0 ? idx : PREFERRED_LANG_ORDER.length;
  };
  return [...languages].sort((a, b) => rank(a) - rank(b));
}

function attachExtraTrack(cues: readonly Cue[], extra: SubtitleTrack): Cue[] {
  const used = new Array<boolean>(extra.cues.length).fill(false);
  const out: Cue[] = cues.map((cue) => {
    const lines: string[] = [];
    extra.cues.forEach((other, index) => {
      const overlap = Math.min(cue.end, other.end) - Math.max(cue.start, other.start);
      const shorter = Math.min(cue.end - cue.start, other.end - other.start);
      if (overlap > 0 && shorter > 0 && overlap >= 0.5 * shorter) {
        lines.push(other.text);
        used[index] = true;
      }
    });
    if (!lines.length) return cue;
    return {
      ...cue,
      text: { ...cue.text, [extra.language]: lines.join('\n') },
    };
  });
  extra.cues.forEach((other, index) => {
    if (used[index]) return;
    const start = Math.max(0, Math.round(other.start));
    const end = Math.round(other.end);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && other.text !== '') {
      out.push({ start, end, text: { [extra.language]: other.text } });
    }
  });
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

function buildMergedPackage(
  titleId: string,
  episodeId: string | null,
  kind: ContentKind,
  runtimeMinutes: number | null,
  tracksMap: Readonly<Record<string, StoredTrack>>,
): SubtitlePackage {
  const unitKey = unitKeyOf(titleId, episodeId);
  const orderedLangs = orderLanguages(Object.keys(tracksMap));
  const tracks: SubtitleTrack[] = orderedLangs.map((lang) => ({
    language: lang as LanguageCode,
    cues: tracksMap[lang]!.cues,
  }));
  let maxEnd = 0;
  for (const track of tracks) {
    for (const cue of track.cues) {
      if (cue.end > maxEnd) maxEnd = cue.end;
    }
  }
  const durationMs = Math.max((runtimeMinutes ?? 0) * 60_000, Math.round(maxEnd), 1);

  if (tracks.length === 1) {
    const first = tracks[0]!;
    const cues = toCues(
      first.cues.map((cue, index) => ({
        start: cue.start,
        end: cue.end,
        text: cue.text,
        line: index + 1,
      })),
      first.language,
    );
    return {
      schema: 1,
      id: 'local:' + unitKey,
      unit: { titleId, episodeId },
      revision: 0,
      kind,
      durationMs,
      languages: [first.language],
      cues,
      band: deriveBand(cues, { durationMs }),
    };
  }

  if (tracks.length === 2) {
    return createLocalPackage({
      id: 'local:' + unitKey,
      unit: { titleId, episodeId },
      kind,
      durationMs,
      primary: tracks[0]!,
      secondary: tracks[1]!,
    }).pack;
  }

  let cues = pairCues(tracks[0]!, tracks[1]!).cues;
  for (const extra of tracks.slice(2)) {
    cues = attachExtraTrack(cues, extra);
  }
  return {
    schema: 1,
    id: 'local:' + unitKey,
    unit: { titleId, episodeId },
    revision: 0,
    kind,
    durationMs,
    languages: orderedLangs as LanguageCode[],
    cues,
    band: deriveBand(cues, { durationMs }),
  };
}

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
    return { added, updated };
  }

  summaryOf(titleId: string, episodeId: string | null = null): SubtitleSummary | null {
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
    return this.units.get(unitKeyOf(titleId, episodeId))?.unit.package ?? null;
  }

  importTrack(input: ImportTrackInput): SubtitleImportResponse {
    const parsed = parseSubtitles(input.content, input.filename);
    if (!parsed || parsed.cues.length === 0) {
      throw badRequest('subtitle file has no usable cues');
    }
    const key = unitKeyOf(input.titleId, input.episodeId);
    const existing = this.units.get(key)?.unit;
    const importedAt = new Date(this.now()).toISOString();
    const cleanCues = parsed.cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }));
    const tracks: Record<string, StoredTrack> = {
      ...(existing ? existing.tracks : {}),
      [input.language]: {
        language: input.language,
        filename: input.filename,
        importedAt,
        cues: cleanCues,
      },
    };
    const merged = buildMergedPackage(input.titleId, input.episodeId, input.kind, input.runtimeMinutes, tracks);
    const stored: StoredSubtitleUnit = {
      version: 1,
      titleId: input.titleId,
      episodeId: input.episodeId,
      tracks,
      latestLanguage: input.language,
      latestFilename: input.filename,
      importedAt,
      package: merged,
    };
    mkdirSync(this.dir, { recursive: true });
    const target = this.fileFor(key);
    const payload = JSON.stringify(stored);
    const temp = target + `.tmp-${process.pid}-${++this.tempCounter}`;
    writeFileSync(temp, payload, 'utf8');
    renameSync(temp, target);
    const stat = statSync(target);
    this.units.set(key, { unit: stored, sizeBytes: stat.size, mtimeMs: stat.mtimeMs });
    this.indexRevision = (this.indexRevision ?? 0) + 1;
    return {
      cueCount: parsed.cues.length,
      diagnostics: parsed.diagnostics,
    };
  }

  remove(titleId: string, episodeId: string | null = null): boolean {
    const key = unitKeyOf(titleId, episodeId);
    const existed = this.units.delete(key);
    rmSync(this.fileFor(key), { force: true });
    if (existed) this.indexRevision = (this.indexRevision ?? 0) + 1;
    return existed;
  }

  sync(): { added: number; updated: number } {
    const result = this.hydrate();
    this.lastSyncedAt = new Date(this.now()).toISOString();
    this.indexRevision = this.indexRevision ?? 1;
    this.lastSync = result;
    return result;
  }

  status(resolveTitle: (titleId: string) => TitleSummary | null): SubtitleLibraryResponse {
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
    const limit = Math.min(Math.max(input.limit ?? 50, 1), MAX_SEARCH_LIMIT);
    const allowedIds = input.titleIds ? new Set(input.titleIds) : null;
    const hits: SubtitleHit[] = [];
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
      for (const match of searchCues(pack.cues, input.text, { languages: input.languages })) {
        total++;
        if (hits.length < limit) {
          hits.push({
            title,
            episodeId,
            episodeNumber: pack.unit.episodeNumber ?? null,
            cueIndex: match.index,
            startMs: match.cue.start,
            endMs: match.cue.end,
            text: match.cue.text,
            ranges: match.ranges,
          });
        }
      }
    }
    return { hits, total };
  }
}

function readTarget(raw: unknown): { titleId: string; episodeId: string | null } {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!row) throw badRequest('target must be an object');
  const titleId = textParam(row.titleId, 'target.titleId', 512);
  let episodeId: string | null = null;
  if (row.episodeId !== undefined && row.episodeId !== null) {
    episodeId = textParam(row.episodeId, 'target.episodeId', 512);
  }
  return { titleId, episodeId };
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
    if (typeof row.limit !== 'number' || !Number.isInteger(row.limit) || row.limit < 1 || row.limit > MAX_SEARCH_LIMIT) {
      throw badRequest('limit must be 1..' + MAX_SEARCH_LIMIT);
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

  // R30
  hooks.route(app, 'POST', base + '/import', async (request, reply): Promise<SubtitleImportResponse> => {
    const given = body(request);
    const target = readTarget(given.target);
    const filename = textParam(given.filename, 'filename', MAX_FILENAME);
    if (typeof given.content !== 'string' || given.content.length < 1 || given.content.length > MAX_CONTENT) {
      throw badRequest('content must be a string of 1 to ' + MAX_CONTENT + ' characters');
    }
    const language = textParam(given.language, 'language', MAX_LANGUAGE);
    if (!LANGUAGE_RE.test(language)) throw badRequest('invalid language code');
    const row = jfox.titles.resolve(target.titleId);
    if (!row) throw notFound('unknown title');
    const canonicalId = String(row.id);
    const kind: ContentKind = row.kind === 'animation' ? 'animation' : 'live-action';
    const runtimeMinutes = row.runtime_minutes === null || row.runtime_minutes === undefined ? null : Number(row.runtime_minutes);
    const result = jfox.subtitles.importTrack({
      titleId: canonicalId,
      episodeId: target.episodeId,
      kind,
      runtimeMinutes,
      filename,
      content: given.content,
      language,
    });
    jfox.titles.touchTitle(canonicalId);
    jfox.events.emit('subtitle-library');
    noStore(reply);
    return result;
  }, computer);

  // R31
  hooks.route(app, 'POST', base + '/remove', async (request, reply): Promise<SubtitleRemoveResponse> => {
    const given = body(request);
    const target = readTarget(given.target);
    const resolved = jfox.titles.resolve(target.titleId);
    const canonicalId = resolved ? String(resolved.id) : target.titleId;
    let removed = jfox.subtitles.remove(canonicalId, target.episodeId);
    if (target.titleId !== canonicalId) {
      removed = jfox.subtitles.remove(target.titleId, target.episodeId) || removed;
    }
    if (removed) {
      jfox.titles.touchTitle(canonicalId);
      jfox.events.emit('subtitle-library');
    }
    noStore(reply);
    return { ok: true };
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
}
