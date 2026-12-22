import type { ContentKind, Recommendation, TitleSummary } from './titles.js';
export type FollowKind = 'person' | 'series' | 'studio' | 'director' | 'genre';
export interface FollowTarget {
    readonly kind: FollowKind;
    readonly name: string;
    readonly contentKind?: ContentKind;
}
export declare function sameFollow(a: Pick<FollowTarget, 'kind' | 'name'>, b: Pick<FollowTarget, 'kind' | 'name'>): boolean;
export interface UserSignals {
    readonly favourites: readonly string[];
    readonly follows: readonly FollowTarget[];
    readonly watched: readonly string[];
    readonly inProgress: readonly string[];
    readonly abandoned?: readonly string[];
    readonly hidden?: readonly string[];
}
export interface FollowedRelease {
    readonly title: TitleSummary;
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
export interface HomeFeed {
    readonly recommendations: readonly Recommendation[];
    readonly fromFollows: readonly FollowedRelease[];
    readonly chart: readonly ChartEntry[];
    readonly latest: readonly TitleSummary[];
    readonly nextCursor?: string;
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
    readonly studios: readonly string[];
}
export interface Capabilities {
    readonly browserSources: boolean;
    readonly verificationWindow: boolean;
    readonly subtitles: boolean;
    readonly subtitleSync: boolean;
    readonly phoneAccess: boolean;
}
export interface Catalog {
    readonly kinds: readonly ContentKind[];
    readonly client: 'computer' | 'device';
    readonly capabilities: Capabilities;
}
