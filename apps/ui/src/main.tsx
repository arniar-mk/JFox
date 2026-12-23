// The design tokens and the reset come first: every module stylesheet follows them in the bundle.
import './design/tokens.css';
import './design/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import type { Api } from './data/api';
import { buildUserSeed } from './data/fixtures/userSeed';
import { HttpApi } from './data/http';
import { MockApi } from './data/mockApi';
import type { ContentKind } from './data/types';
import { locales, setLocale, type Locale } from './i18n';
import {
  BACKEND_ENV_PATH,
  MOCK_KEYS,
  openProfile,
  probeBackend,
  readDemoFlag,
  selectApiMode,
  shouldProbeBackend,
  type ApiMode,
  type Profile,
} from './lib/apiMode';
import { CSRF_COOKIE, eventSourceStream, pairedFetch, readCookie } from './lib/browserBackend';
import { connection, watchAway, watchReturn } from './lib/connection';
import { createDemoApi } from './lib/demoApi';
import { mockOptions } from './lib/mockSetup';
import { config, desktopShell, installDesktopShell, type DesktopBridge } from './lib/platform';
import { isLocalClient, PREVIEWS_ENABLED, readPreviews, type PreviewSwitch } from './lib/preview';
import {
  createUserStore,
  EMPTY_USER_STATE,
  PLAYBACK_RATES,
  SUBTITLE_SIZES,
  type Preferences,
  type StorageLike,
  type UserStore,
} from './state/userStore';
import { syncUserStore } from './state/userSync';

/*
 * Which Api the app runs on is decided here, once, before anything renders
 * (lib/apiMode.ts):
 *
 *   http   a release build, always; the app's own window (the preload's bridge
 *          says `electron`), or a page JFox served (/__jfox/env.json): HttpApi
 *          on the page's origin, the profile under `jfox.profile`, starting
 *          from nobody
 *   demo   the app's window with 演示数据 on (Settings › 关于, development
 *          builds only): MockApi with the demo sources and viewer on keys of
 *          its own; the app lock stays the backend's
 *   mock   everything else (Vite's dev server, `pnpm shots`, file://, a
 *          `?shell=` preview): MockApi and the demo viewer, as before M8
 *
 * Preview switches (lib/preview.ts; not in a release build) apply to the
 * mock only, each on its own storage keys, so a preview never leaks into a
 * profile:
 *   ?kinds=all        phase 2: a second content kind (animation), and with it the kind switch
 *   ?kind=animation   with kinds=all: start on that kind
 *   ?lock=1           start locked, behind the lock screen; ?lock=open: a passcode set, unlocked
 *   ?lang=zh-CN       another language than English, which a new user starts with: zh-CN, es
 *   ?shell=darwin     laid out as inside the desktop shell on that platform (darwin, win32, linux)
 *   ?latency=hold     content calls never answer (loading states); ?latency=800 answers after 800 ms
 *   ?sources=none     a new installation: no sources (the demo has five); ?sources=error: one of them failing;
 *                     ?sources=verify: the sites ask for their check; ?sources=unsupported: one source left behind;
 *                     ?sources=off: the five, all switched off; ?sources=removed: every source removed again
 *   ?backend=m8       what the desktop backend can do today: every capability off, no weekly chart
 *   ?sync=never       the subtitle library: none (imports only, as the app is today) | never | syncing | failed |
 *                     tampered (a signed index changed on the way)
 *   ?phone=pending    phone access: off | empty | pending | several | offline
 *   ?client=phone     this browser is a paired phone, not the computer (cannot manage phone access)
 *   ?seed=empty       nobody: no history, favourites or follows (with ?sources=none: a first run);
 *                     ?seed=several, ?seed=many: two or five more films left part-way, and a few searches
 */

