import type {
  LanguageCode,
  PairedDevice,
  PluginRejection,
  RepositoryProblem,
  Source,
  SourcePermission,
  SourceCapability,
  SourceRole,
  Stream,
  SubtitleChange,
} from '../types';

const minutesAgo = (now: number, minutes: number) => new Date(now - minutes * 60_000).toISOString();

/**
 * The demo's five built-in sources. 资料库 B only completes codes: its last
 * check had nothing it knows to ask its site for, so it is not known to
 * work (`unknown`, yet checked). `error`: the last check of one of them
 * failed. `down`: none that is on could be reached. `unsupported`: one of
 * them loads its site in a way this build has not. `off`: every one of them
 * switched off.
 */
export function buildSources(
  now: number,
  scenario: 'demo' | 'error' | 'down' | 'unsupported' | 'off' = 'demo',
): Source[] {
  const sources: Source[] = [
    {
      id: 'video-a',
      version: '1.4.2',
      problem: null,
      name: '来源 A',
      role: 'video',
      enabled: true,
      health: 'ok',
      checkedAt: minutesAgo(now, 12),
      provides: ['streams'],
      address: null,
    },
    {
      id: 'video-b',
      version: '0.8.1',
      problem: null,
      name: '来源 B',
      role: 'video',
      enabled: true,
      health: 'needs-verification',
      checkedAt: minutesAgo(now, 47),
      provides: ['streams'],
      address: null,
    },
    {
      id: 'video-c',
      version: '1.0.3',
      problem: null,
      name: '来源 C',
      role: 'video',
      enabled: false,
      health: 'unknown',
      checkedAt: null,
      provides: ['streams'],
      address: null,
    },
    {
      id: 'meta-a',
      version: '2.3.0',
      problem: null,
      name: '资料库 A',
      role: 'metadata',
      enabled: true,
      health: 'ok',
      checkedAt: minutesAgo(now, 12),
      provides: ['cast', 'series', 'stills', 'charts'],
      address: null,
    },
    {
      id: 'meta-b',
      version: '1.1.4',
      problem: null,
      name: '资料库 B',
      role: 'metadata',
      enabled: true,
      health: 'unknown',
      checkedAt: minutesAgo(now, 12),
      provides: ['codes'],
      address: null,
    },
  ];
  const failed = (which: (source: Source) => boolean, problem: Source['problem']) =>
    sources.map((source) =>
      which(source) ? { ...source, health: 'error' as const, problem, checkedAt: minutesAgo(now, 6) } : source,
    );
  if (scenario === 'error') return failed(({ id }) => id === 'meta-b', 'unreachable');
  if (scenario === 'down') return failed(({ enabled }) => enabled, 'unreachable');
  if (scenario === 'unsupported') return failed(({ id }) => id === 'video-b', 'unsupported');
  if (scenario === 'off') return sources.map((source) => ({ ...source, enabled: false }));
  return sources;
}

/**
 * Titles the catalogue knows (a metadata source describes them, the weekly
 * chart ranks one) that no video source holds: their page has nothing to
 * play although sources are on.
 */
export const UNSTREAMED_TITLE_IDS: ReadonlySet<string> = new Set(['JFX-143']);

/** Ids of the demo's built-in sources: their streams are the fixed ones of `buildStreams`. */
export const DEMO_SOURCE_IDS: ReadonlySet<string> = new Set(buildSources(0).map((source) => source.id));

/**
 * Streams offered for every playable unit in the demo. Stream B has 2.4 s of
 * extra lead-in. There is no media behind them (`playback: null`): the player
 * runs a simulated clock.
 */
export function buildStreams(hasSubtitles: boolean, durationMs: number | null): Stream[] {
  const unknown = { state: 'unknown', offsetMs: 0, confidence: null } as const;
  const reference = hasSubtitles ? ({ state: 'reference', offsetMs: 0, confidence: 1 } as const) : unknown;
  const longer = durationMs === null ? null : durationMs + 2400;
  return [
    {
      id: 'video-a:1080',
      sourceId: 'video-a',
      sourceName: '来源 A',
      quality: '1080p',
      alignment: reference,
      durationMs,
      playback: null,
    },
    {
      id: 'video-a:720',
      sourceId: 'video-a',
      sourceName: '来源 A',
      quality: '720p',
      alignment: reference,
      durationMs,
      playback: null,
    },
    {
      id: 'video-b:1080',
      sourceId: 'video-b',
      sourceName: '来源 B',
      quality: '1080p',
      alignment: hasSubtitles ? { state: 'estimated', offsetMs: 2400, confidence: 0.93 } : unknown,
      durationMs: longer,
      playback: null,
    },
  ];
}

