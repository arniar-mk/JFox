import type { Api } from '../api';
import { PHONE_ADDRESS, REPOSITORIES, type PluginFixture } from '../fixtures/system';
import type { AppLockStatus, AppUpdate, NetworkConfig, PhoneAccess, PluginPreview, PluginState, Source } from '../types';
import type { MockContext } from './context';

type SourcesApi = Pick<
  Api,
  | 'getSources'
  | 'setSourceEnabled'
  | 'inspectRepository'
  | 'installPlugins'
  | 'removeSource'
  | 'checkSource'
  | 'verifySource'
>;
type PhoneApi = Pick<
  Api,
  'getPhoneAccess' | 'setPhoneAccessEnabled' | 'approveDevice' | 'declineDevice' | 'removeDevice'
>;
type LockApi = Pick<Api, 'getAppLock' | 'verifyAppLock' | 'setAppLock' | 'unlockApp' | 'lockApp'>;
type NetworkApi = Pick<Api, 'getNetworkConfig' | 'setNetworkConfig' | 'restartApp'>;
type UpdateApi = Pick<Api, 'getUpdate' | 'checkUpdate' | 'setUpdateChecks'>;

/** `1.10.0` > `1.9.2`. Missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** The longest repository address the backend accepts. */
const MAX_ADDRESS = 2048;

/** A repository address as the backend takes it: https, without credentials, port or fragment. */
function acceptedAddress(address: string): boolean {
  if (address.length > MAX_ADDRESS || address.includes('#') || /\s/.test(address)) return false;
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}
/** The address of one plugin of a repository, as a source records where it came from. */
const pluginAddress = (repository: string, id: string) => `${repository}#${id}`;

/** The sources and the switch that stands in for a site's human check (`MockApi.setChallenge`). */
export type SourcesMock = SourcesApi & { setChallenge(on: boolean): void };

