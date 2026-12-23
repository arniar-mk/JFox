// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The title service (spec M8 3): every upstream work JFox sees passes through absorb(),
// which files it under a title. Titles are what the UI shows; works are what upstream has.
//
//   identity   a work with a catalogue code belongs to the title whose id is that code's
//              canonical key (@jfox/codes); one without a code is a title of its own,
//              `~<source>~<base64url(workId)>`. Ids never change: a work that later shows
//              a code moves to the coded title, and the old title keeps resolving to it
//              (superseded_by). A codes library that keys differently re-keys at start.
//   fields     merged from the title's works: metadata before video, detail before list,
//              then source order, then the most recently seen; first non-empty wins.
//   revision   bumped once per write that changes a summary, the features pool or the
//              vocabulary; `changes` says which titles changed in which revision.
//
// This module does not import 'electron'.
import { genreConcept, normalizeCode, parseCode } from './libs.js';
import type { SourceInfo } from './permissions.js';
import type { Row, Store } from './store.js';
import { inferStudioFromCode, knownStudio } from './studios.js';
import type { ContentKind, CoverArt, SubtitleSummary, TitleDetailWire, TitleFeaturesWire, TitleSummary } from './types.js';

/** The change log keeps this many rows; older revisions are answered with the full pool. */
export const CHANGE_LOG_ROWS = 20_000;
/** A detail older than this is loaded again when the title is opened. */
export const DETAIL_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_STILLS = 12;
const LIVE_ACTION: ContentKind = 'live-action';

type Value = Record<string, unknown>;
const record = (value: unknown): Value => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Value) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter((item): item is string => item !== null) : []);
const unique = (values: readonly string[]) => [...new Set(values)];
const json = (value: unknown) => JSON.stringify(value);
const parsed = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

export const b64u = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
export const fromB64u = (value: string): string | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64url').toString('utf8');
  return b64u(decoded) === value ? decoded : null;
};
const REAL_KANA_RE = /[\u3041-\u3096\u30a1-\u30fa\uff66-\uff6f\uff71-\uff9d]/;
const TRAIL_ACTRESS_RE = /\s+-\s+[^-\s]{1,24}$/;
const CHINESE_MARKER_RE = /[的了这们吗呢吧啊着著個從為與讓給被這們嗎]/;

/** Detects the real display language of a title string, avoiding false ja tags from middots or trailing actress names. */
export function detectTitleLang(name: string, declared: string): string {
  const cleaned = name
    .replace(/^(?:[A-Za-z]{2,10}-\d{2,6}(?:-[a-z-]+)*\s*[—–\-:|]?\s*)+/i, '')
    .replace(/\b(?:AV|OL|NTR|VR|SM|JK|HD|4K|3P|4P|M|S|CD\d+)\b/gi, '')
    .trim();
  const trail = TRAIL_ACTRESS_RE.exec(cleaned);
  const body = trail && trail.index >= 10 ? cleaned.slice(0, trail.index).trim() : cleaned;
  if (REAL_KANA_RE.test(body)) return 'ja';
  if (/[\u4e00-\u9fff]/.test(body)) {
    if (declared.startsWith('zh')) return declared;
    const hanCount = (body.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (declared === 'ja' && hanCount < 6 && !CHINESE_MARKER_RE.test(body)) return 'ja';
    return 'zh';
  }
  if (/[A-Za-z]{3,}/.test(body)) return 'en';
  return declared || 'ja';
}

/** The id of a title that has no code: one work of one source. */
export const uncodedId = (source: string, workId: string) => '~' + source + '~' + b64u(workId);
/** The label of a canonical key: `MOCK-101` → `MOCK`. */
const labelOf = (key: string) => key.slice(0, key.lastIndexOf('-'));

const LEAK = '无码流出';
const UNCENSORED = '无码';
/** The editions a title is labelled with: the genre each is in the table of @jfox/names, and what stands for it inside a longer label or an address. */
const EDITIONS = [
  { label: LEAK, concept: genreConcept('无码流出'), part: /无码流出|無碼流出|uncensored-leak/i },
  { label: UNCENSORED, concept: genreConcept('无码'), part: /无码|無碼|uncensored/i },
  { label: '中字', concept: genreConcept('中文字幕'), part: /中文字幕|中字|chinese-subtitle/i },
  { label: '英字', concept: genreConcept('英文字幕'), part: /英文字幕|英字|english-subtitle/i },
];
/** Value → its editions. Every summary asks for the same few labels again; work ids come and go, so it is emptied when it is full. */
const editionCache = new Map<string, readonly string[]>();
const EDITION_CACHE_SIZE = 5_000;

function editionsIn(value: string): readonly string[] {
  const kept = editionCache.get(value);
  if (kept) return kept;
  const concept = genreConcept(value);
  const found = EDITIONS.filter((edition) => edition.part.test(value) || (concept !== null && edition.concept === concept)).map((edition) => edition.label);
  if (editionCache.size >= EDITION_CACHE_SIZE) editionCache.clear();
  editionCache.set(value, found);
  return found;
}

/** The editions among genre labels in any language, edition names and work ids. A leak is uncensored too: only the closer word is kept, first. */
export function normalizeEditions(values: Iterable<string>): string[] {
  const found = [...values].flatMap((value) => editionsIn(value));
  return unique(found.includes(LEAK) ? [LEAK, ...found.filter((label) => label !== UNCENSORED)] : found);
}

/** What one upstream answer said about one work. */
interface Observation {
  readonly workId: string;
  readonly codeGiven: string | null;
  readonly name: string | null;
  readonly cast: string[] | null;
  readonly series: string | null;
  readonly studio: string | null;
  readonly director: string | null;
  readonly genres: string[] | null;
  readonly releaseDate: string | null;
  readonly durationSeconds: number | null;
  readonly hasCover: boolean;
}

interface Tag {
  readonly namespace: string | null;
  readonly label: string;
}
function tagsOf(value: unknown): Tag[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Tag[] => {
    if (typeof item === 'string') return text(item) ? [{ namespace: null, label: item.trim() }] : [];
    const tag = record(item);
    const label = text(tag.label) ?? text(tag.name);
    return label ? [{ namespace: text(tag.namespace), label }] : [];
  });
}

