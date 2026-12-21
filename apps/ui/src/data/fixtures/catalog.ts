import { deriveBand, hasFlag, type Cue, type SubtitlePackage } from '@jfox/subtitle-core';
import { playableKey, type Episode, type SubtitleSummary, type TitleDetail, type TitleSummary } from '../types';
import { RAW_ANIMATION, type RawAnimation } from './animation';
import { generateCues, silenceForShare } from './cues';
import { RAW_TITLES, REVISIONS, type RawTitle } from './titles';

/** The demo film: its cues are generated to the brief (about 16% of the runtime is dialogue). */
export const DEMO_TITLE_ID = 'JFX-204';
const DEMO_SEED = 77;
const DEMO_SILENCE = [30, 160] as const;
/** Where the demo viewer stopped: inside a line of dialogue, at 00:42:48 of 01:58:00. */
export const DEMO_RESUME_MS = 2_568_400;

/** Pauses inside one conversation do not split the band. */
const BAND_MERGE_GAP_MS = 4000;

/** A title with everything a detail page needs except `similar`, which the mock works out. */
export type TitleRecord = Omit<TitleDetail, 'similar'>;

/** The band is where people speak: songs and on-screen text are not part of it. */
function speechBand(cues: readonly Cue[], durationMs: number) {
  const speech = cues.filter((cue) => !hasFlag(cue, 'song') && !hasFlag(cue, 'sign'));
  return deriveBand(speech, { mergeGapMs: BAND_MERGE_GAP_MS, durationMs });
}

/** What lists say about a package. Revision 0 is a file the user imported on this device. */
export function summarize(pack: SubtitlePackage, updatedAt: string | null = null): SubtitleSummary {
  return {
    languages: pack.languages,
    revision: pack.revision,
    origin: pack.revision === 0 ? 'local' : 'library',
    updatedAt,
    durationMs: pack.durationMs,
    band: pack.band,
  };
}

/** What lists and cards get: the record without the detail-only fields. */
export function toSummary(record: TitleRecord): TitleSummary {
  const {
    studio: _studio,
    director: _director,
    genres: _genres,
    stills: _stills,
    episodes: _episodes,
    ...summary
  } = record;
  return summary;
}

function buildLiveAction(raw: RawTitle, index: number, packages: Map<string, SubtitlePackage>): TitleRecord {
  const durationMs = raw.minutes * 60_000;
  let pack: SubtitlePackage | null = null;
  if (raw.subs.length > 0) {
    const isDemo = raw.id === DEMO_TITLE_ID;
    const cues = generateCues({
      seed: isDemo ? DEMO_SEED : 100 + index * 7,
      durationMs,
      languages: raw.subs,
      silence: isDemo ? DEMO_SILENCE : silenceForShare(raw.density * 0.5),
      conversations: isDemo ? 'short' : 'varied',
      unit: { titleId: raw.id },
    });
    pack = {
      schema: 1,
      id: `pkg:${raw.id}`,
      unit: { titleId: raw.id, episodeId: null },
      revision: REVISIONS[raw.id] ?? 1,
      kind: 'live-action',
      durationMs,
      languages: raw.subs,
      cues,
      band: speechBand(cues, durationMs),
    };
    packages.set(playableKey({ titleId: raw.id }), pack);
  }
  return {
    id: raw.id,
    kind: 'live-action',
    code: raw.id,
    name: { zh: raw.zh, ja: raw.ja },
    cast: raw.cast,
    series: raw.series,
    releaseDate: raw.date,
    runtimeMinutes: raw.minutes,
    cover: { palette: raw.p, imageUrl: null },
    subtitles: pack && summarize(pack),
    episodeCount: null,
    coverage: null,
    studio: raw.studio,
    director: raw.director,
    genres: raw.genres,
    stills: Array.from({ length: 6 }, (_, i) => ({
      palette: [raw.p[(i + 1) % 3]!, raw.p[(i + 2) % 3]!, raw.p[i % 3]!, raw.p[3]] as const,
      imageUrl: null,
    })),
    episodes: [],
  };
}

