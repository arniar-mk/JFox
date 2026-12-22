import type { FollowKind } from './feed.js';
export interface NameGroup {
    readonly kind: FollowKind;
    readonly names: readonly string[];
}
export interface KnownNames {
    readonly revision: number;
    readonly groups: readonly NameGroup[];
}