function releaseOf(value: unknown): string | null {
  const given = text(value);
  return given && /^\d{4}-\d{2}-\d{2}/.test(given) ? given.slice(0, 10) : null;
}

function durationOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === 'string') {
    const hms = /^(\d{1,3}):(\d{1,2}):(\d{1,2})$/.exec(value.trim());
    if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    const ms = /^(\d{1,3}):(\d{1,2})$/.exec(value.trim());
    if (ms) return Number(ms[1]) * 60 + Number(ms[2]);
    const minutes = /(\d+)\s*(?:分|min)/i.exec(value);
    if (minutes) return Number(minutes[1]) * 60;
  }
  return null;
}

/** Reads the fields of spec M8 3.3 from a work as upstream presented it. */
export function observe(item: Value, source: SourceInfo): Observation | null {
  const workId = text(item.workId);
  if (!workId) return null;
  const tags = tagsOf(item.tags);
  const labels = (...namespaces: string[]) => tags.filter((tag) => tag.namespace !== null && namespaces.includes(tag.namespace)).map((tag) => tag.label);
  const actors = texts(item.actors);
  const authors = texts(item.authors);
  const castTags = labels('cast', 'actor', 'actress');
  const genres = [...labels('genre', 'tag'), ...(source.role === 'metadata' ? tags.filter((tag) => tag.namespace === null).map((tag) => tag.label) : [])];
  return {
    workId,
    codeGiven: text(item.workCode),
    name: text(item.title),
    cast: actors.length ? unique(actors) : castTags.length ? unique(castTags) : authors.length ? unique(authors) : null,
    series: text(item.series) ?? labels('series')[0] ?? null,
    studio: text(item.studio) ?? text(item.publisher) ?? labels('studio', 'maker', 'label')[0] ?? null,
    director: text(item.director) ?? labels('director')[0] ?? null,
    genres: genres.length ? unique(genres) : null,
    releaseDate: releaseOf(item.releaseDate) ?? releaseOf(item.uploaded),
    durationSeconds: durationOf(item.duration),
    hasCover: Boolean(item.coverAuthorization && typeof item.coverAuthorization === 'object'),
  };
}

/** A work of a title as the routes use it. */
export interface WorkRef {
  readonly source: string;
  readonly workId: string;
  readonly role: 'video' | 'metadata';
  readonly level: number;
  readonly chapterId: string | null;
  readonly durationSeconds: number | null;
  readonly detailAt: string | null;
  readonly seenAt: string;
}

export interface TitleStoreOptions {
  readonly now?: () => number;
  /** Rows the change log keeps (CHANGE_LOG_ROWS); smaller in tests. */
  readonly changeLogRows?: number;
  readonly subtitleSummaryOf?: (titleId: string) => SubtitleSummary | null;
}

/** Installed sources by key, in upstream's registry order. */
export type Sources = () => ReadonlyMap<string, SourceInfo>;

export class TitleStore {
  private readonly now: () => number;
  private readonly changeLogRows: number;
  private readonly subtitleSummaryOf: ((titleId: string) => SubtitleSummary | null) | undefined;
  private labelCache: ReadonlySet<string> | undefined;
  private readonly editionsByTitle = new Map<string, string[]>();

