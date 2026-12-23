import type { MockApiOptions } from '../data/mockApi';
import type { Capabilities } from '../data/types';
import type { PreviewSwitch } from './preview';

/** What the desktop backend of M8 can do: none of the capabilities that later milestones bring. */
export const M8_CAPABILITIES: Capabilities = {
  browserSources: false,
  verificationWindow: false,
  subtitles: false,
  subtitleSync: false,
  phoneAccess: false,
};

export interface MockSetup {
  /** Who this client is, as the mock decides it (`isLocalClient`) unless a preview says. */
  readonly client: 'computer' | 'phone';
  /** The desktop shell's version, if any: plugins check it. */
  readonly appVersion?: string;
  /** Where the mock keeps what the user changes; `null` keeps it in memory. */
  readonly storage: MockApiOptions['storage'];
  readonly storageKey?: string;
  /** The playback demo's passcode for `?lock=`. */
  readonly previewPasscode: string;
}

/**
 * MockApi's options for the preview switches in effect (none: the demo as
 * it is). A preview always runs in memory: pass `storage: null` with any.
 */
export function mockOptions(preview: Partial<Record<PreviewSwitch, string>>, setup: MockSetup): MockApiOptions {
  const m8 = preview.backend === 'm8';
  return {
    kinds: preview.kinds === 'all' ? ['live-action', 'animation'] : undefined,
    appLock: preview.lock ? { passcode: setup.previewPasscode, locked: preview.lock === '1' } : undefined,
    hold: preview.latency === 'hold',
    latencyMs: preview.latency && preview.latency !== 'hold' ? Number(preview.latency) : undefined,
    // A new installation has no sources (the real app ships with none); the demo viewer, who plays titles, has five.
    sources:
      preview.sources === 'none' || preview.sources === 'fresh'
        ? 'none'
        : preview.sources === 'error' ||
            preview.sources === 'down' ||
            preview.sources === 'unsupported' ||
            preview.sources === 'off' ||
            preview.sources === 'removed'
          ? preview.sources
          : 'demo',
    challenge: preview.sources === 'verify' || undefined,
    catalogue: preview.catalogue as MockApiOptions['catalogue'],
    names: preview.names === 'several' || undefined,
    // `?sync=none`: no central library, as the app is today; the library holds what was imported.
    capabilities: m8 ? M8_CAPABILITIES : preview.sync === 'none' ? { subtitleSync: false } : undefined,
    chart: m8 ? false : undefined,
    library:
      preview.sync === 'failed'
        ? 'failing'
        : preview.sync === 'none'
          ? undefined
          : (preview.sync as MockApiOptions['library']),
    phone: preview.phone as MockApiOptions['phone'],
    client: preview.client ? (preview.client as 'computer' | 'phone') : setup.client,
    appVersion: setup.appVersion || undefined,
    newerVersion: preview.update === 'available' ? '9.0.0' : undefined,
    storage: setup.storage,
    storageKey: setup.storageKey,
  };
}