/**
 * The one stream a video source installed from a repository offers for every
 * playable unit in the demo (`playback: null`, as for the built-in ones).
 */
export function buildInstalledStream(
  source: Pick<Source, 'id' | 'name'>,
  hasSubtitles: boolean,
  durationMs: number | null,
): Stream {
  return {
    id: `${source.id}:1080`,
    sourceId: source.id,
    sourceName: source.name,
    quality: '1080p',
    alignment: hasSubtitles
      ? { state: 'reference', offsetMs: 0, confidence: 1 }
      : { state: 'unknown', offsetMs: 0, confidence: null },
    durationMs,
    playback: null,
  };
}

/**
 * The subtitle library's timeline in the demo, in minutes before the app
 * started. The figures (titles, size, index version) are not here: they are
 * what a real sync against the mock's signed index reports (`mock/library.ts`).
 */
export const SUBTITLE_LIBRARY = {
  /** The device last synced index 317 this long ago. */
  lastSyncedMinutesAgo: 38,
  /** Index 318, with the newest update below, was issued this long ago: after that sync. */
  latestIssuedMinutesAgo: 12,
  /** A sync that failed (`?sync=failed`): this long ago. */
  failedMinutesAgo: 5,
} as const;

/** One update of the library: a package that changed, and how. */
export interface RecentUpdate {
  readonly id: string;
  readonly episodeId?: string;
  readonly change: SubtitleChange;
  readonly language: LanguageCode | null;
  readonly revision: number;
  /** 0: today, `SUBTITLE_LIBRARY.latestIssuedMinutesAgo` before the start. */
  readonly daysAgo: number;
}

/** Recent updates of the library, newest first. The first is the one index 318 brings. */
export const RECENT_UPDATES: readonly RecentUpdate[] = [
  { id: 'JFX-209', change: 'languageAdded', language: 'en', revision: 2, daysAgo: 0 },
  { id: 'ani-yoru-no-eki', episodeId: 'ep-03', change: 'added', language: null, revision: 1, daysAgo: 2 },
  { id: 'JFX-204', change: 'retranslated', language: 'zh', revision: 3, daysAgo: 4 },
  { id: 'JFX-231', change: 'added', language: null, revision: 1, daysAgo: 5 },
  { id: 'JFX-175', change: 'retimed', language: null, revision: 2, daysAgo: 7 },
];

/** When an update was issued, epoch ms, for an app started at `started`. */
export function updateTime(update: RecentUpdate, started: number): number {
  return update.daysAgo === 0
    ? started - SUBTITLE_LIBRARY.latestIssuedMinutesAgo * 60_000
    : started - update.daysAgo * 86_400_000;
}

export const PHONE_ADDRESS = 'http://192.168.1.23:8787';

/**
 * How phone access starts. `paired`: on, one phone allowed. `off`: turned
 * off. `empty`: on, nothing paired. `pending`: a second phone waits to be
 * allowed. `several`: phones and tablets, two waiting. `offline`: on, but the
 * computer has no network address.
 */
export const PHONE_SCENARIOS = ['paired', 'off', 'empty', 'pending', 'several', 'offline'] as const;
export type PhoneScenario = (typeof PHONE_SCENARIOS)[number];

export function buildDevices(now: number, scenario: PhoneScenario = 'paired'): PairedDevice[] {
  const mine: PairedDevice = {
    id: 'device-1',
    name: '我的手机',
    kind: 'phone',
    state: 'paired',
    lastSeenAt: minutesAgo(now, 95),
  };
  const waiting: PairedDevice = {
    id: 'device-9',
    name: '另一台手机',
    kind: 'phone',
    state: 'pending',
    lastSeenAt: minutesAgo(now, 0),
    requestedAt: minutesAgo(now, 0),
  };
  switch (scenario) {
    case 'empty':
      return [];
    case 'pending':
      return [mine, waiting];
    case 'several':
      return [
        { id: 'device-3', name: '旧手机', kind: 'phone', state: 'paired', lastSeenAt: null },
        mine,
        { id: 'device-2', name: '平板', kind: 'tablet', state: 'paired', lastSeenAt: minutesAgo(now, 60 * 24 * 3) },
        waiting,
        {
          id: 'device-8',
          name: '客厅的平板',
          kind: 'tablet',
          state: 'pending',
          lastSeenAt: minutesAgo(now, 2),
          requestedAt: minutesAgo(now, 2),
        },
      ];
    default:
      return [mine];
  }
}

/** A plugin as a repository lists it. */
export interface PluginFixture {
  readonly id: string;
  readonly name: string;
  readonly role: SourceRole;
  readonly version: string;
  readonly provides: readonly SourceCapability[];
  readonly hosts: readonly string[];
  readonly permissions: readonly SourcePermission[];
  readonly requires: string | null;
  /** What this version has that the installed one (same id, older version) has not. */
  readonly added?: { readonly hosts: readonly string[]; readonly permissions: readonly SourcePermission[] };
  /** The plugin fails the repository's checks. */
  readonly rejection?: PluginRejection;
}

