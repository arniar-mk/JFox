// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The plugin of the startup self-test (app/src/self-test.ts). The shell asks upstream's
// sandboxed runner for this manifest to prove that the runner starts from the app's own
// binary. It is only inspected: it is never installed, never listed as a source, makes no
// request and declares only a reserved ".test" host that does not exist.
// minAppVersion 0.15.0 is deliberate: it is accepted only when the host is given the
// pinned compatibility version (0.16.1), not upstream's older built-in default.
Park.register({
  key: 'jfoxselftest',
  name: 'JFox self-test',
  version: '0.0.1',
  minAppVersion: '0.15.0',
  type: 'video',
  category: 'other',
  description: 'Startup self-test of the plugin runner. Not a source.',
  homepage: 'https://selftest.jfox.test/',
  domains: ['selftest.jfox.test'],
  language: 'ja',
  feeds: [{ key: 'latest', label: 'Latest' }],
  async feed() {
    return { items: [], hasMore: false };
  },
});