export function createSourcesMock(ctx: MockContext): SourcesMock {
  const { state } = ctx;
  const stamp = () => new Date(ctx.now()).toISOString();
  const appVersion = ctx.options.appVersion ?? '0.1.0';
  /*
   * The version of JFox a plugin or a repository needs. The desktop backend
   * of M8 (every capability off) names none: a plugin's compatibility
   * version is not a JFox version.
   */
  const versionsNamed = Object.values(ctx.capabilities).some(Boolean);
  const required = (version: string | null | undefined) => (versionsNamed ? (version ?? null) : null);
  const changed = () => {
    ctx.save();
    ctx.emit('sources');
  };

  /**
   * The one check a source gets when it is installed or updated, as the
   * backend makes it: a video source's front page answers (or, while the
   * sites ask for their check, asks for it); a metadata source has nothing
   * it knows to ask its site for yet, so it stays unchecked.
   */
  const lookedAt = (source: Source): Source => {
    if (source.role !== 'video' || !source.enabled) return source;
    if (!state.challenge) return { ...source, health: 'ok', problem: null, checkedAt: stamp() };
    state.challenged.add(source.id);
    return { ...source, health: 'needs-verification', problem: null, checkedAt: stamp() };
  };

  const update = (id: string, change: (source: Source) => Source): Promise<Source> => {
    const current = state.sources.find((s) => s.id === id);
    if (!current) return ctx.fail('not-found');
    const next = change(current);
    state.sources = state.sources.map((s) => (s.id === id ? next : s));
    changed();
    return ctx.reply(next);
  };

  /** The source a repository's plugin is installed as: one added from there, or the built-in one with its id. */
  const installedAs = (address: string, plugin: PluginFixture): Source | undefined =>
    state.sources.find(
      (s) => s.address === pluginAddress(address, plugin.id) || (s.address === null && s.id === plugin.id),
    );

  const stateOf = (plugin: PluginFixture, installed: Source | undefined): PluginState => {
    if (plugin.rejection) return 'rejected';
    if (installed && compareVersions(plugin.version, installed.version ?? '0') <= 0) return 'installed';
    if (plugin.requires !== null && compareVersions(plugin.requires, appVersion) > 0) return 'incompatible';
    return installed ? 'update' : 'new';
  };

  const previewOf = (address: string): PluginPreview[] | null => {
    const repository = REPOSITORIES[address];
    if (!repository?.plugins) return null;
    return repository.plugins.map((plugin) => {
      const installed = installedAs(address, plugin);
      const pluginState = stateOf(plugin, installed);
      return {
        id: plugin.id,
        name: plugin.name,
        role: plugin.role,
        version: plugin.version,
        provides: plugin.provides,
        hosts: plugin.hosts,
        permissions: plugin.permissions,
        requires: pluginState === 'incompatible' ? required(plugin.requires) : null,
        state: pluginState,
        current: pluginState === 'update' || pluginState === 'installed' ? (installed?.version ?? null) : null,
        added: pluginState === 'update' ? (plugin.added ?? { hosts: [], permissions: [] }) : null,
        rejection: pluginState === 'rejected' ? (plugin.rejection ?? null) : null,
      };
    });
  };

  return {
    getSources: () => ctx.reply([...state.sources]),

    // Switching checks nothing: the source keeps what its last check found, and when.
    setSourceEnabled: (id, enabled) => update(id, (source) => ({ ...source, enabled })),

    async inspectRepository(address) {
      const trimmed = address.trim();
      if (!acceptedAddress(trimmed)) return ctx.fail('invalid');
      await ctx.wait(400);
      const repository = REPOSITORIES[trimmed];
      if (!repository) return ctx.reply({ status: 'problem', problem: 'unreachable', requires: null } as const);
      if (repository.problem)
        return ctx.reply({ status: 'problem', problem: repository.problem, requires: null } as const);
      if (repository.requires && compareVersions(repository.requires, appVersion) > 0) {
        return ctx.reply({
          status: 'problem',
          problem: 'incompatible',
          requires: required(repository.requires),
        } as const);
      }
      const plugins = previewOf(trimmed) ?? [];
      if (plugins.length === 0) return ctx.reply({ status: 'problem', problem: 'empty', requires: null } as const);
      if (plugins.every((plugin) => plugin.state === 'installed')) {
        return ctx.reply({ status: 'problem', problem: 'installed', requires: null } as const);
      }
      return ctx.reply({ status: 'ok', repository: { address: trimmed, plugins } } as const);
    },

    async installPlugins(address, pluginIds) {
      const trimmed = address.trim();
      const plugins = previewOf(trimmed) ?? [];
      const wanted = plugins.filter((plugin) => pluginIds.includes(plugin.id));
      // All or nothing: one that cannot be installed stops the whole request, before anything changes.
      if (
        wanted.length === 0 ||
        wanted.length !== new Set(pluginIds).size ||
        wanted.length !== pluginIds.length ||
        wanted.some((plugin) => plugin.state !== 'new' && plugin.state !== 'update') ||
        // A plugin that loads its site in a browser page could not work in a build without it.
        (!ctx.capabilities.browserSources && wanted.some((plugin) => plugin.permissions.includes('browser')))
      ) {
        return ctx.fail('invalid');
      }
      await ctx.wait(600);
      const done: Source[] = [];
      for (const plugin of wanted) {
        const fixture = REPOSITORIES[trimmed]?.plugins?.find((p) => p.id === plugin.id);
        const installed = fixture && installedAs(trimmed, fixture);
        if (plugin.state === 'update' && installed) {
          const next = lookedAt({ ...installed, version: plugin.version, address: pluginAddress(trimmed, plugin.id) });
          state.sources = state.sources.map((s) => (s.id === installed.id ? next : s));
          done.push(next);
        } else {
          const added = lookedAt({
            id: `${plugin.id}@${trimmed}`,
            name: plugin.name,
            role: plugin.role,
            enabled: true,
            health: 'unknown',
            checkedAt: null,
            provides: plugin.provides,
            address: pluginAddress(trimmed, plugin.id),
            version: plugin.version,
            problem: null,
          });
          state.sources = [...state.sources, added];
          done.push(added);
        }
      }
      // What the sources hold is now known, and stays nameable after they go.
      state.indexed = true;
      changed();
      return ctx.reply(done);
    },

    removeSource(id) {
      if (!state.sources.some((s) => s.id === id)) return ctx.fail('not-found');
      state.sources = state.sources.filter((s) => s.id !== id);
      state.challenged.delete(id);
      changed();
      return ctx.reply(undefined);
    },

    async checkSource(id) {
      if (!state.sources.some((s) => s.id === id)) return ctx.fail('not-found');
      await ctx.wait(500);
      // The demo has no network: a check finds what the last one found, and says when. While the
      // sites ask for verification an enabled source finds that; once they stop, a source the
      // challenge marked is fine again. A source this build cannot load stays as it is.
      return update(id, (source) => {
        const checked = { ...source, checkedAt: stamp() };
        if (!source.enabled || source.problem === 'unsupported') return checked;
        if (state.challenge) {
          state.challenged.add(id);
          return { ...checked, health: 'needs-verification', problem: null };
        }
        if (state.challenged.delete(id)) return { ...checked, health: 'ok', problem: null };
        // A video source nobody has looked at yet: its front page answers.
        if (source.role === 'video' && source.health === 'unknown') return { ...checked, health: 'ok', problem: null };
        return checked;
      });
    },

    verifySource(id) {
      if (!ctx.capabilities.verificationWindow) {
        return state.sources.some((s) => s.id === id) ? ctx.fail('unavailable') : ctx.fail('not-found');
      }
      return update(id, (source) => ({ ...source, health: 'ok', problem: null, checkedAt: stamp() }));
    },

    setChallenge(on) {
      state.challenge = on;
    },
  };
}

