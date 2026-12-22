/* Sources, phone access, app lock: the parts of the app that set it up. */

export type SourceRole = 'video' | 'metadata';
export type SourceHealth = 'ok' | 'needs-verification' | 'error' | 'unknown';
export type SourceCapability = 'streams' | 'cast' | 'series' | 'stills' | 'charts' | 'codes';
/** Why a source's last check failed. `unsupported`: it needs a way of loading the site this version of JFox does not have. */
export type SourceProblem = 'unreachable' | 'timeout' | 'blocked' | 'outdated' | 'unsupported';

/**
 * What a plugin asks to be allowed to do, beyond contacting its hosts.
 * `browser`: loads the site's pages in a page the user does not see.
 */
export type SourcePermission = 'verification' | 'session' | 'storage' | 'browser';

/** A source is a plugin. Video sources find and play; metadata sources describe. */
export interface Source {
  readonly id: string;
  readonly name: string;
  readonly role: SourceRole;
  readonly enabled: boolean;
  readonly health: SourceHealth;
  /** ISO timestamp of the last health check. */
  readonly checkedAt: string | null;
  readonly provides: readonly SourceCapability[];
  /** Where the plugin was added from; `null` for built-in sources. */
  readonly address: string | null;
  /** The plugin's version; `null` when it does not say. */
  readonly version: string | null;
  /** Why `health` is `error`, when known; `null` otherwise. */
  readonly problem: SourceProblem | null;
}

/**
 * `new`: would be installed. `update`: a newer version of an installed one.
 * `installed`: already here, this version. `incompatible`: needs a newer
 * app. `rejected`: cannot be installed from here (see `PluginRejection`).
 */
export type PluginState = 'new' | 'update' | 'installed' | 'incompatible' | 'rejected';

/**
 * Why a plugin is `rejected`. `checks`: its download or its entry in the
 * repository's list failed the checks (digest, manifest). `other-repository`:
 * a source with this id is already installed from another repository, which
 * this one may not replace.
 */
export type PluginRejection = 'checks' | 'other-repository';

/** One plugin found in a repository, before anything is installed. */
export interface PluginPreview {
  /** Its id inside the repository. */
  readonly id: string;
  readonly name: string;
  readonly role: SourceRole;
  /** `''` when the repository's entry could not be read. */
  readonly version: string;
  readonly provides: readonly SourceCapability[];
  /** Every host it may contact. */
  readonly hosts: readonly string[];
  readonly permissions: readonly SourcePermission[];
  /** The lowest app version it runs on; `null`: any. */
  readonly requires: string | null;
  readonly state: PluginState;
  /** The installed version, for `update` and `installed`; `null` otherwise. */
  readonly current: string | null;
  /** For `update`: the hosts and permissions this version has and the installed one has not. `null` otherwise. */
  readonly added: { readonly hosts: readonly string[]; readonly permissions: readonly SourcePermission[] } | null;
  /** Set exactly when `state` is `rejected`. */
  readonly rejection: PluginRejection | null;
}

export interface RepositoryPreview {
  /** The address as it was checked. */
  readonly address: string;
  readonly plugins: readonly PluginPreview[];
}

/**
 * Why a repository cannot be installed from. `unreachable`: nothing answered,
 * or the check could not finish now (try again). `unreadable`: what answered
 * is not a plugin repository. `hash-mismatch`: nothing in it matches the
 * repository's own list. `incompatible`: it needs a newer app. `empty`: no
 * plugin in it. `installed`: everything in it is installed already.
 * `too-large`: more plugins than one confirmation can show.
 */
export type RepositoryProblem =
  'unreachable' | 'unreadable' | 'hash-mismatch' | 'incompatible' | 'empty' | 'installed' | 'too-large';

/** What `inspectRepository` found: a list to confirm, or the reason there is none. */
export type RepositoryCheck =
  | { readonly status: 'ok'; readonly repository: RepositoryPreview }
  | { readonly status: 'problem'; readonly problem: RepositoryProblem; readonly requires: string | null };

