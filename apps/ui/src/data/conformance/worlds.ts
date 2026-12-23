import type { Capabilities, NameGroup } from '../types';
import { NAME_GROUPS } from '../fixtures/names';
import { SAMPLE_REPOSITORIES } from '../fixtures/system';
import { MockApi, type MockApiOptions } from '../mockApi';
import type { ConformanceWorld } from './suite';

export type { ConformanceWorld };

/** The mock's clock in the suite: a fixed evening, so waits and dates do not depend on when it runs. */
const NOW = new Date(2026, 11, 13, 22, 0).getTime();

const every = (value: boolean): Capabilities => ({
  browserSources: value,
  verificationWindow: value,
  subtitles: value,
  subtitleSync: value,
  phoneAccess: value,
});

/** The demo's groups name nobody with a new release: with one for somebody who has. */
const NAMES: readonly NameGroup[] = [...NAME_GROUPS, { kind: 'person', names: ['演员戊', '佐藤'] }];

function mockWorld(name: string, options: MockApiOptions): ConformanceWorld {
  const api = new MockApi({ now: () => NOW, syncMs: 0, sources: 'none', ...options });
  if (options.names) api.learnNames(NAMES);
  return {
    name,
    api,
    repository: SAMPLE_REPOSITORIES.found,
    unreachableRepository: SAMPLE_REPOSITORIES.offline,
    playable: { code: 'JFX-204', typed: 'jfx00204' },
    chart: options.chart !== false,
    names: options.names === true,
    // The demo's stand-in for the site's human check.
    verification: {
      require: async () => api.setChallenge(true),
      clear: async () => api.setChallenge(false),
    },
  };
}

/**
 * The worlds the suite runs in under vitest, each made fresh: `mock`, the
 * demo with every capability, `mock-imports`, a subtitle library without a
 * central one to sync with, `mock-m8`, the demo as the M8 backend reports
 * itself (no capability, no weekly chart), and `mock-names`, the demo with
 * several names for some people and things.
 */
export const MOCK_WORLDS: ReadonlyArray<{ readonly name: string; create(): ConformanceWorld }> = [
  { name: 'mock', create: () => mockWorld('mock', { capabilities: every(true) }) },
  {
    name: 'mock-imports',
    create: () => mockWorld('mock-imports', { capabilities: { ...every(true), subtitleSync: false } }),
  },
  { name: 'mock-m8', create: () => mockWorld('mock-m8', { capabilities: every(false), chart: false }) },
  { name: 'mock-names', create: () => mockWorld('mock-names', { capabilities: every(true), names: true }) },
];