export interface RepositoryFixture {
  /** The check fails with this. */
  readonly problem?: Exclude<RepositoryProblem, 'incompatible' | 'empty' | 'installed'>;
  /** The lowest app version the repository as a whole supports. */
  readonly requires?: string;
  readonly plugins?: readonly PluginFixture[];
}

/**
 * Addresses that answer in the demo. Any other address is unreachable, which
 * is also the truth: the demo has no network. The hosts end in `.example`, a
 * name reserved for documentation. Never shown or suggested in the
 * interface; previews and tests name them by key.
 */
export const SAMPLE_REPOSITORIES = {
  /** Three plugins, all installable. */
  found: 'https://plugins.example/jfox/index.json',
  /**
   * One installable plugin, one that needs a newer app, and a video plugin
   * that plays nothing (it provides no streams).
   */
  mixed: 'https://plugins.example/more/index.json',
  /** Nothing answers. */
  offline: 'https://offline.example/index.json',
  /** The download does not match the repository's own list. */
  tampered: 'https://plugins.example/tampered/index.json',
  /** The whole repository needs a newer app. */
  newer: 'https://plugins.example/next/index.json',
  /**
   * A newer 来源 A (the demo's `video-a`) that adds a host and the `browser`
   * permission, and a plugin whose download fails the checks.
   */
  update: 'https://plugins.example/update/index.json',
  /** More plugins than one confirmation can show. */
  big: 'https://plugins.example/big/index.json',
} as const;

export const REPOSITORIES: Readonly<Record<string, RepositoryFixture>> = {
  [SAMPLE_REPOSITORIES.found]: {
    plugins: [
      {
        id: 'video-d',
        name: '来源 D',
        role: 'video',
        version: '1.2.0',
        provides: ['streams'],
        hosts: ['video-d.example', 'cdn.video-d.example'],
        permissions: ['verification', 'session'],
        requires: null,
      },
      {
        id: 'video-e',
        name: '来源 E',
        role: 'video',
        version: '0.9.4',
        provides: ['streams'],
        hosts: ['video-e.example'],
        permissions: [],
        requires: null,
      },
      {
        id: 'meta-c',
        name: '资料库 C',
        role: 'metadata',
        version: '2.1.0',
        provides: ['cast', 'series', 'stills'],
        hosts: ['meta-c.example', 'img.meta-c.example'],
        permissions: ['storage'],
        requires: null,
      },
    ],
  },
  [SAMPLE_REPOSITORIES.mixed]: {
    plugins: [
      {
        id: 'meta-d',
        name: '资料库 D',
        role: 'metadata',
        version: '1.0.0',
        provides: ['charts'],
        hosts: ['meta-d.example'],
        permissions: [],
        requires: null,
      },
      {
        id: 'video-f',
        name: '来源 F',
        role: 'video',
        version: '3.0.0',
        provides: ['streams'],
        hosts: ['video-f.example'],
        permissions: ['verification', 'session'],
        requires: '0.4.0',
      },
      {
        id: 'video-i',
        name: '来源 I',
        role: 'video',
        version: '0.1.5',
        provides: [],
        hosts: ['video-i.example'],
        permissions: [],
        requires: null,
      },
    ],
  },
  [SAMPLE_REPOSITORIES.tampered]: { problem: 'hash-mismatch' },
  [SAMPLE_REPOSITORIES.big]: { problem: 'too-large' },
  [SAMPLE_REPOSITORIES.update]: {
    plugins: [
      {
        id: 'video-a',
        name: '来源 A',
        role: 'video',
        version: '1.5.0',
        provides: ['streams'],
        hosts: ['cdn.video-a.example', 'cdn2.video-a.example', 'video-a.example'],
        permissions: ['browser', 'verification'],
        requires: null,
        added: { hosts: ['cdn2.video-a.example'], permissions: ['browser'] },
      },
      {
        id: 'video-h',
        name: '来源 H',
        role: 'video',
        version: '1.0.0',
        provides: ['streams'],
        hosts: ['video-h.example'],
        permissions: [],
        requires: null,
        rejection: 'checks',
      },
    ],
  },
  [SAMPLE_REPOSITORIES.newer]: {
    requires: '0.4.0',
    plugins: [
      {
        id: 'video-g',
        name: '来源 G',
        role: 'video',
        version: '4.0.0',
        provides: ['streams'],
        hosts: ['video-g.example'],
        permissions: [],
        requires: '0.4.0',
      },
    ],
  },
};