/**
 * Marks the sources a request asked while the sites asked for verification
 * (`needs-verification`), as the backend records what a source answered.
 * Tells watchers when a health changed.
 */
export function markChallenged(ctx: MockContext, ids: readonly string[]): void {
  let changed = false;
  ctx.state.sources = ctx.state.sources.map((source) => {
    if (!ids.includes(source.id)) return source;
    ctx.state.challenged.add(source.id);
    if (source.health === 'needs-verification' && source.problem === null) return source;
    changed = true;
    return { ...source, health: 'needs-verification', problem: null, checkedAt: new Date(ctx.now()).toISOString() };
  });
  if (!changed) return;
  ctx.save();
  ctx.emit('sources');
}

export function createPhoneMock(ctx: MockContext): PhoneApi {
  const { state } = ctx;
  const offline = ctx.options.phone === 'offline';
  const canManage = (ctx.options.client ?? 'computer') === 'computer';
  const access = (): PhoneAccess => ({
    canManage,
    enabled: state.phoneEnabled,
    address: state.phoneEnabled && !offline ? PHONE_ADDRESS : null,
    pairingUrl: state.phoneEnabled ? `${PHONE_ADDRESS}/#/?pair=demo` : null,
    devices: [...state.devices],
  });
  const changed = () => {
    ctx.save();
    ctx.emit('phone-access');
    return ctx.reply(access());
  };
  // A paired phone may look, not manage: the backend refuses these calls from it.
  const managing = (id?: string): Promise<never> | null => {
    if (!canManage) return ctx.fail('invalid');
    if (id !== undefined && !state.devices.some((d) => d.id === id)) return ctx.fail('not-found');
    return null;
  };

  return {
    getPhoneAccess: () => ctx.reply(access()),

    setPhoneAccessEnabled(enabled) {
      const refused = managing();
      if (refused) return refused;
      state.phoneEnabled = enabled;
      // A request to pair does not outlive the access it was made to.
      if (!enabled) state.devices = state.devices.filter((d) => d.state === 'paired');
      return changed();
    },

    approveDevice(id) {
      const refused = managing(id);
      if (refused) return refused;
      state.devices = state.devices.map((d) =>
        d.id === id ? { ...d, state: 'paired', lastSeenAt: new Date(ctx.now()).toISOString(), requestedAt: null } : d,
      );
      return changed();
    },

    declineDevice(id) {
      const refused = managing(id);
      if (refused) return refused;
      if (!state.devices.some((d) => d.id === id && d.state === 'pending')) return ctx.fail('invalid');
      state.devices = state.devices.filter((d) => d.id !== id);
      return changed();
    },

    removeDevice(id) {
      const refused = managing(id);
      if (refused) return refused;
      state.devices = state.devices.filter((d) => d.id !== id);
      return changed();
    },
  };
}

/** Wrong passcodes in a row that are checked without a wait. */
export const LOCK_FREE_TRIES = 5;
/** The waits after the fifth wrong passcode, the sixth, the seventh, and every one after. */
export const LOCK_WAITS_MS = [30_000, 60_000, 5 * 60_000, 15 * 60_000] as const;

