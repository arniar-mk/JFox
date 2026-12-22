import type { ContentKind, Recommendation, TitleSummary } from './titles';

export type FollowKind = 'person' | 'series' | 'studio' | 'director' | 'genre';

export interface FollowTarget {
  readonly kind: FollowKind;
  readonly name: string;
  /**
   * The content kind the follow belongs to (an actor is followed among live
   * action, a voice actor among animation). Absent: shown under every kind.
   */
  readonly contentKind?: ContentKind;
}

/** Whether two follow targets name the same thing. The content kind is a scope, not part of the identity. */
export function sameFollow(a: Pick<FollowTarget, 'kind' | 'name'>, b: Pick<FollowTarget, 'kind' | 'name'>): boolean {
  return a.kind === b.kind && a.name === b.name;
}

/** What the device knows about the user. Sent with feed requests; never stored remotely. */
export interface UserSignals {
  /** Title ids. */
  readonly favourites: readonly string[];
  readonly follows: readonly FollowTarget[];
  /** Titles watched to the end (for episodic works: any episode finished). */
  readonly watched: readonly string[];
  /** Titles started and not finished, most recent first. */
  readonly inProgress: readonly string[];
  /**
   * Titles started, left early and not returned to for a month
   * (`classifyHistory` of @jfox/recommend): they count a little against what
   * resembles them, and are not recommended again. Absent: none.
   */
  readonly abandoned?: readonly string[];
  /** Titles the user hid from recommendations: never recommended. Absent: none. */
  readonly hidden?: readonly string[];
}

export interface FollowedRelease {
  readonly title: TitleSummary;
  /** The followed person or series this release comes from. */
  readonly follow: FollowTarget;
}

export interface ChartEntry {
  readonly rank: number;
  readonly title: TitleSummary;
}

export interface HomeFeedChannel {
  readonly key: string;
  readonly label: string;
}

export interface HomeFeedRequest {
  readonly kind: ContentKind;
  readonly signals: UserSignals;
  readonly feed?: string;
  readonly category?: string;
}

/** Continue-watching is not part of the feed: it comes from the user store. */
export interface HomeFeed {
  readonly recommendations: readonly Recommendation[];
  readonly fromFollows: readonly FollowedRelease[];
  readonly chart: readonly ChartEntry[];
  /**
   * The newest titles on the sources' own front pages, in source order, each
   * title once. Not personal; hidden titles are left out.
   */
  readonly latest: readonly TitleSummary[];
  /** Present when sources have further pages for `getMoreLatest`. */
  readonly nextCursor?: string;
  /** Feed channels offered by enabled sources (e.g. hot, today-hot, new). */
  readonly feeds?: readonly HomeFeedChannel[];
}

export interface HomeLatestPage {
  readonly latest: readonly TitleSummary[];
  readonly nextCursor?: string;
}

export interface HomeShelfSection {
  readonly id: string;
  readonly title: string;
  readonly kind: 'feed' | 'category';
  readonly key: string;
  readonly titles: readonly TitleSummary[];
  readonly nextCursor?: string;
}

export interface HomeShelves {
  readonly todayHot: readonly TitleSummary[];
  readonly shelves: readonly HomeShelfSection[];
  /** The studios the enabled sources have the most titles from, most first. Empty when they name none. */
  readonly studios: readonly string[];
}

/**
 * What this build can do. A capability that is false is left out of the
 * interface (or shown as unavailable), never simulated.
 */
export interface Capabilities {
  /**
   * Sources whose plugins load the site's pages in a browser page (milestone
   * M6). False: such plugins are listed and not installable, and an
   * installed one is `error` with problem `unsupported`.
   */
  readonly browserSources: boolean;
  /**
   * A source's own verification page, shown on this computer for the user to
   * complete by hand (M7). False: `verifySource` rejects `unavailable`.
   */
  readonly verificationWindow: boolean;
  /**
   * The subtitle library: sync, packages, line search, imports (M9). False:
   * those methods reject `unavailable`, and `getSubtitlePackage` resolves
   * `null`.
   */
  readonly subtitles: boolean;
  /**
   * The library is made centrally and downloaded, so there is something to
   * sync. False: it holds what was imported on this device and nothing else;
   * `syncSubtitleLibrary` only reads that again, and nothing is called a
   * sync.
   */
  readonly subtitleSync: boolean;
  /**
   * Phones and tablets on the home network (M10). False: `getPhoneAccess`
   * resolves the off state with no devices and `canManage: false`; the other
   * phone methods reject `unavailable`.
   */
  readonly phoneAccess: boolean;
}

export interface Catalog {
  /** Content kinds this installation offers, never empty. One kind: no switch is shown. */
  readonly kinds: readonly ContentKind[];
  /**
   * Who is asking. `computer`: the machine the app runs on (inside the
   * desktop shell, or a browser on that machine): it may set the app up
   * (phone access, a source's verification window). `device`: a phone or
   * tablet that opened the app over the home network. Decided by the
   * backend from where the request comes from, never by screen size.
   */
  readonly client: 'computer' | 'device';
  readonly capabilities: Capabilities;
}
