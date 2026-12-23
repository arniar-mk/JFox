import type { Api } from '../api';
import type { PhoneAccess } from '../types';
import type { MockContext } from './context';

type SubtitlesApi = Pick<
  Api,
  | 'searchSubtitles'
  | 'getSubtitlePackage'
  | 'getSubtitleLibrary'
  | 'syncSubtitleLibrary'
  | 'importSubtitles'
  | 'removeImportedSubtitles'
  | 'restoreImportedSubtitles'
>;
type PhoneApi = Pick<
  Api,
  'getPhoneAccess' | 'setPhoneAccessEnabled' | 'approveDevice' | 'declineDevice' | 'removeDevice'
>;

/** Phone access as a build without it reports it (`Capabilities.phoneAccess`): off, nothing paired, nothing to manage. */
const PHONE_ACCESS_OFF: PhoneAccess = {
  canManage: false,
  enabled: false,
  address: null,
  pairingUrl: null,
  devices: [],
};

/**
 * The methods of what this build cannot do (`MockApiOptions.capabilities`),
 * answering as `Capabilities` describes: composed over the working ones, so
 * a missing capability is never simulated. `verifySource` and the browser
 * rule of `installPlugins` are in `system.ts`, next to the sources they read.
 */
export function createUnavailableMock(ctx: MockContext): Partial<Api> {
  const overrides: Partial<Api> = {};
  if (!ctx.capabilities.subtitles) {
    Object.assign(overrides, {
      searchSubtitles: () => ctx.fail('unavailable'),
      // The library holds nothing, which is true: the player goes on without subtitles.
      getSubtitlePackage: () => ctx.reply(null),
      getSubtitleLibrary: () => ctx.fail('unavailable'),
      syncSubtitleLibrary: () => ctx.fail('unavailable'),
      importSubtitles: () => ctx.fail('unavailable'),
      removeImportedSubtitles: () => ctx.fail('unavailable'),
      restoreImportedSubtitles: () => ctx.fail('unavailable'),
    } satisfies SubtitlesApi);
  }
  if (!ctx.capabilities.phoneAccess) {
    Object.assign(overrides, {
      getPhoneAccess: () => ctx.reply(PHONE_ACCESS_OFF),
      setPhoneAccessEnabled: () => ctx.fail('unavailable'),
      approveDevice: () => ctx.fail('unavailable'),
      declineDevice: () => ctx.fail('unavailable'),
      removeDevice: () => ctx.fail('unavailable'),
    } satisfies PhoneApi);
  }
  return overrides;
}
