import type { Capabilities } from '../data/types';
import type { Destination } from './destinations';

/** What a catalogue that could not be read grants: nothing. */
export const NO_CAPABILITIES: Capabilities = {
  browserSources: false,
  verificationWindow: false,
  subtitles: false,
  subtitleSync: false,
  phoneAccess: false,
};

/**
 * The capabilities a catalogue answer grants. Only `true` grants one; a
 * member that is missing or anything else is off, so a backend that says
 * less than this interface expects is taken at its word.
 */
export function readCapabilities(value: unknown): Capabilities {
  if (typeof value !== 'object' || value === null) return NO_CAPABILITIES;
  const given = value as Partial<Record<keyof Capabilities, unknown>>;
  return {
    browserSources: given.browserSources === true,
    verificationWindow: given.verificationWindow === true,
    subtitles: given.subtitles === true,
    subtitleSync: given.subtitleSync === true,
    phoneAccess: given.phoneAccess === true,
  };
}

/** The destinations this build can offer: Phone only with phone access. */
export function offeredDestinations(
  destinations: readonly Destination[],
  capabilities: Pick<Capabilities, 'phoneAccess'>,
): readonly Destination[] {
  return capabilities.phoneAccess ? destinations : destinations.filter((d) => d.route !== 'phone');
}
