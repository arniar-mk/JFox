export type SourceRole = 'video' | 'metadata';
export type SourceHealth = 'ok' | 'needs-verification' | 'error' | 'unknown';
export type SourceCapability = 'streams' | 'cast' | 'series' | 'stills' | 'charts' | 'codes';
export type SourceProblem = 'unreachable' | 'timeout' | 'blocked' | 'outdated' | 'unsupported';
export type SourcePermission = 'verification' | 'session' | 'storage' | 'browser';
export interface Source {
    readonly id: string;
    readonly name: string;
    readonly role: SourceRole;
    readonly enabled: boolean;
    readonly health: SourceHealth;
    readonly checkedAt: string | null;
    readonly provides: readonly SourceCapability[];
    readonly address: string | null;
    readonly version: string | null;
    readonly problem: SourceProblem | null;
}
export type PluginState = 'new' | 'update' | 'installed' | 'incompatible' | 'rejected';
export type PluginRejection = 'checks' | 'other-repository';
export interface PluginPreview {
    readonly id: string;
    readonly name: string;
    readonly role: SourceRole;
    readonly version: string;
    readonly provides: readonly SourceCapability[];
    readonly hosts: readonly string[];
    readonly permissions: readonly SourcePermission[];
    readonly requires: string | null;
    readonly state: PluginState;
    readonly current: string | null;
    readonly added: {
        readonly hosts: readonly string[];
        readonly permissions: readonly SourcePermission[];
    } | null;
    readonly rejection: PluginRejection | null;
}
export interface RepositoryPreview {
    readonly address: string;
    readonly plugins: readonly PluginPreview[];
}
export type RepositoryProblem = 'unreachable' | 'unreadable' | 'hash-mismatch' | 'incompatible' | 'empty' | 'installed' | 'too-large';
export type RepositoryCheck = {
    readonly status: 'ok';
    readonly repository: RepositoryPreview;
} | {
    readonly status: 'problem';
    readonly problem: RepositoryProblem;
    readonly requires: string | null;
};
export type DeviceKind = 'phone' | 'tablet' | 'computer';
export interface PairedDevice {
    readonly id: string;
    readonly name: string;
    readonly state: 'paired' | 'pending';
    readonly lastSeenAt: string | null;
    readonly kind?: DeviceKind;
    readonly requestedAt?: string | null;
    readonly current?: boolean;
}
export interface PhoneAccess {
    readonly canManage: boolean;
    readonly enabled: boolean;
    readonly address: string | null;
    readonly pairingUrl: string | null;
    readonly devices: readonly PairedDevice[];
}
export interface AppLockStatus {
    readonly enabled: boolean;
    readonly locked: boolean;
    readonly length: number;
    readonly biometrics: boolean;
    readonly retryAfterMs: number;
}
export interface NetworkConfig {
    readonly proxyUrl: string | null;
    readonly activeProxyUrl: string | null;
    readonly restartRequired: boolean;
    readonly canRestart: boolean;
}
export interface AppUpdate {
    readonly current: string;
    readonly latest: {
        readonly version: string;
        readonly url: string;
        readonly publishedAt: string | null;
    } | null;
    readonly checkedAt: string | null;
    readonly automatic: boolean;
}
export type ApiTopic = 'subtitle-library' | 'sources' | 'phone-access' | 'app-lock' | 'update' | 'user-state' | 'names';
export interface SharedUserState {
    readonly revision: number;
    readonly state?: Readonly<Record<string, unknown>> | null;
}
export interface UserStateSaved extends SharedUserState {
    readonly saved: boolean;
}
