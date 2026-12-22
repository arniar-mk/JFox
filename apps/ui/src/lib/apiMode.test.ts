import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildUserSeed } from '../data/fixtures/userSeed';
import { createUserStore, EMPTY_USER_STATE, type StorageLike } from '../state/userStore';
import {
  DEMO_FLAG_KEY,
  DEMO_KEYS,
  isBackendEnv,
  MOCK_KEYS,
  openProfile,
  probeBackend,
  PROFILE_KEY,
  readDemoFlag,
  selectApiMode,
  shouldProbeBackend,
  writeDemoFlag,
  type ApiModeInput,
} from './apiMode';

const NOW = new Date(2026, 11, 14, 15, 0).getTime();
const ELECTRON = { shell: 'electron', platform: 'darwin', version: '0.1.0' };
const PREVIEW_SHELL = { shell: 'preview', platform: 'darwin', version: '0.0.0' };

/** localStorage in a Map, with what was removed. */
function memoryStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  const storage: StorageLike & { map: Map<string, string> } = {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
  return storage;
}

describe('selectApiMode', () => {
  const base: ApiModeInput = { bridge: null, servedByJfox: false, demoFlag: null, preview: false, development: true };

  it('runs the app window on the backend, or on the demo when it is switched on in a development build', () => {
    expect(selectApiMode({ ...base, bridge: ELECTRON })).toBe('http');
    expect(selectApiMode({ ...base, bridge: ELECTRON, demoFlag: '1' })).toBe('demo');
    expect(selectApiMode({ ...base, bridge: ELECTRON, demoFlag: '1', development: false })).toBe('http');
    expect(selectApiMode({ ...base, bridge: ELECTRON, demoFlag: 'yes' })).toBe('http');
    // Preview switches never take the app window off the backend.
    expect(selectApiMode({ ...base, bridge: ELECTRON, preview: true })).toBe('http');
  });

  it('runs a release build on the backend, whatever it could find out: a phone whose Wi-Fi is slow is not shown the demo', () => {
    const release = { ...base, development: false };
    for (const servedByJfox of [true, false])
      for (const demoFlag of [null, '1']) expect(selectApiMode({ ...release, servedByJfox, demoFlag })).toBe('http');
  });

  it('runs a page JFox served on the backend, unless a preview asks for the mock', () => {
    expect(selectApiMode({ ...base, servedByJfox: true })).toBe('http');
    expect(selectApiMode({ ...base, servedByJfox: true, preview: true })).toBe('mock');
  });

  it('runs everything else on the mock: dev server, shots, file://, a ?shell= preview', () => {
    expect(selectApiMode(base)).toBe('mock');
    expect(selectApiMode({ ...base, demoFlag: '1' })).toBe('mock');
    expect(selectApiMode({ ...base, bridge: PREVIEW_SHELL, preview: true, demoFlag: '1' })).toBe('mock');
  });
});

describe('the demo switch', () => {
  it('is kept as "1" under jfox.demo and removed when off', () => {
    const storage = memoryStorage();
    expect(readDemoFlag(storage)).toBeNull();
    writeDemoFlag(storage, true);
    expect(storage.map.get(DEMO_FLAG_KEY)).toBe('1');
    expect(readDemoFlag(storage)).toBe('1');
    writeDemoFlag(storage, false);
    expect(storage.map.has(DEMO_FLAG_KEY)).toBe(false);
    expect(readDemoFlag(null)).toBeNull();
  });

  it('survives storage that throws', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readDemoFlag(broken)).toBeNull();
    expect(() => writeDemoFlag(broken, true)).not.toThrow();
  });
});

describe('the backend probe', () => {
  afterEach(() => vi.useRealTimers());

  it('asks only a page outside the app window, over http(s), without a preview', () => {
    expect(shouldProbeBackend({ bridge: null, protocol: 'http:', preview: false })).toBe(true);
    expect(shouldProbeBackend({ bridge: null, protocol: 'https:', preview: false })).toBe(true);
    expect(shouldProbeBackend({ bridge: ELECTRON, protocol: 'http:', preview: false })).toBe(false);
    expect(shouldProbeBackend({ bridge: null, protocol: 'file:', preview: false })).toBe(false);
    expect(shouldProbeBackend({ bridge: null, protocol: 'http:', preview: true })).toBe(false);
    // A ?shell= preview is a preview, whatever bridge it put in place.
    expect(shouldProbeBackend({ bridge: PREVIEW_SHELL, protocol: 'http:', preview: true })).toBe(false);
  });

  it('accepts exactly { backend: "jfox", version: 1 }', () => {
    expect(isBackendEnv({ backend: 'jfox', version: 1 })).toBe(true);
    expect(isBackendEnv({ backend: 'jfox', version: 2 })).toBe(false);
    expect(isBackendEnv({ backend: 'jfox', version: '1' })).toBe(false);
    expect(isBackendEnv({ backend: 'other', version: 1 })).toBe(false);
    expect(isBackendEnv({ backend: 'jfox', version: 1, extra: true })).toBe(false);
    expect(isBackendEnv([])).toBe(false);
    expect(isBackendEnv(null)).toBe(false);
    expect(isBackendEnv('jfox')).toBe(false);
  });

  it('reads /__jfox/env.json without the cache, and believes only a 200 with that body', async () => {
    const asked: Array<[string, RequestInit]> = [];
    const answer = (status: number, body: string) => async (input: string, init: RequestInit) => {
      asked.push([input, init]);
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    };
    expect(await probeBackend(answer(200, '{"backend":"jfox","version":1}'))).toBe(true);
    expect(asked[0]![0]).toBe('/__jfox/env.json');
    expect(asked[0]![1].cache).toBe('no-store');
    expect(asked[0]![1].signal).toBeInstanceOf(AbortSignal);

    expect(await probeBackend(answer(404, '{"backend":"jfox","version":1}'))).toBe(false);
    // Vite's dev server answers any path with its page.
    expect(await probeBackend(answer(200, '<!doctype html><title>JFox</title>'))).toBe(false);
    expect(await probeBackend(answer(200, '{"backend":"jfox"}'))).toBe(false);
    expect(await probeBackend(() => Promise.reject(new TypeError('Failed to fetch')))).toBe(false);
  });

  it('gives up after 1.5 s and aborts the request', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const silent = (_input: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    };
    const outcome = probeBackend(silent);
    await vi.advanceTimersByTimeAsync(1499);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe(false);
    expect(signal?.aborted).toBe(true);
  });
});

