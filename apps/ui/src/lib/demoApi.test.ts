import { describe, expect, it } from 'vitest';
import { MockApi } from '../data/mockApi';
import { createDemoApi, type LockApi } from './demoApi';

const NOW = new Date(2026, 11, 14, 15, 0).getTime();

/** The real backend's lock, as far as the demo uses it: records every call. */
function realLock() {
  const calls: string[] = [];
  const listeners = new Set<() => void>();
  const status = { enabled: true, locked: false, length: 4, biometrics: false, retryAfterMs: 0 };
  const lock: LockApi = {
    getAppLock: async () => (calls.push('getAppLock'), status),
    verifyAppLock: async (passcode) => (calls.push(`verifyAppLock ${passcode}`), passcode === '1357'),
    setAppLock: async (passcode, current) => (calls.push(`setAppLock ${passcode} ${current}`), status),
    unlockApp: async (passcode) => (calls.push(`unlockApp ${passcode}`), status),
    lockApp: async () => (calls.push('lockApp'), { ...status, locked: true }),
    watch: (topic, listener) => {
      calls.push(`watch ${topic}`);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { lock, calls, fire: () => listeners.forEach((listener) => listener()) };
}

describe('createDemoApi', () => {
  it('answers from the demo, except for the app lock, which stays the real one', async () => {
    const demo = new MockApi({ now: () => NOW, syncMs: 0, appLock: { passcode: '2580', locked: true } });
    const real = realLock();
    const api = createDemoApi(demo, real.lock);

    expect((await api.getSources()).length).toBe((await demo.getSources()).length);
    expect((await api.getTitle('JFX-204'))?.id).toBe('JFX-204');

    // The demo's own passcode (2580, locked) is never consulted.
    expect(await api.getAppLock()).toMatchObject({ enabled: true, locked: false });
    expect(await api.verifyAppLock('1357')).toBe(true);
    await api.setAppLock('2468', '1357');
    await api.unlockApp('2468');
    expect(await api.lockApp()).toMatchObject({ locked: true });
    expect(real.calls).toEqual([
      'getAppLock',
      'verifyAppLock 1357',
      'setAppLock 2468 1357',
      'unlockApp 2468',
      'lockApp',
    ]);
    expect(await demo.getAppLock()).toMatchObject({ locked: true });
  });

  it('listens for app-lock on the backend and for everything else on the demo', async () => {
    const demo = new MockApi({ now: () => NOW, syncMs: 0 });
    const real = realLock();
    const api = createDemoApi(demo, real.lock);
    let locks = 0;
    let sources = 0;
    const stopLock = api.watch('app-lock', () => locks++);
    const stopSources = api.watch('sources', () => sources++);
    expect(real.calls).toEqual(['watch app-lock']);

    real.fire();
    // A change of the demo's sources is the demo's.
    const [first] = await demo.getSources();
    await api.setSourceEnabled(first!.id, !first!.enabled);
    expect(locks).toBe(1);
    expect(sources).toBeGreaterThan(0);

    stopLock();
    stopSources();
    real.fire();
    expect(locks).toBe(1);
  });
});
