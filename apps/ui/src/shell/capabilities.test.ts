import { describe, expect, it } from 'vitest';
import { NO_CAPABILITIES, offeredDestinations, readCapabilities } from './capabilities';
import { UTILITY_DESTINATIONS } from './destinations';

describe('readCapabilities', () => {
  it('grants what the catalogue says is true, and nothing else', () => {
    const all = { browserSources: true, verificationWindow: true, subtitles: true, subtitleSync: true, phoneAccess: true };
    expect(readCapabilities(all)).toEqual(all);
    expect(readCapabilities({ subtitles: true, phoneAccess: 'yes', extra: true })).toEqual({
      ...NO_CAPABILITIES,
      subtitles: true,
    });
  });

  it('grants nothing for a catalogue that does not say', () => {
    expect(readCapabilities(undefined)).toEqual(NO_CAPABILITIES);
    expect(readCapabilities(null)).toEqual(NO_CAPABILITIES);
    expect(readCapabilities({})).toEqual(NO_CAPABILITIES);
    expect(Object.values(NO_CAPABILITIES).every((granted) => granted === false)).toBe(true);
  });
});

describe('offeredDestinations', () => {
  it('leaves Phone out without phone access', () => {
    const routes = (phoneAccess: boolean) =>
      offeredDestinations(UTILITY_DESTINATIONS, { phoneAccess }).map((destination) => destination.route);
    expect(routes(true)).toEqual(['sources', 'phone', 'settings']);
    expect(routes(false)).toEqual(['sources', 'settings']);
  });
});
