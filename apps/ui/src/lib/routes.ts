/*
 * The route table and its pure helpers. The router is hash-based so that the
 * built app works from file://, inside the desktop shell and from a phone.
 *
 *   #/                 home
 *   #/find?q=&f=       find (q: the request as typed; f: filter tokens, see data/filters.ts)
 *   #/title/:id        title
 *   #/play/:id?t=&line=&from=&ep=&stream=  player (t: start position in seconds of the video; line: start
 *                      at the subtitle line at this subtitle time, seconds, converted with the stream's offset;
 *                      both open there, paused. from=start: from the beginning, playing. Neither: where the
 *                      viewer stopped, playing. ep: episode id of an episodic title; stream: the stream to play)
 *   #/play/local       player for a video file of the user's own, with subtitles they bring
 *   #/library          library
 *   #/subtitles        subtitle library
 *   #/sources          sources
 *   #/phone            phone access
 *   #/settings         settings
 */

export const ROUTE_PATTERNS = {
  home: '/',
  find: '/find',
  actresses: '/actresses',
  title: '/title/:id',
  play: '/play/:id',
  /** The same screen as `play`, for a local file. `local` is therefore not a title id. */
  playLocal: '/play/local',
  library: '/library',
  subtitles: '/subtitles',
  sources: '/sources',
  phone: '/phone',
  settings: '/settings',
  /** Internal component gallery. Not linked from the product. */
  kit: '/_kit',
} as const;

export type RouteName = keyof typeof ROUTE_PATTERNS;

export interface RouteMatch {
  /** `null` when the path matches no route. */
  readonly name: RouteName | null;
  /** Path parameters, decoded. */
  readonly params: Readonly<Record<string, string>>;
  /** Query parameters, decoded. Last value wins. */
  readonly query: Readonly<Record<string, string>>;
  /** Normalised path, e.g. `/title/JFX-204`. */
  readonly path: string;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const compiled = (Object.entries(ROUTE_PATTERNS) as Array<[RouteName, string]>)
  .map(([name, pattern]) => ({ name, segments: pattern.split('/').filter(Boolean) }))
  // A literal path wins over a pattern it also fits: `/play/local` is not the title `local`.
  .sort((a, b) => parameters(a.segments) - parameters(b.segments));

function parameters(segments: readonly string[]): number {
  return segments.filter((segment) => segment.startsWith(':')).length;
}

/** Parses `location.hash` (with or without the leading `#`). */
export function parseHash(hash: string): RouteMatch {
  const raw = hash.replace(/^#/, '');
  const mark = raw.indexOf('?');
  const rawPath = mark === -1 ? raw : raw.slice(0, mark);
  const rawQuery = mark === -1 ? '' : raw.slice(mark + 1);

  const parts = rawPath.split('/').filter(Boolean).map(safeDecode);
  const path = `/${parts.map(encodeURIComponent).join('/')}`;
  const query: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(rawQuery)) query[key] = value;

  for (const route of compiled) {
    if (route.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      const expected = route.segments[i]!;
      const actual = parts[i]!;
      if (expected.startsWith(':')) params[expected.slice(1)] = actual;
      else if (expected !== actual) {
        ok = false;
        break;
      }
    }
    if (ok) return { name: route.name, params, query, path };
  }
  return { name: null, params: {}, query, path };
}

export type QueryInput = Readonly<Record<string, string | number | null | undefined>>;

/** Builds an href such as `#/play/JFX-204?t=2568`. Empty query values are left out. */
export function buildHref(
  name: RouteName,
  params: Readonly<Record<string, string>> = {},
  query: QueryInput = {},
): string {
  const path = ROUTE_PATTERNS[name]
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (!segment.startsWith(':')) return segment;
      const value = params[segment.slice(1)];
      if (value === undefined || value === '')
        throw new Error(`Route "${name}" needs the parameter "${segment.slice(1)}".`);
      return encodeURIComponent(value);
    })
    .join('/');
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value));
  }
  const tail = search.toString();
  return `#/${path}${tail ? `?${tail}` : ''}`;
}

/** Milliseconds as seconds with one decimal, for a URL. */
const seconds = (ms: number) => Math.max(0, Math.round(ms / 100) / 10);

/** Typed shortcuts for every destination. Use these instead of writing hashes by hand. */
export const href = {
  home: () => buildHref('home'),
  /** `filters`: tokens encoded with `encodeTokens` (data/filters.ts). */
  find: (q?: string, filters?: string) => buildHref('find', {}, { q, f: filters }),
  actresses: (q?: string, sort?: string) => buildHref('actresses', {}, { q, sort }),
  title: (id: string) => buildHref('title', { id }),
  /**
   * Play a title. With no time, the player resumes where the viewer stopped
   * (when positions are remembered) and plays: 继续播放, 播放. `from:
   * 'start'`: from the beginning, playing: 从头播放. A link to a moment
   * opens there, paused, for the viewer to look: `startMs`, a time of the
   * video, ms (written to the URL as seconds); `lineMs`, a line of dialogue
   * in subtitle time (a search hit's `startMs`, a time on the band), which
   * the player turns into video time with the offset of the stream it plays.
   * `stream`: a stream id from `getStreams`.
   */
  play: (
    id: string,
    options: {
      startMs?: number | null;
      lineMs?: number | null;
      from?: 'start' | null;
      episode?: string | null;
      stream?: string | null;
    } = {},
  ) =>
    buildHref(
      'play',
      { id },
      {
        t: options.startMs == null ? undefined : seconds(options.startMs),
        line: options.lineMs == null ? undefined : seconds(options.lineMs),
        from: options.from,
        ep: options.episode,
        stream: options.stream,
      },
    ),
  /** The player for a local video file. The files themselves cannot travel in a URL: see state/localPlayback.ts. */
  playLocal: () => buildHref('playLocal'),
  library: (tab?: string) => buildHref('library', {}, { tab }),
  subtitles: () => buildHref('subtitles'),
  sources: () => buildHref('sources'),
  phone: () => buildHref('phone'),
  settings: () => buildHref('settings'),
};

function msFromSeconds(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) : null;
}

/** Reads the `t` query parameter of the player route (video time) as milliseconds. */
export function startTimeFromQuery(query: Readonly<Record<string, string>>): number | null {
  return msFromSeconds(query.t);
}

/** Reads the `line` query parameter of the player route (subtitle time) as milliseconds. */
export function lineTimeFromQuery(query: Readonly<Record<string, string>>): number | null {
  return msFromSeconds(query.line);
}

/**
 * Whether the player route asks to start from the beginning and play
 * (`from=start`, 从头播放) instead of resuming. A `t` or `line` in the same
 * address wins: they name a moment.
 */
export function fromStartFromQuery(query: Readonly<Record<string, string>>): boolean {
  return query.from === 'start';
}

/** Reads the `stream` query parameter of the player route: a stream id, or `null`. */
export function streamFromQuery(query: Readonly<Record<string, string>>): string | null {
  const raw = query.stream?.trim();
  return raw ? raw : null;
}

/** Reads the `ep` query parameter of the player route: the episode to play, or `null` for a film. */
export function episodeFromQuery(query: Readonly<Record<string, string>>): string | null {
  const raw = query.ep?.trim();
  return raw ? raw : null;
}

/** Which sidebar destination is current for a route. Title and player belong to no tab. */
export function navigationOwner(name: RouteName | null): RouteName | null {
  if (name === 'title' || name === 'play' || name === 'playLocal' || name === 'kit') return null;
  return name;
}
