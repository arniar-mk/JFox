// A self-written, do-nothing plugin. It exists only to prove that upstream's plugin
// runner starts and can read a manifest (scripts/check-runner.mjs). It declares one
// reserved ".test" host, makes no request and is never installed anywhere.
// minAppVersion 0.15.0 is deliberate: it is accepted only when the host is given the
// pinned compatibility version (0.16.1) and refused under SourceHost's old default.
Park.register({
  key: 'jfoxtrivial',
  name: 'JFox Trivial',
  version: '0.0.1',
  minAppVersion: '0.15.0',
  type: 'video',
  category: 'other',
  description: 'Fixture for the runner start-up check.',
  homepage: 'https://site.jfox-mock.test/',
  domains: ['site.jfox-mock.test'],
  language: 'ja',
  feeds: [{ key: 'latest', label: 'Latest' }],
  async feed() {
    return { items: [], hasMore: false };
  },
});