export type DeviceKind = 'phone' | 'tablet' | 'computer';

export interface PairedDevice {
  readonly id: string;
  readonly name: string;
  /** `pending`: scanned the code and waits to be allowed on the computer. */
  readonly state: 'paired' | 'pending';
  /** ISO timestamp. */
  readonly lastSeenAt: string | null;
  /** What sort of device it says it is; absent when unknown (draw a phone). */
  readonly kind?: DeviceKind;
  /** ISO timestamp: when a `pending` device scanned the code. Absent when unknown. */
  readonly requestedAt?: string | null;
  /** The device this page is open on. */
  readonly current?: boolean;
}

export interface PhoneAccess {
  /**
   * Whether this client is the computer itself and may manage access (turn
   * it on or off, allow, decline and remove devices). Decided by the
   * backend from where the request comes from, never by screen size. A
   * paired phone or tablet gets `false`, and the backend refuses those calls
   * from it.
   */
  readonly canManage: boolean;
  /** Whether devices on the home network may connect at all. */
  readonly enabled: boolean;
  /** Address to open on the phone; `null` while disabled or offline. */
  readonly address: string | null;
  /** What the QR code encodes; `null` while disabled. */
  readonly pairingUrl: string | null;
  readonly devices: readonly PairedDevice[];
}

/** The app lock belongs to the backend: a passcode never sits in web storage. */
export interface AppLockStatus {
  /** A passcode is set. */
  readonly enabled: boolean;
  /** The app is locked right now and must show nothing but the lock screen. */
  readonly locked: boolean;
  /** Number of digits of the passcode, so the lock screen can draw its dots. */
  readonly length: number;
  /** The system can unlock with a fingerprint or face (the desktop shell). */
  readonly biometrics: boolean;
  /**
   * Too many wrong passcodes: how long until another one is checked, ms
   * (measured when the status was read). 0 when one is checked now.
   */
  readonly retryAfterMs: number;
}

/** HTTP/HTTPS proxy settings for source requests (managed by the computer only). */
export interface NetworkConfig {
  /** Configured HTTP/HTTPS proxy URL (e.g. `http://127.0.0.1:7890`), or `null` for direct connections. */
  readonly proxyUrl: string | null;
  /** Currently active proxy URL in the running process (may differ until restart). */
  readonly activeProxyUrl: string | null;
  /** True when saved `proxyUrl` differs from `activeProxyUrl` and a restart is needed. */
  readonly restartRequired: boolean;
  /** True when the desktop shell can relaunch itself automatically. */
  readonly canRestart: boolean;
}

/** Whether there is a newer JFox than the one running (the computer only). */
export interface AppUpdate {
  /** The version running. */
  readonly current: string;
  /** The newest version when it is newer than `current`; `null` when there is none, or nobody has asked yet. */
  readonly latest: {
    readonly version: string;
    /** Its page, where it is downloaded in the browser. */
    readonly url: string;
    /** ISO timestamp. */
    readonly publishedAt: string | null;
  } | null;
  /** ISO timestamp of the last check that got an answer; `null` before the first. */
  readonly checkedAt: string | null;
  /** The app looks by itself, once a day. */
  readonly automatic: boolean;
}

/** Things that change on their own, outside a request. See `Api.watch`. */
export type ApiTopic = 'subtitle-library' | 'sources' | 'phone-access' | 'app-lock' | 'update' | 'user-state' | 'names';

/**
 * What the backend keeps of the user (favourites, follows, progress …), as
 * the computer and its paired devices share it. `state` is the user store's
 * own document: the backend stores it and never reads it.
 */
export interface SharedUserState {
  /** Grows with every change; 0 when nothing is kept yet. */
  readonly revision: number;
  /** `null` before anything was kept; absent when it is still the revision asked about. */
  readonly state?: Readonly<Record<string, unknown>> | null;
}

/** What `saveUserState` found: kept, or somebody else was first and this is what they kept. */
export interface UserStateSaved extends SharedUserState {
  readonly saved: boolean;
}