/** How long the backend waits after `failures` wrong passcodes in a row, ms. */
export function lockWaitAfter(failures: number): number {
  if (failures < LOCK_FREE_TRIES) return 0;
  return LOCK_WAITS_MS[Math.min(failures - LOCK_FREE_TRIES, LOCK_WAITS_MS.length - 1)]!;
}

/**
 * The passcode stays with the mock (as it will with the backend: never in
 * web storage the interface reads). With `storage` it survives a reload,
 * and then the app starts locked. Wrong passcodes are throttled the way
 * `Api` describes, wherever they are tried.
 */
export function createLockMock(ctx: MockContext): LockApi {
  const { state } = ctx;
  const waitLeft = () => Math.max(0, state.lockWaitUntil - ctx.now());
  const status = (): AppLockStatus => ({
    enabled: state.passcode !== null,
    locked: state.passcode !== null && state.locked,
    length: state.passcode?.length ?? 0,
    biometrics: false,
    retryAfterMs: state.passcode !== null ? waitLeft() : 0,
  });
  const changed = () => {
    ctx.save();
    ctx.emit('app-lock');
    return ctx.replyNow(status());
  };
  /** Checks a passcode against the one in force and counts the result. */
  const check = (passcode: string): boolean => {
    const right = state.passcode !== null && passcode === state.passcode;
    if (right) {
      state.lockFailures = 0;
      state.lockWaitUntil = 0;
    } else {
      state.lockFailures += 1;
      const wait = lockWaitAfter(state.lockFailures);
      if (wait > 0) state.lockWaitUntil = ctx.now() + wait;
    }
    ctx.save();
    if (!right && waitLeft() > 0) ctx.emit('app-lock');
    return right;
  };
  const throttled = () => ctx.fail('throttled', { retryAfterMs: waitLeft() });

  return {
    getAppLock: () => ctx.replyNow(status()),

    verifyAppLock(passcode) {
      if (waitLeft() > 0) return throttled();
      return ctx.reply(check(passcode));
    },

    setAppLock(passcode, current) {
      if (state.passcode !== null) {
        if (waitLeft() > 0) return throttled();
        if (!check(current ?? '')) return ctx.fail('invalid');
      }
      if (passcode !== null && !/^\d{4,8}$/.test(passcode)) return ctx.fail('invalid');
      state.passcode = passcode;
      state.locked = false;
      state.lockFailures = 0;
      state.lockWaitUntil = 0;
      return changed();
    },

    unlockApp(passcode) {
      // During a wait nothing is checked.
      if (state.passcode === null || waitLeft() > 0 || !check(passcode)) return ctx.replyNow(status());
      state.locked = false;
      ctx.emit('app-lock');
      return ctx.replyNow(status());
    },

    lockApp() {
      if (state.passcode === null) return ctx.replyNow(status());
      state.locked = true;
      ctx.emit('app-lock');
      return ctx.replyNow(status());
    },
  };
}

export function createNetworkMock(ctx: MockContext): NetworkApi {
  let proxyUrl: string | null = null;
  const snapshot = (): NetworkConfig => ({
    proxyUrl,
    activeProxyUrl: null,
    restartRequired: proxyUrl !== null,
    canRestart: false,
  });
  return {
    getNetworkConfig: () => ctx.replyNow(snapshot()),
    setNetworkConfig: (next) => {
      const trimmed = next === null ? null : next.trim();
      proxyUrl = trimmed ? trimmed : null;
      return ctx.replyNow(snapshot());
    },
    restartApp: () => ctx.replyNow(false),
  };
}

export function createUpdateMock(ctx: MockContext): UpdateApi {
  const { newerVersion, appVersion } = ctx.options;
  let automatic = true;
  let checkedAt: string | null = newerVersion ? new Date(ctx.now()).toISOString() : null;
  const snapshot = (): AppUpdate => ({
    current: appVersion ?? '0.1.0',
    latest: newerVersion
      ? {
          version: newerVersion,
          url: `https://github.com/arniar-mk/JFox/releases/tag/v${newerVersion}`,
          publishedAt: new Date(ctx.now()).toISOString(),
        }
      : null,
    checkedAt,
    automatic,
  });
  return {
    getUpdate: () => ctx.replyNow(snapshot()),
    checkUpdate: () => {
      checkedAt = new Date(ctx.now()).toISOString();
      return ctx.reply(snapshot());
    },
    setUpdateChecks: (next) => {
      automatic = next;
      return ctx.replyNow(snapshot());
    },
  };
}