describe('openProfile', () => {
  const seed = () => buildUserSeed(NOW);

  it('gives the real app a profile of its own that starts from nobody', () => {
    const storage = memoryStorage();
    const profile = openProfile('http', storage, { seed });
    expect(profile).toEqual({ storageKey: PROFILE_KEY, initial: EMPTY_USER_STATE, mockKey: null });
    expect(storage.map.size).toBe(0);
  });

  it('never reads a demo-seeded jfox.user as the profile: only its preferences carry over, and the old keys go', () => {
    // What every build before M8 left on the app's origin: the demo viewer, a preference changed, the mock's state.
    const demo = createUserStore({ storage: memoryStorage(), initial: seed() });
    demo.setPreference('subtitleSize', 'large');
    demo.setPreference('coverBlur', true);
    const before = demo.getState();
    expect(before.favourites.length).toBeGreaterThan(0);
    const storage = memoryStorage({
      [MOCK_KEYS.user]: JSON.stringify(before),
      [MOCK_KEYS.mock]: '{"sources":[]}',
      other: 'kept',
    });

    const profile = openProfile('http', storage, { seed });
    const store = createUserStore({ storage, storageKey: profile.storageKey, initial: profile.initial });
    const state = store.getState();
    expect(state.favourites).toEqual([]);
    expect(state.follows).toEqual([]);
    expect(state.history).toEqual([]);
    expect(state.progress).toEqual({});
    expect(state.preferences).toEqual(before.preferences);
    expect(state.preferences.subtitleSize).toBe('large');
    expect(storage.map.has(MOCK_KEYS.user)).toBe(false);
    expect(storage.map.has(MOCK_KEYS.mock)).toBe(false);
    expect(storage.map.get('other')).toBe('kept');
  });

  it('keeps nothing from a jfox.user that is not a stored state, and still removes the old keys', () => {
    const storage = memoryStorage({ [MOCK_KEYS.user]: 'not json', [MOCK_KEYS.mock]: '{}' });
    openProfile('http', storage, { seed });
    expect(storage.map.size).toBe(0);
  });

  it('adopts once: an existing profile is left alone', () => {
    const mine = JSON.stringify({ ...EMPTY_USER_STATE, hidden: ['MOCK-101'] });
    const storage = memoryStorage({ [PROFILE_KEY]: mine, [MOCK_KEYS.user]: JSON.stringify(seed()) });
    openProfile('http', storage, { seed });
    expect(storage.map.get(PROFILE_KEY)).toBe(mine);
  });

  it('puts the demo on keys of its own, starting from the demo viewer', () => {
    const storage = memoryStorage({ [PROFILE_KEY]: 'real', [MOCK_KEYS.user]: 'old' });
    const profile = openProfile('demo', storage, { seed });
    expect(profile.storageKey).toBe(DEMO_KEYS.user);
    expect(profile.mockKey).toBe(DEMO_KEYS.mock);
    expect(profile.initial.favourites.length).toBeGreaterThan(0);
    // The real profile is not touched.
    expect(storage.map.get(PROFILE_KEY)).toBe('real');
    expect(storage.map.get(MOCK_KEYS.user)).toBe('old');
  });

  it('keeps the mock on today’s keys, and a preview on one that starts afresh', () => {
    const storage = memoryStorage({ [MOCK_KEYS.user]: 'kept', [`${MOCK_KEYS.user}.preview`]: 'stale' });
    expect(openProfile('mock', storage, { seed })).toMatchObject({
      storageKey: MOCK_KEYS.user,
      mockKey: MOCK_KEYS.mock,
    });
    const preview = openProfile('mock', storage, { seed: () => EMPTY_USER_STATE, preview: true });
    expect(preview).toEqual({ storageKey: `${MOCK_KEYS.user}.preview`, initial: EMPTY_USER_STATE, mockKey: null });
    expect(storage.map.has(`${MOCK_KEYS.user}.preview`)).toBe(false);
    expect(storage.map.get(MOCK_KEYS.user)).toBe('kept');
  });

  it('works without storage', () => {
    expect(openProfile('http', null, { seed }).storageKey).toBe(PROFILE_KEY);
  });
});
