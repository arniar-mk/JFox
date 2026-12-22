import type { BackendEnv } from '../data/http/wire';
import { EMPTY_USER_STATE, parseUserState, type StorageLike, type UserState } from '../state/userStore';
import type { DesktopBridge } from './platform';
import { PREVIEWS_ENABLED } from './preview';

/*
 * Which `Api` the interface runs on, and where it keeps the user's profile.
 * Decided once, by main.tsx, before anything renders.
 *
 *   http   the desktop backend: a release build, the app's own window, or a page JFox served
 *   demo   the demo data in the app's window (development builds only)
 *   mock   MockApi: Vite's dev server, `pnpm shots`, a file:// build, a `?shell=` preview
 */

export type ApiMode = 'http' | 'demo' | 'mock';

export interface ApiModeInput {
  /** `window.jfoxDesktop` as read by `desktopShell()`; a `?shell=` preview reads `shell: 'preview'`. */
  readonly bridge: DesktopBridge | null;
  /** `/__jfox/env.json` answered `{ backend: 'jfox', version: 1 }` (asked only in a development build, without the electron bridge). */
  readonly servedByJfox: boolean;
  /** `localStorage['jfox.demo']`. */
  readonly demoFlag: string | null;
  /** A preview switch is set (`readPreviews` is not empty). */
  readonly preview: boolean;
  /** `__JFOX_PREVIEWS__`: false in `pnpm build --release`. */
  readonly development: boolean;
}

export function selectApiMode(input: ApiModeInput): ApiMode {
  // What ships is only ever served by JFox. A phone whose Wi-Fi is slow to come back must not end up in the demo data.
  if (!input.development) return 'http';
  if (input.bridge?.shell === 'electron') return input.demoFlag === '1' ? 'demo' : 'http';
  if (input.servedByJfox && !input.preview) return 'http';
  return 'mock';
}

/* The demo switch (Settings › 关于, development builds inside the app's window) */

/** Where the demo switch is kept: `'1'` while it is on. */
export const DEMO_FLAG_KEY = 'jfox.demo';

export function readDemoFlag(storage: Pick<StorageLike, 'getItem'> | null): string | null {
  try {
    return storage?.getItem(DEMO_FLAG_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Turns the demo on or off for the next start (the page reloads to apply it). */
export function writeDemoFlag(storage: Pick<StorageLike, 'setItem' | 'removeItem'> | null, on: boolean): void {
  try {
    if (on) storage?.setItem(DEMO_FLAG_KEY, '1');
    else storage?.removeItem(DEMO_FLAG_KEY);
  } catch {
    // Storage unavailable: the switch has nowhere to be kept, and nothing changes.
  }
}

/* Whether a page was served by JFox (S1 GET /__jfox/env.json) */

/** The file only JFox serves, and how long a page waits for it before rendering. */
export const BACKEND_ENV_PATH = '/__jfox/env.json';
export const BACKEND_ENV_TIMEOUT_MS = 1500;

/**
 * Whether to ask: never inside the app's window (the bridge says so), never
 * from a file or another scheme, never under a preview switch (a preview is
 * the mock's by definition).
 */
export function shouldProbeBackend(input: {
  readonly bridge: DesktopBridge | null;
  readonly protocol: string;
  readonly preview: boolean;
}): boolean {
  if (input.bridge?.shell === 'electron' || input.preview) return false;
  return input.protocol === 'http:' || input.protocol === 'https:';
}

/** Exactly `{ backend: 'jfox', version: 1 }`: Vite's dev server answers unknown paths with its page. */
export function isBackendEnv(value: unknown): value is BackendEnv {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  const { backend, version } = value as Record<string, unknown>;
  return keys.length === 2 && backend === 'jfox' && version === 1;
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Asks the page's own origin whether JFox served it: status 200 and exactly
 * the expected body, within `timeoutMs`. Anything else (another answer, a
 * failure, no answer in time) is no.
 */
export async function probeBackend(fetch: Fetch, timeoutMs: number = BACKEND_ENV_TIMEOUT_MS): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);
  });
  const asked = (async () => {
    try {
      const response = await fetch(BACKEND_ENV_PATH, { cache: 'no-store', signal: controller.signal });
      if (response.status !== 200) return false;
      return isBackendEnv(await response.json());
    } catch {
      return false;
    }
  })();
  try {
    return await Promise.race([asked, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/* The user's profile */

/** The profile of the real app (http). */
export const PROFILE_KEY = 'jfox.profile';
/** Keys of the demo viewer and the mock: every build before M8 used them on the app's origin too. */
export const MOCK_KEYS = { user: 'jfox.user', mock: 'jfox.mock' } as const;
/** The demo inside the app's window keeps its own, apart from the real profile. */
export const DEMO_KEYS = { user: 'jfox.demo.user', mock: 'jfox.demo.mock' } as const;

export interface Profile {
  /** The user store's storage key. */
  readonly storageKey: string;
  /** The user store's state when nothing is stored, and after `reset()`. */
  readonly initial: UserState;
  /** Where MockApi keeps what the user changes; `null`: nowhere (http, where the backend keeps it, or a preview). */
  readonly mockKey: string | null;
}

export interface ProfileOptions {
  /** The demo viewer (or nobody, for `?seed=empty`): the starting state of the mock and the demo. */
  readonly seed: () => UserState;
  /** A preview switch is set: the mock runs on a profile of its own that starts afresh every time. */
  readonly preview?: boolean;
}

/**
 * The user store's key and starting state for a mode. The real app (`http`)
 * starts from nobody, under a key of its own: before M8 every build seeded
 * `jfox.user` with the demo viewer on this same origin, so that key is never
 * read as a profile. Only its preferences, where they are valid, carry over
 * into a profile that does not exist yet; the demo keys are then removed.
 */
export function openProfile(mode: ApiMode, storage: StorageLike | null, options: ProfileOptions): Profile {
  if (mode === 'http') {
    adoptMockPreferences(storage);
    return { storageKey: PROFILE_KEY, initial: EMPTY_USER_STATE, mockKey: null };
  }
  // Only a development build runs the demo (`selectApiMode`): compiled out of a release build.
  if (PREVIEWS_ENABLED && mode === 'demo') {
    return { storageKey: DEMO_KEYS.user, initial: options.seed(), mockKey: DEMO_KEYS.mock };
  }
  if (!options.preview) return { storageKey: MOCK_KEYS.user, initial: options.seed(), mockKey: MOCK_KEYS.mock };
  const storageKey = `${MOCK_KEYS.user}.preview`;
  // A preview always starts from its seed: what it shows must not depend on an earlier visit.
  forget(storage, storageKey);
  return { storageKey, initial: options.seed(), mockKey: null };
}

function adoptMockPreferences(storage: StorageLike | null): void {
  if (!storage) return;
  try {
    if (storage.getItem(PROFILE_KEY) !== null) return;
    const before = parseUserState(storage.getItem(MOCK_KEYS.user), EMPTY_USER_STATE);
    // `parseUserState` answers its fallback itself for anything that is not a stored state.
    if (before !== EMPTY_USER_STATE) {
      storage.setItem(PROFILE_KEY, JSON.stringify({ ...EMPTY_USER_STATE, preferences: before.preferences }));
    }
  } catch {
    // Unreadable or full: the profile starts from nobody all the same.
  }
  forget(storage, MOCK_KEYS.user);
  forget(storage, MOCK_KEYS.mock);
}

function forget(storage: StorageLike | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Nothing to remove.
  }
}