function safeStorage(): StorageLike | null {
  try {
    const probe = '__jfox__';
    window.localStorage.setItem(probe, probe);
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The desktop backend, on this page's own origin. */
function httpApi(phone: boolean): HttpApi {
  // A phone removed on the computer: its page becomes the one that says how to pair.
  const fetch = pairedFetch(window.fetch.bind(window), () => window.location.reload());
  return new HttpApi({
    fetch,
    events: eventSourceStream(window.EventSource, {
      // The stream itself does not say why it was refused: another request does.
      onRefused: () => {
        fetch(BACKEND_ENV_PATH, { cache: 'no-store' }).catch(() => undefined);
      },
      connection,
      // The app's own window keeps its stream while it is hidden.
      ...(phone ? { watchReturn, watchAway } : {}),
    }),
    csrfToken: () => readCookie(document.cookie, CSRF_COOKIE),
  });
}

interface Setup {
  readonly mode: ApiMode;
  readonly preview: Partial<Record<PreviewSwitch, string>>;
  readonly bridge: DesktopBridge | null;
  readonly storage: StorageLike | null;
  readonly profile: Profile;
}

function createApi({ mode, preview, bridge, storage, profile }: Setup): Api {
  if (mode === 'http') return httpApi(bridge === null);
  const mock = new MockApi(
    mockOptions(preview, {
      client: isLocalClient(window.location, bridge !== null) ? 'computer' : 'phone',
      appVersion: bridge?.version,
      storage: profile.mockKey === null ? null : storage,
      storageKey: profile.mockKey ?? undefined,
      previewPasscode: config.previewPasscode,
    }),
  );
  // Compiled out of a release build, which never runs the demo.
  if (PREVIEWS_ENABLED && mode === 'demo') return createDemoApi(mock, httpApi(false));
  return mock;
}

/** How long a phone's first page waits for what the computer keeps. */
const FIRST_SYNC_MS = 2000;

async function start() {
  const switches = readPreviews(window.location.search);
  const isPreview = Object.keys(switches).length > 0;

  // The desktop shell announces itself through its preload; the preview stands in for it.
  if (switches.shell && !desktopShell())
    window.jfoxDesktop = { shell: 'preview', platform: switches.shell, version: '0.0.0' };
  const bridge = desktopShell();
  if (bridge) installDesktopShell(bridge);

  const storage = safeStorage();
  const servedByJfox =
    PREVIEWS_ENABLED &&
    shouldProbeBackend({ bridge, protocol: window.location.protocol, preview: isPreview }) &&
    (await probeBackend(window.fetch.bind(window)));
  const mode = selectApiMode({
    bridge,
    servedByJfox,
    // A release build never runs the demo: it does not even look for the switch.
    demoFlag: PREVIEWS_ENABLED ? readDemoFlag(storage) : null,
    preview: isPreview,
    development: PREVIEWS_ENABLED,
  });

  // Only the mock reads the preview switches: the backend and the demo run as they are.
  const preview = mode === 'mock' ? switches : {};
  const phase2 = preview.kinds === 'all';
  const profile = openProfile(mode, storage, {
    seed: () =>
      preview.seed === 'empty'
        ? EMPTY_USER_STATE
        : buildUserSeed(Date.now(), {
            animation: phase2,
            unfinished: preview.seed === 'many' ? 5 : preview.seed === 'several' ? 2 : 0,
          }),
    preview: mode === 'mock' && isPreview,
  });
  const api = createApi({ mode, preview, bridge, storage, profile });

  const store = createUserStore({
    storage,
    storageKey: profile.storageKey,
    initial: profile.initial,
    // Another window of the app changed something: follow it.
    watch: (reload) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key === profile.storageKey || event.key === null) reload();
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    },
  });

  if (mode !== 'demo' && !isPreview) adoptSettingsKey(store, storage);

  if (mode === 'http') {
    const firstVisit = store.getState() === profile.initial;
    const sync = syncUserStore({
      store,
      api,
      storage,
      baseKey: `${profile.storageKey}.base`,
      // Only the app's own window has the bridge; whoever else the backend serves is a paired device.
      computer: bridge !== null,
    });
    // A new phone starts in the computer's language, not in another one for a moment.
    if (firstVisit && bridge === null) {
      await Promise.race([sync.ready, new Promise((resolve) => setTimeout(resolve, FIRST_SYNC_MS))]);
    }
  }

  if (phase2 && (preview.kind === 'animation' || preview.kind === 'live-action')) {
    store.setPreference('contentKind', preview.kind satisfies ContentKind);
  }
  if (preview.lang && (locales as readonly string[]).includes(preview.lang)) {
    store.setPreference('locale', preview.lang as Locale);
  }
  // Before the first screen draws and asks the backend, which answers in the language of the request.
  setLocale(store.getState().preferences.locale);

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App api={api} mode={mode} store={store} />
    </StrictMode>,
  );
}

/**
 * Settings kept five preferences under a key of its own before `UserStore`
 * had them. Moves what it finds there into the store, once, and removes it.
 */
function adoptSettingsKey(target: UserStore, from: StorageLike | null) {
  const key = `${MOCK_KEYS.user}.settings`;
  let raw: unknown;
  try {
    raw = JSON.parse(from?.getItem(key) ?? 'null');
  } catch {
    raw = null;
  }
  if (typeof raw !== 'object' || raw === null) return;
  const old = raw as Record<string, unknown>;
  const set = <K extends keyof Preferences>(name: K, value: Preferences[K] | undefined) => {
    if (value !== undefined) target.setPreference(name, value);
  };
  set(
    'subtitleSize',
    SUBTITLE_SIZES.find((size) => size === old.subtitleSize),
  );
  set(
    'playbackRate',
    PLAYBACK_RATES.find((rate) => rate === old.playbackRate),
  );
  for (const name of ['autoplayNext', 'rememberPosition', 'autoTranslate'] as const) {
    if (typeof old[name] === 'boolean') set(name, old[name]);
  }
  from?.removeItem(key);
}

void start();