  constructor(
    private readonly store: Store,
    private readonly sources: Sources,
    options: TitleStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.changeLogRows = options.changeLogRows ?? CHANGE_LOG_ROWS;
    this.subtitleSummaryOf = options.subtitleSummaryOf;
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  get revision(): number {
    return Number(this.store.meta('revision') ?? 0);
  }

  get changesFrom(): number {
    return Number(this.store.meta('changes_from') ?? 0);
  }

  /** Labels of the codes in the index. One collection per state, as @jfox/codes wants. */
  labels(): ReadonlySet<string> {
    this.labelCache ??= new Set(this.store.all('SELECT code FROM titles WHERE code IS NOT NULL').map((row) => labelOf(String(row.code))));
    return this.labelCache;
  }

  /** The canonical key of a code as typed, or null. */
  keyOf(value: string): string | null {
    return normalizeCode(value, { labels: this.labels() });
  }

  /** The key of a work: from the code its source states, else (known labels only) from its name. */
  private workKey(codeGiven: string | null, name: string | null): string | null {
    if (codeGiven) {
      const prefix = /^[A-Za-z]+/.exec(codeGiven)?.[0]?.toUpperCase();
      const labels = prefix ? new Set([...this.labels(), prefix]) : this.labels();
      return normalizeCode(codeGiven, { labels });
    }
    if (!name) return null;
    const found = parseCode(name, { labels: this.labels(), onlyKnownLabels: true, minConfidence: 0.8 });
    return found && found.code && !found.notes.includes('competing-code') ? found.code.key : null;
  }

  noteEditions(titleId: string, values: readonly string[]): void {
    const incoming = normalizeEditions(values);
    if (!incoming.length) return;
    const prev = this.editionsByTitle.get(titleId) ?? [];
    const merged = normalizeEditions([...prev, ...incoming]);
    if (merged.length) this.editionsByTitle.set(titleId, merged);
  }

  /** Builds a read-only TitleSummary for a transient upstream item without writing to SQLite. */
  previewSummary(raw: unknown, source: SourceInfo): TitleSummary | null {
    const item = record(raw);
    const seen = observe(item, source);
    if (!seen) return null;
    const code = this.workKey(seen.codeGiven, seen.codeGiven ? null : seen.name);
    const id = code ?? uncodedId(source.key, seen.workId);
    const existing = this.resolve(id);
    if (existing) return this.summary(existing);
    const directUrl = record(item.coverAuthorization).directUrl;
    const imageUrl = typeof directUrl === 'string' && directUrl.startsWith('/api/v1/media/direct/') ? directUrl : null;
    const editions = normalizeEditions([...texts(item.editions), seen.workId]);
    const nameLang = seen.name ? detectTitleLang(seen.name, source.language) : source.language;
    return {
      id,
      kind: LIVE_ACTION,
      code,
      name: seen.name ? { [nameLang]: seen.name } : {},
      cast: seen.cast ?? [],
      series: seen.series,
      releaseDate: seen.releaseDate,
      runtimeMinutes: seen.durationSeconds ? Math.round(seen.durationSeconds / 60) || null : null,
      cover: { palette: null, imageUrl },
      subtitles: this.subtitleSummaryOf?.(id) ?? null,
      episodeCount: null,
      coverage: null,
      ...(editions.length ? { editions } : {}),
    };
  }

  /**
   * Files the works of one upstream answer (spec M8 3.1, 3.5) and returns the ids of the
   * titles they belong to, in answer order, each once. Each item names its source; items
   * that are not video works of an installed live-action source are ignored.
   */
  absorb(items: readonly unknown[], level: 1 | 2): string[] {
    const sources = this.sources();
    return this.store.transaction(() => {
      const touched = new Touched(this.store);
      const ids: string[] = [];
      for (const raw of items) {
        const item = record(raw);
        const source = sources.get(String(item.source));
        if (!source?.liveAction || item.mediaKind !== 'video') continue;
        const seen = observe(item, source);
        if (!seen) continue;
        const titleId = this.file(source, seen, level, touched);
        this.noteEditions(titleId, [...texts(item.editions), seen.workId]);
        if (!ids.includes(titleId)) ids.push(titleId);
      }
      this.commit(touched);
      return ids;
    });
  }

  /** Upserts one work and puts it under the right title; notes the titles to re-merge. */
  private file(source: SourceInfo, seen: Observation, level: 1 | 2, touched: Touched): string {
    const now = this.iso();
    const old = this.store.get('SELECT * FROM works WHERE source = ? AND work_id = ?', source.key, seen.workId);
    // A level-1 observation never overwrites what a detail set; otherwise new values win.
    const keepOld = old !== undefined && Number(old.level) === 2 && level === 1;
    const pick = <T>(fresh: T | null, stored: T | null): T | null => (keepOld ? (stored ?? fresh) : (fresh ?? stored));
    const stored = <T>(column: string, decode: (value: unknown) => T | null): T | null => (old ? decode(old[column]) : null);
    const asText = (value: unknown) => (typeof value === 'string' ? value : null);
    const asNumber = (value: unknown) => (typeof value === 'number' ? value : value === null || value === undefined ? null : Number(value));
    const asList = (value: unknown) => (typeof value === 'string' ? parsed<string[] | null>(value, null) : null);

    // The code a source stated is never cleared by a later observation without one.
    const codeGiven = seen.codeGiven ?? stored('code_given', asText);
    const storedName = stored('name', asText);
    const storedLang = stored('name_lang', asText);
    const freshLang = seen.name ? detectTitleLang(seen.name, source.language) : null;
    const isNewLangName = seen.name !== null && freshLang !== null && freshLang !== storedLang;
    const name = isNewLangName ? seen.name : pick(seen.name, storedName);
    const nameLang = name ? detectTitleLang(name, source.language) : source.language;
    const key = this.workKey(codeGiven, codeGiven ? null : name);
    let titleId = key ?? uncodedId(source.key, seen.workId);
    const previous = old ? String(old.title_id) : null;
    // Never back from a coded title to an uncoded one.
    if (previous && key === null && !previous.startsWith('~')) titleId = previous;
    touched.add(titleId);
    if (previous) touched.add(previous);
    this.ensureTitle(titleId, key, now);

    const cast = pick(seen.cast, stored('cast_json', asList));
    const genres = pick(seen.genres, stored('genres_json', asList));
    const values = {
      title_id: titleId,
      role: source.role,
      category: source.category,
      level: Math.max(level, old ? Number(old.level) : 1),
      code_given: codeGiven,
      name,
      name_lang: nameLang,
      cast_json: cast ? json(cast) : null,
      series: pick(seen.series, stored('series', asText)),
      studio: pick(seen.studio, stored('studio', asText)),
      director: pick(seen.director, stored('director', asText)),
      genres_json: genres ? json(genres) : null,
      release_date: pick(seen.releaseDate, stored('release_date', asText)),
      duration_seconds: pick(seen.durationSeconds, stored('duration_seconds', asNumber)),
      has_cover: seen.hasCover || (old !== undefined && Number(old.has_cover) === 1) ? 1 : 0,
      seen_at: now,
      detail_at: level === 2 ? now : stored('detail_at', asText),
    };
    const columns = Object.keys(values) as Array<keyof typeof values>;
    if (old) {
      this.store.run('UPDATE works SET ' + columns.map((column) => column + ' = ?').join(', ') + ' WHERE source = ? AND work_id = ?', ...columns.map((column) => values[column]), source.key, seen.workId);
    } else {
      this.store.run(
        'INSERT INTO works (source, work_id, ' + columns.join(', ') + ') VALUES (?, ?, ' + columns.map(() => '?').join(', ') + ')',
        source.key,
        seen.workId,
        ...columns.map((column) => values[column]),
      );
    }
    if (previous && previous !== titleId) this.supersedeIfEmpty(previous, titleId);
    return titleId;
  }

  private ensureTitle(id: string, code: string | null, now: string): void {
    const row = this.store.get('SELECT superseded_by FROM titles WHERE id = ?', id);
    if (!row) {
      this.store.run('INSERT INTO titles (id, kind, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, LIVE_ACTION, code, now, now);
      if (code) this.labelCache = undefined;
    } else if (row.superseded_by !== null) {
      // A work belongs to it again: it is a title in its own right once more.
      this.store.run('UPDATE titles SET superseded_by = NULL WHERE id = ?', id);
    }
  }

  /** A title whose last work moved to `to` resolves to `to` from now on. */
  private supersedeIfEmpty(id: string, to: string): void {
    if (this.store.get('SELECT 1 AS one FROM works WHERE title_id = ?', id)) return;
    this.store.run('UPDATE titles SET superseded_by = ? WHERE id = ?', to, id);
  }

  /** Re-merges the touched titles; bumps the revision and logs the titles whose answer changed. */
  private commit(touched: Touched, preserveOtherLangs = true): void {
    const changed = touched.ids().filter((id) => this.materialise(id, preserveOtherLangs) || touched.hadWorks(id) !== this.hasWorks(id));
    if (!changed.length) return;
    const revision = this.revision + 1;
    this.store.setMeta('revision', String(revision));
    for (const id of changed) this.store.run('INSERT OR IGNORE INTO changes (revision, title_id) VALUES (?, ?)', revision, id);
    this.prune();
  }

  /** Marks a title as changed (e.g. after importing or removing subtitles) so R2 deltas refresh. */
  touchTitle(titleId: string): void {
    this.store.transaction(() => {
      if (!this.store.get('SELECT 1 AS one FROM titles WHERE id = ?', titleId)) return;
      const revision = this.revision + 1;
      this.store.setMeta('revision', String(revision));
      this.store.run('INSERT OR IGNORE INTO changes (revision, title_id) VALUES (?, ?)', revision, titleId);
      this.prune();
    });
  }

  /** Keeps the newest `changeLogRows` rows, dropping whole revisions; raises changes_from. */
  private prune(): void {
    const count = Number(this.store.get('SELECT COUNT(*) AS n FROM changes')?.n ?? 0);
    if (count <= this.changeLogRows) return;
    // The newest revision whose rows, with all newer ones, no longer fit.
    let kept = 0;
    let cut = 0;
    for (const row of this.store.all('SELECT revision, COUNT(*) AS n FROM changes GROUP BY revision ORDER BY revision DESC')) {
      kept += Number(row.n);
      if (kept > this.changeLogRows) {
        cut = Number(row.revision);
        break;
      }
    }
    this.store.run('DELETE FROM changes WHERE revision <= ?', cut);
    this.store.setMeta('changes_from', String(Math.max(this.changesFrom, cut)));
  }

  /** The works of a title in precedence order (spec M8 3.3). */
  private ordered(titleId: string): Row[] {
    const sources = this.sources();
    const order = (row: Row) => sources.get(String(row.source))?.order ?? Number.MAX_SAFE_INTEGER;
    return this.store
      .all('SELECT * FROM works WHERE title_id = ?', titleId)
      .sort(
        (a, b) =>
          Number(b.role === 'metadata') - Number(a.role === 'metadata') ||
          Number(b.level) - Number(a.level) ||
          order(a) - order(b) ||
          String(b.seen_at).localeCompare(String(a.seen_at)),
      );
  }

  /** Writes a title's merged fields. True when what the title answers changed. */
  private materialise(titleId: string, preserveOtherLangs = true): boolean {
    const title = this.store.get('SELECT * FROM titles WHERE id = ?', titleId);
    if (!title) return false;
    const works = this.ordered(titleId);
    // A title left without works keeps what it last said: the Library and history still name it.
    if (!works.length) return false;
    const first = <T>(read: (row: Row) => T | null): T | null => {
      for (const row of works) {
        const value = read(row);
        if (value !== null && !(Array.isArray(value) && value.length === 0)) return value;
      }
      return null;
    };
    const textOf = (column: string) => (row: Row) => (typeof row[column] === 'string' && row[column] !== '' ? String(row[column]) : null);
    const listOf = (column: string) => (row: Row) => parsed<string[] | null>(row[column], null);
    const names: Record<string, string> = {};
    for (const row of works) {
      const declaredLang = typeof row.name_lang === 'string' ? row.name_lang : 'ja';
      if (typeof row.name === 'string' && row.name) {
        const lang = detectTitleLang(row.name, declaredLang);
        if (!(lang in names)) names[lang] = row.name;
      }
    }
    if (preserveOtherLangs) {
      const seenValues = new Set(Object.values(names));
      for (const [storedLang, storedName] of Object.entries(parsed<Record<string, string>>(title.name_json, {}))) {
        if (typeof storedName !== 'string' || !storedName) continue;
        const lang = detectTitleLang(storedName, storedLang);
        if (!(lang in names) && !seenValues.has(storedName)) {
          names[lang] = storedName;
          seenValues.add(storedName);
        }
      }
    }
    const seconds = first((row) => (row.duration_seconds === null || row.duration_seconds === undefined ? null : Number(row.duration_seconds)));
    const cover = works.find((row) => Number(row.has_cover) === 1);
    const stills = works.find((row) => Number(row.still_count) > 0);
    const code = typeof title.code === 'string' ? title.code : null;
    const studio = first(textOf('studio'));
    const next: Record<string, string | number | null> = {
      name_json: json(names),
      cast_json: json(first(listOf('cast_json')) ?? []),
      series: first(textOf('series')),
      studio: studio === null ? inferStudioFromCode(code) : (knownStudio(studio) ?? studio),
      director: first(textOf('director')),
      genres_json: json(first(listOf('genres_json')) ?? []),
      release_date: first(textOf('release_date')),
      runtime_minutes: seconds ? Math.round(seconds / 60) || null : null,
      cover_source: cover ? String(cover.source) : null,
      cover_work_id: cover ? String(cover.work_id) : null,
      still_source: stills ? String(stills.source) : null,
      still_work_id: stills ? String(stills.work_id) : null,
      still_count: stills ? Math.min(MAX_STILLS, Number(stills.still_count)) : 0,
    };
    const columns = Object.keys(next);
    const differs = columns.some((column) => (title[column] ?? null) !== next[column]);
    if (differs) this.store.run('UPDATE titles SET ' + columns.map((column) => column + ' = ?').join(', ') + ', updated_at = ? WHERE id = ?', ...columns.map((column) => next[column] ?? null), this.iso(), titleId);
    return differs;
  }

  /** Stores what the content of a detail held: how many stills (spec M8 3.3). */
  setStills(source: string, workId: string, count: number): void {
    this.store.transaction(() => {
      const row = this.store.get('SELECT title_id, still_count FROM works WHERE source = ? AND work_id = ?', source, workId);
      if (!row || Number(row.still_count) === count) return;
      const touched = new Touched(this.store);
      touched.add(String(row.title_id));
      this.store.run('UPDATE works SET still_count = ? WHERE source = ? AND work_id = ?', count, source, workId);
      this.commit(touched);
    });
  }

  /** Stores the first chapter of a work (films play their first chapter only). */
  setChapters(source: string, workId: string, chapterId: string, count: number): void {
    this.store.run('UPDATE works SET chapter_id = ?, chapter_count = ? WHERE source = ? AND work_id = ?', chapterId, count, source, workId);
  }

  /** Every work of a source leaves the index (the source was removed); its titles are re-merged. */
  removeSource(source: string): void {
    this.store.transaction(() => {
      const touched = new Touched(this.store);
      for (const row of this.store.all('SELECT DISTINCT title_id FROM works WHERE source = ?', source)) touched.add(String(row.title_id));
      this.store.run('DELETE FROM works WHERE source = ?', source);
      this.commit(touched, false);
    });
  }

  /** Drops the works of every source that is not installed any more (found at start or after a source write). */
  reconcile(installed: ReadonlySet<string>): void {
    for (const row of this.store.all('SELECT DISTINCT source FROM works')) {
      if (!installed.has(String(row.source))) this.removeSource(String(row.source));
    }
  }

  /**
   * The codes library changed (spec M8 3.2): every work's key is computed again from the
   * code its source stated. A title whose key changes gets a new canonical title and the
   * old one resolves to it. One transaction; the revision is bumped.
   */
  rekey(codesHash: string): void {
    if (this.store.meta('codes') === codesHash) return;
    this.store.transaction(() => {
      this.labelCache = undefined;
      const touched = new Touched(this.store);
      const moves = new Map<string, string>();
      const now = this.iso();
      for (const work of this.store.all('SELECT source, work_id, title_id, code_given, name FROM works')) {
        const codeGiven = typeof work.code_given === 'string' ? work.code_given : null;
        const key = this.workKey(codeGiven, codeGiven ? null : typeof work.name === 'string' ? work.name : null);
        const current = String(work.title_id);
        if (key === null || key === current) continue;
        touched.add(key);
        touched.add(current);
        this.ensureTitle(key, key, now);
        this.store.run('UPDATE works SET title_id = ? WHERE source = ? AND work_id = ?', key, String(work.source), String(work.work_id));
        moves.set(current, key);
      }
      for (const [from, to] of moves) this.supersedeIfEmpty(from, to);
      this.commit(touched);
      this.store.setMeta('codes', codesHash);
    });
  }

  /** Fills missing `studio` fields on existing coded titles from known real JAV prefixes. */
  backfillStudios(): void {
    const candidates = this.store.all(
      'SELECT id, code FROM titles WHERE code IS NOT NULL AND studio IS NULL AND superseded_by IS NULL AND EXISTS (SELECT 1 FROM works w WHERE w.title_id = titles.id)',
    );
    const updates = candidates.filter((row) => inferStudioFromCode(String(row.code)) !== null);
    if (!updates.length) return;
    this.store.transaction(() => {
      const touched = new Touched(this.store);
      for (const row of updates) touched.add(String(row.id));
      this.commit(touched);
    });
  }

  /** Re-classifies mislabelled work/title languages (e.g. Japanese kana stored under zh-Hant). */
  backfillLanguages(): void {
    const sources = this.sources();
    const workUpdates: Array<{ source: string; workId: string; titleId: string; lang: string }> = [];
    for (const row of this.store.all("SELECT source, work_id, title_id, name, name_lang FROM works WHERE name IS NOT NULL AND name != ''")) {
      const name = String(row.name);
      const currentLang = typeof row.name_lang === 'string' ? row.name_lang : '';
      const declared = sources.get(String(row.source))?.language ?? (currentLang || 'ja');
      const detected = detectTitleLang(name, declared);
      if (detected !== currentLang) {
        workUpdates.push({ source: String(row.source), workId: String(row.work_id), titleId: String(row.title_id), lang: detected });
      }
    }
    const titleIds = new Set<string>(workUpdates.map((item) => item.titleId));
    for (const row of this.store.all("SELECT id, name_json FROM titles WHERE superseded_by IS NULL AND name_json IS NOT NULL")) {
      const names = parsed<Record<string, string>>(row.name_json, {});
      for (const [key, value] of Object.entries(names)) {
        if (typeof value === 'string' && value && detectTitleLang(value, key) !== key) {
          titleIds.add(String(row.id));
          break;
        }
      }
    }
    if (!workUpdates.length && !titleIds.size) return;
    this.store.transaction(() => {
      for (const item of workUpdates) {
        this.store.run('UPDATE works SET name_lang = ? WHERE source = ? AND work_id = ?', item.lang, item.source, item.workId);
      }
      const touched = new Touched(this.store);
      for (const id of titleIds) touched.add(id);
      this.commit(touched, true);
    });
  }

  // ---------------------------------------------------------------- reading

  /** A title row by id or code as typed, following superseded_by to the canonical title. */
  resolve(id: string): Row | undefined {
    let row = this.store.get('SELECT * FROM titles WHERE id = ?', id);
    if (!row) {
      const key = id.startsWith('~') ? null : this.keyOf(id);
      if (key) row = this.store.get('SELECT * FROM titles WHERE code = ?', key);
    }
    const visited = new Set<string>();
    while (row && typeof row.superseded_by === 'string' && !visited.has(String(row.id))) {
      visited.add(String(row.id));
      row = this.store.get('SELECT * FROM titles WHERE id = ?', row.superseded_by) ?? row;
    }
    return row;
  }

  summary(row: Row): TitleSummary {
    const id = String(row.id);
    const editions = normalizeEditions([...(this.editionsByTitle.get(id) ?? []), ...parsed<string[]>(row.genres_json, [])]);
    return {
      id,
      kind: row.kind === 'animation' ? 'animation' : LIVE_ACTION,
      code: typeof row.code === 'string' ? row.code : null,
      name: parsed<Record<string, string>>(row.name_json, {}),
      cast: parsed<string[]>(row.cast_json, []),
      series: typeof row.series === 'string' ? row.series : null,
      releaseDate: typeof row.release_date === 'string' ? row.release_date : null,
      runtimeMinutes: row.runtime_minutes === null || row.runtime_minutes === undefined ? null : Number(row.runtime_minutes),
      cover: { palette: null, imageUrl: row.cover_source ? '/api/v1/jfox/covers/' + encodeURIComponent(id) : null },
      subtitles: this.subtitleSummaryOf?.(id) ?? null,
      episodeCount: null,
      coverage: null,
      ...(editions.length ? { editions } : {}),
    };
  }

  detail(row: Row): TitleDetailWire {
    const id = String(row.id);
    const stills: CoverArt[] = Array.from({ length: Math.min(MAX_STILLS, Number(row.still_count ?? 0)) }, (_, index) => ({
      palette: null,
      imageUrl: '/api/v1/jfox/stills/' + encodeURIComponent(id) + '/' + index,
    }));
    return {
      ...this.summary(row),
      studio: typeof row.studio === 'string' ? row.studio : null,
      director: typeof row.director === 'string' ? row.director : null,
      genres: parsed<string[]>(row.genres_json, []),
      stills,
      episodes: [],
    };
  }

  features(row: Row): TitleFeaturesWire {
    return {
      id: String(row.id),
      cast: parsed<string[]>(row.cast_json, []),
      series: typeof row.series === 'string' ? row.series : null,
      studio: typeof row.studio === 'string' ? row.studio : null,
      director: typeof row.director === 'string' ? row.director : null,
      genres: parsed<string[]>(row.genres_json, []),
      releaseDate: typeof row.release_date === 'string' ? row.release_date : null,
      hasSubtitles: (this.subtitleSummaryOf?.(String(row.id)) ?? null) !== null,
    };
  }

  /** Titles of a kind that are not superseded and have at least one work (spec M8 3.4). */
  pool(kind: ContentKind): Row[] {
    return this.store.all('SELECT * FROM titles t WHERE kind = ? AND superseded_by IS NULL AND EXISTS (SELECT 1 FROM works w WHERE w.title_id = t.id) ORDER BY id', kind);
  }

  /** How many titles of a kind these sources have from each studio, as the titles name it. */
  studioCounts(kind: ContentKind, sources: readonly string[]): Array<{ readonly studio: string; readonly titles: number }> {
    if (!sources.length) return [];
    return this.store
      .all(
        `SELECT t.studio AS studio, COUNT(DISTINCT t.id) AS titles FROM titles t JOIN works w ON w.title_id = t.id
          WHERE t.kind = ? AND t.superseded_by IS NULL AND t.studio IS NOT NULL AND w.source IN (${sources.map(() => '?').join(', ')})
          GROUP BY t.studio`,
        kind,
        ...sources,
      )
      .map((row) => ({ studio: String(row.studio), titles: Number(row.titles) }));
  }

  /** Distinct source count and latest seen_at timestamp per title id across works. */
  workStats(): Map<string, { readonly sourceCount: number; readonly seenAt: string | null }> {
    const map = new Map<string, { readonly sourceCount: number; readonly seenAt: string | null }>();
    for (const row of this.store.all(
      'SELECT title_id, COUNT(DISTINCT source) AS source_count, MAX(seen_at) AS seen_at FROM works GROUP BY title_id',
    )) {
      map.set(String(row.title_id), {
        sourceCount: Number(row.source_count ?? 1),
        seenAt: typeof row.seen_at === 'string' ? row.seen_at : null,
      });
    }
    return map;
  }

  /** Works that have fetched detail metadata in upstream's catalog. */
  detailedWorks(): Array<{ readonly source: string; readonly workId: string; readonly titleId: string }> {
    return this.store
      .all('SELECT source, work_id, title_id FROM works WHERE level = 2')
      .map((row) => ({ source: String(row.source), workId: String(row.work_id), titleId: String(row.title_id) }));
  }

  inPoolNow(row: Row, kind: ContentKind): boolean {
    return row.kind === kind && row.superseded_by === null && this.store.get('SELECT 1 AS one FROM works WHERE title_id = ?', String(row.id)) !== undefined;
  }

  /** Ids changed after `since` (R2 deltas). */
  changedSince(since: number): string[] {
    return this.store.all('SELECT DISTINCT title_id FROM changes WHERE revision > ? ORDER BY title_id', since).map((row) => String(row.title_id));
  }

  byId(id: string): Row | undefined {
    return this.store.get('SELECT * FROM titles WHERE id = ?', id);
  }

  works(titleId: string): WorkRef[] {
    return this.ordered(titleId).map((row) => ({
      source: String(row.source),
      workId: String(row.work_id),
      role: row.role === 'metadata' ? 'metadata' : 'video',
      level: Number(row.level),
      chapterId: typeof row.chapter_id === 'string' ? row.chapter_id : null,
      durationSeconds: row.duration_seconds === null || row.duration_seconds === undefined ? null : Number(row.duration_seconds),
      detailAt: typeof row.detail_at === 'string' ? row.detail_at : null,
      seenAt: String(row.seen_at),
    }));
  }

  /** Works of a title that have a cover, in precedence order. */
  coverWorks(titleId: string): Array<{ readonly source: string; readonly workId: string }> {
    return this.ordered(titleId)
      .filter((row) => Number(row.has_cover) === 1)
      .map((row) => ({ source: String(row.source), workId: String(row.work_id) }));
  }

  work(source: string, workId: string): WorkRef | undefined {
    const row = this.store.get('SELECT * FROM works WHERE source = ? AND work_id = ?', source, workId);
    if (!row) return undefined;
    return {
      source,
      workId,
      role: row.role === 'metadata' ? 'metadata' : 'video',
      level: Number(row.level),
      chapterId: typeof row.chapter_id === 'string' ? row.chapter_id : null,
      durationSeconds: row.duration_seconds === null || row.duration_seconds === undefined ? null : Number(row.duration_seconds),
      detailAt: typeof row.detail_at === 'string' ? row.detail_at : null,
      seenAt: String(row.seen_at),
    };
  }

  /** The newest code among the works of one source (the metadata probe of R14). */
  newestCodeOf(source: string): string | null {
    const row = this.store.get('SELECT t.code AS code FROM works w JOIN titles t ON t.id = w.title_id WHERE w.source = ? AND t.code IS NOT NULL ORDER BY w.seen_at DESC LIMIT 1', source);
    return typeof row?.code === 'string' ? row.code : null;
  }

  /** Whether a title has a work of an installed source (an orphan has none). */
  hasWorks(titleId: string): boolean {
    return this.store.get('SELECT 1 AS one FROM works WHERE title_id = ?', titleId) !== undefined;
  }

  /** Clears detail freshness for a source (e.g. after updating its parser plugin). */
  resetDetails(source: string): void {
    this.store.run('UPDATE works SET detail_at = NULL WHERE source = ?', source);
  }

  /** Whether a detail of this work is due: never loaded, or older than a day. */
  detailDue(work: WorkRef): boolean {
    return work.detailAt === null || this.now() - Date.parse(work.detailAt) > DETAIL_TTL_MS;
  }
}

/** The titles one write touched, and whether each had a work before the write. */
class Touched {
  private readonly before = new Map<string, boolean>();
  constructor(private readonly store: Store) {}
  add(titleId: string): void {
    if (!this.before.has(titleId)) this.before.set(titleId, this.store.get('SELECT 1 AS one FROM works WHERE title_id = ?', titleId) !== undefined);
  }
  ids(): string[] {
    return [...this.before.keys()];
  }
  hadWorks(titleId: string): boolean {
    return this.before.get(titleId) ?? false;
  }
}