function buildAnimation(raw: RawAnimation, index: number, packages: Map<string, SubtitlePackage>): TitleRecord {
  const base = {
    id: raw.id,
    kind: 'animation' as const,
    code: null,
    name: { zh: raw.zh, ja: raw.ja },
    cast: raw.cast,
    series: raw.series,
    releaseDate: raw.date,
    cover: { palette: raw.p, imageUrl: null },
    studio: raw.studio,
    director: raw.director,
    genres: raw.genres,
    stills: [],
  };

  if (raw.film) {
    const durationMs = raw.film.minutes * 60_000;
    const cues = generateCues({
      seed: 900 + index * 11,
      durationMs,
      languages: raw.film.subs,
      silence: silenceForShare(raw.film.density * 0.5),
      conversations: 'varied',
      unit: { titleId: raw.id },
    });
    const pack: SubtitlePackage = {
      schema: 1,
      id: `pkg:${raw.id}`,
      unit: { titleId: raw.id, episodeId: null },
      revision: 1,
      kind: 'animation',
      durationMs,
      languages: raw.film.subs,
      cues,
      band: speechBand(cues, durationMs),
    };
    packages.set(playableKey({ titleId: raw.id }), pack);
    return {
      ...base,
      runtimeMinutes: raw.film.minutes,
      subtitles: summarize(pack),
      episodeCount: null,
      coverage: null,
      episodes: [],
    };
  }

  const spec = raw.episodes ?? { count: 0, minutes: 24, season: null, subtitled: 0, subs: [] };
  const durationMs = spec.minutes * 60_000;
  const episodes: Episode[] = [];
  for (let i = 0; i < spec.count; i++) {
    const number = i + 1;
    const id = `ep-${String(number).padStart(2, '0')}`;
    let subtitles: SubtitleSummary | null = null;
    if (i < spec.subtitled) {
      const cues = generateCues({
        seed: 2000 + index * 101 + i * 13,
        durationMs,
        languages: spec.subs,
        silence: [8, 44],
        conversations: 'short',
        leadIn: [4, 12],
        episode: true,
        unit: { titleId: raw.id, episodeId: id },
      });
      const pack: SubtitlePackage = {
        schema: 1,
        id: `pkg:${raw.id}:${id}`,
        unit: { titleId: raw.id, episodeId: id, episodeNumber: number },
        revision: 1,
        kind: 'animation',
        durationMs,
        languages: spec.subs,
        cues,
        band: speechBand(cues, durationMs),
      };
      packages.set(playableKey({ titleId: raw.id, episodeId: id }), pack);
      subtitles = summarize(pack);
    }
    const name = spec.names?.[i];
    episodes.push({
      id,
      season: spec.season,
      number,
      label: null,
      name: name ? { zh: name[0], ja: name[1] } : null,
      releaseDate: raw.date ? addDays(raw.date, i * 7) : null,
      runtimeMinutes: spec.minutes,
      subtitles,
    });
  }
  (spec.specials ?? []).forEach((label, i) => {
    episodes.push({
      id: `sp-${String(i + 1).padStart(2, '0')}`,
      season: spec.season,
      number: null,
      label,
      name: null,
      releaseDate: null,
      runtimeMinutes: spec.minutes,
      subtitles: null,
    });
  });
  const available = episodes.map((episode) => episode.subtitles !== null);
  return {
    ...base,
    runtimeMinutes: null,
    subtitles: null,
    episodeCount: episodes.length,
    coverage: { total: episodes.length, withSubtitles: available.filter(Boolean).length, available },
    episodes,
  };
}

/** `YYYY-MM-DD` plus a number of days, in UTC. */
function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export interface FixtureCatalog {
  /** Every title of both kinds, keyed by id. */
  readonly records: ReadonlyMap<string, TitleRecord>;
  /** Subtitle packages keyed by `playableKey`. */
  readonly packages: ReadonlyMap<string, SubtitlePackage>;
}

let cached: FixtureCatalog | null = null;

/** Builds the fixture catalogue once. Bands are derived from the generated cues. */
export function getFixtureCatalog(): FixtureCatalog {
  if (cached) return cached;
  const records = new Map<string, TitleRecord>();
  const packages = new Map<string, SubtitlePackage>();
  RAW_TITLES.forEach((raw, index) => records.set(raw.id, buildLiveAction(raw, index, packages)));
  RAW_ANIMATION.forEach((raw, index) => records.set(raw.id, buildAnimation(raw, index, packages)));
  cached = { records, packages };
  return cached;
}

/** A title's summary straight from the fixtures, for the component gallery and for tests. */
export function fixtureSummary(id: string): TitleSummary {
  const record = getFixtureCatalog().records.get(id);
  if (!record) throw new Error(`No fixture title "${id}".`);
  return toSummary(record);
}
