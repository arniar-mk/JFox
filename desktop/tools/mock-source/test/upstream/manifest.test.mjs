// The mock repository and the mock plugins, checked with upstream's own code at the
// pinned commit: its manifest validator, its repository parser, its preview/install
// logic and its permission delta. The plugin scripts run in upstream's park_runtime.js
// under plain V8 here; the same check inside upstream's QuickJS runner is described in
// README.md ("Manifest inspection in upstream's runner").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { defaultWorkDir, REPOSITORY_URL, UPDATE_PERMISSION_DELTA } from '../../src/index.mjs';
import { startKit } from '../helpers.mjs';
import { APP_VERSION, DEFAULT_APP_VERSION, loadPlugin, loadUpstream } from './upstream.mjs';

const upstream = await loadUpstream();
const skip = upstream.skip ?? false;
let kit;
before(async () => {
  kit = await startKit();
});
after(async () => {
  await kit.mock.close();
  upstream.cleanup?.();
});

const manifestOf = (plugin) => loadPlugin(upstream, plugin.bytes.toString('utf8'), { filename: plugin.file }).manifest;
const capabilities = (manifest) => Object.keys(manifest.capabilities ?? {}).filter((name) => manifest.capabilities[name] === true).sort();

describe('plugin manifests under upstream\'s validator', { skip }, () => {
  test('all eight scripts load in park_runtime.js and pass normalizeRuntimeManifest + validateManifest', () => {
    for (const plugin of kit.mock.repository.files.values()) {
      const manifest = manifestOf(plugin);
      assert.equal(manifest.apiVersion, upstream.contract.sourceContract.apiVersion, plugin.file);
      assert.equal(manifest.key, plugin.key);
      assert.equal(manifest.name, plugin.name);
      assert.equal(manifest.version, plugin.version);
      assert.equal(manifest.minAppVersion, plugin.minAppVersion);
      assert.equal(manifest.description, plugin.description);
      assert.equal(Boolean(manifest.metadataOnly), plugin.metadataOnly);
      assert.equal(upstream.contract.isValidManifest(manifest), true);
      assert.equal(manifest.homepage, 'https://site.jfox-mock.test/');
      for (const domain of manifest.domains) assert.match(domain, /^[a-z0-9-]+\.jfox-mock\.test$/);
      assert.ok(!manifest.domains.includes('other.jfox-mock.test'), 'the undeclared host is never declared');
    }
  });

  test('jfoxmock: auto mode, native media, feeds, search, detail and videos', () => {
    const manifest = manifestOf(kit.mock.repository.plugins.v1);
    assert.deepEqual(manifest.domains, ['site.jfox-mock.test', 'cdn.jfox-mock.test']);
    assert.deepEqual(manifest.network, { mode: 'auto' });
    assert.deepEqual(manifest.media, { mode: 'native', origin: 'https://site.jfox-mock.test', domains: ['cdn2.jfox-mock.test'] });
    assert.deepEqual(capabilities(manifest), ['detail', 'feed', 'search', 'videos']);
    assert.deepEqual(manifest.feeds.map((feed) => feed.key), ['latest', 'html', 'session', 'uaSession', 'redirect5', 'redirect6', 'redirectCross', 'redirectOther', 'otherDirect', 'challenge']);
    assert.equal(manifest.defaultFeed, 'latest');
    assert.equal(manifest.type, 'video');
  });

  test('jfoxmock-browser: browser mode for requests and images, no playback', () => {
    const manifest = manifestOf(kit.mock.repository.plugins.browser);
    assert.deepEqual(manifest.network, { mode: 'browser', origin: 'https://site.jfox-mock.test' });
    assert.deepEqual(manifest.imageNetwork, { mode: 'browser', origin: 'https://site.jfox-mock.test', domains: ['img.jfox-mock.test'] });
    assert.equal(manifest.media, undefined);
    assert.deepEqual(capabilities(manifest), ['detail', 'feed', 'search']);
    assert.equal(manifest.feeds.length, 23);
  });

  test('jfoxmock-gate: declared age gate and a sign-in with a third-party login domain', () => {
    const manifest = manifestOf(kit.mock.repository.plugins.gate);
    assert.equal(manifest.network.mode, 'browser');
    assert.deepEqual(manifest.network.confirmation, {
      selector: '#age-gate', readySelector: '#content', requiredCookies: ['age_ok'], auto: { clickSelector: '#age-yes' }, message: '需要在可见窗口中手动确认年龄（模拟）',
    });
    assert.equal(manifest.account.type, 'cookies');
    assert.equal(manifest.account.loginUrl, 'https://site.jfox-mock.test/account/login');
    assert.equal(manifest.account.cookieUrl, 'https://site.jfox-mock.test/');
    assert.deepEqual(manifest.account.requiredCookies, ['mock_session']);
    // The normaliser drops login domains that fall inside the plugin's own domains;
    // this one must survive, because login.jfox-mock.test is a different host.
    assert.deepEqual(manifest.account.loginDomains, ['login.jfox-mock.test']);
    assert.deepEqual(manifest.domains, ['site.jfox-mock.test']);
    // (account.status exists in the script; it is not one of the contract's capability names.)
    assert.deepEqual(capabilities(manifest), ['detail', 'feed']);
  });

  test('jfoxmock-meta: information only', () => {
    const manifest = manifestOf(kit.mock.repository.plugins.meta);
    assert.equal(manifest.metadataOnly, true);
    assert.deepEqual(capabilities(manifest), ['metadataDetail', 'metadataSearch']);
    assert.deepEqual(manifest.feeds, []);
  });

  test('version boundaries with upstream\'s compatible()', () => {
    const { min015, future, v1 } = kit.mock.repository.plugins;
    assert.equal(upstream.compatible(APP_VERSION, manifestOf(min015).minAppVersion), true);
    assert.equal(upstream.compatible(DEFAULT_APP_VERSION, manifestOf(min015).minAppVersion), false);
    assert.equal(upstream.compatible(APP_VERSION, manifestOf(future).minAppVersion), false);
    assert.equal(upstream.compatible(DEFAULT_APP_VERSION, manifestOf(v1).minAppVersion), true);
  });

  test('the 0.0.2 update has the documented permission delta (upstream\'s permissionChanges)', () => {
    const { v1, v2 } = kit.mock.repository.plugins;
    const delta = upstream.permissionChanges(manifestOf(v1), manifestOf(v2));
    assert.deepEqual(delta, UPDATE_PERMISSION_DELTA);
    const fresh = upstream.permissionChanges(undefined, manifestOf(v1));
    assert.deepEqual(fresh.removed, []);
    for (const expected of ['network:site.jfox-mock.test', 'network:cdn.jfox-mock.test', 'media:cdn2.jfox-mock.test', 'network-mode:auto', 'media-mode:native', 'media-scope:domains', 'videos']) {
      assert.ok(fresh.added.includes(expected), expected);
    }
    const gate = upstream.permissionChanges(undefined, manifestOf(kit.mock.repository.plugins.gate)).added;
    assert.ok(gate.includes('login:login.jfox-mock.test') && gate.includes('account:cookies') && gate.includes('network-mode:browser'));
  });
});

describe('the repository under upstream\'s source-packages.ts', { skip }, () => {
  /** A stand-in for SourceHost with upstream's own rules: inspect, loadManifest, registry. */
  function fakeHost(appVersion) {
    const installed = new Map();
    const host = {
      registry: { get: (key) => installed.get(key), list: () => [...installed.values()] },
      loadManifest(manifest) {
        upstream.contract.validateManifest(manifest);
        if (!upstream.compatible(appVersion, manifest.minAppVersion)) throw Object.assign(new Error('plugin requires newer app'), { code: 'INCOMPATIBLE' });
        return manifest;
      },
      async inspect(file) {
        return host.loadManifest(loadPlugin(upstream, fs.readFileSync(file, 'utf8')).manifest);
      },
      async install(key, _path, manifest, sha256, origin) {
        installed.set(key, { source: key, version: manifest.version, sha256, manifest, origin, enabled: true });
      },
    };
    return host;
  }
  /** Downloads over route P, as upstream's fetchPinnedResource would through the instance proxy. */
  const download = async (url) => {
    const response = await kit.client.get(url);
    return new Response(response.body, { status: response.status, headers: { 'content-type': response.headers['content-type'] } });
  };
  const packagesFor = (appVersion = APP_VERSION) => {
    const dir = path.join(defaultWorkDir(), `packages-${process.pid}-${Math.random().toString(36).slice(2)}`);
    const host = fakeHost(appVersion);
    const packages = new upstream.SourcePackages(host, dir, download);
    return { host, packages, dispose: async () => { await packages.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
  };

  test('parseSourceRepository accepts every entry of index.json', async () => {
    const raw = await kit.client.getJson(REPOSITORY_URL);
    const parsed = upstream.parseSourceRepository(raw);
    assert.deepEqual(parsed.failures, {});
    assert.equal(parsed.entries.length, 7);
    assert.deepEqual(parsed.entries.map((entry) => entry.key), raw.sources.map((entry) => entry.key));
    assert.deepEqual(parsed.entries.filter((entry) => entry.metadataOnly).map((entry) => entry.key), ['jfoxmock-meta']);
  });

  test('preview from the repository shows manifest and permissions; install needs confirmed:true', async () => {
    const { host, packages, dispose } = packagesFor();
    try {
      const preview = await packages.previewRepository(REPOSITORY_URL, 'jfoxmock');
      assert.equal(preview.source, 'jfoxmock');
      assert.equal(preview.version, '0.0.1');
      assert.equal(preview.manifest.key, 'jfoxmock');
      assert.equal(preview.currentVersion, null);
      assert.equal(preview.official, false);
      assert.ok(preview.permissions.added.includes('network:site.jfox-mock.test'));
      const install = { source: 'jfoxmock', candidateId: preview.candidateId, expectedSha256: preview.sha256, expectedVersion: preview.version, expectedCurrentVersion: null };
      await assert.rejects(packages.install({ ...install, confirmed: false }), { code: 'CONFIRM_REQUIRED' });
      assert.equal(host.registry.get('jfoxmock'), undefined);
      const done = await packages.install({ ...install, confirmed: true });
      assert.deepEqual([done.source, done.version, done.status], ['jfoxmock', '0.0.1', 'completed']);
      assert.equal(host.registry.get('jfoxmock').origin.repository, REPOSITORY_URL);
      for (const key of ['jfoxmock-browser', 'jfoxmock-gate', 'jfoxmock-meta']) {
        const other = await packages.previewRepository(REPOSITORY_URL, key);
        assert.equal(other.manifest.key, key);
      }
    } finally {
      await dispose();
    }
  });

  test('refused: the wrong SHA-256, minAppVersion 99.0.0, and 0.15.0 on a host left at its default', async () => {
    const { packages, dispose } = packagesFor();
    try {
      await assert.rejects(packages.previewRepository(REPOSITORY_URL, 'jfoxmock-badsha'), { code: 'INVALID_MANIFEST' });
      await assert.rejects(packages.previewRepository(REPOSITORY_URL, 'jfoxmock-future'), { code: 'INCOMPATIBLE' });
      await assert.rejects(packages.previewRepository(REPOSITORY_URL, 'no-such-plugin'), { code: 'NOT_FOUND' });
      const ok = await packages.previewRepository(REPOSITORY_URL, 'jfoxmock-min015');
      assert.equal(ok.manifest.minAppVersion, '0.15.0');
    } finally {
      await dispose();
    }
    const old = packagesFor(DEFAULT_APP_VERSION);
    try {
      await assert.rejects(old.packages.previewRepository(REPOSITORY_URL, 'jfoxmock-min015'), { code: 'INCOMPATIBLE' });
      assert.equal((await old.packages.previewRepository(REPOSITORY_URL, 'jfoxmock')).version, '0.0.1');
    } finally {
      await old.dispose();
    }
  });

  test('the update check of an installed jfoxmock finds 0.0.2 and its permission delta at stage 2', async () => {
    const own = await startKit();
    const { packages, dispose } = packagesFor();
    // This test talks to its own mock instance.
    const ownDownload = async (url) => {
      const response = await own.client.get(url);
      return new Response(response.body, { status: response.status });
    };
    const ownPackages = new upstream.SourcePackages(packages.host, path.join(defaultWorkDir(), `packages-update-${process.pid}`), ownDownload);
    try {
      const first = await ownPackages.previewRepository(REPOSITORY_URL, 'jfoxmock');
      await ownPackages.install({ source: 'jfoxmock', candidateId: first.candidateId, expectedSha256: first.sha256, expectedVersion: '0.0.1', expectedCurrentVersion: null, confirmed: true });
      const same = await ownPackages.checkSource('jfoxmock');
      assert.deepEqual([same.version, same.currentVersion, same.permissions], ['0.0.1', '0.0.1', { added: [], removed: [] }]);
      await own.mock.control('POST', '/state', { repoStage: 2 });
      const update = await ownPackages.checkSource('jfoxmock');
      assert.deepEqual([update.version, update.currentVersion], ['0.0.2', '0.0.1']);
      assert.deepEqual(update.permissions, UPDATE_PERMISSION_DELTA);
      await ownPackages.install({ source: 'jfoxmock', candidateId: update.candidateId, expectedSha256: update.sha256, expectedVersion: '0.0.2', expectedCurrentVersion: '0.0.1', confirmed: true });
      assert.equal(packages.host.registry.get('jfoxmock').version, '0.0.2');
    } finally {
      await ownPackages.close();
      fs.rmSync(path.join(defaultWorkDir(), `packages-update-${process.pid}`), { recursive: true, force: true });
      await dispose();
      await own.mock.close();
    }
  });
});

describe('the mock\'s refusal pages under upstream\'s detector (source-host/src/challenge.ts)', { skip }, () => {
  const classify = async (url, options, native) => {
    const response = await kit.newClient().get(url, options);
    return upstream.challenge.responseChallenge({ status: response.status, headers: response.headers, body: response.text() }, native);
  };
  const SITE = 'https://site.jfox-mock.test';

  test('case 9 is recognised on the native path and on the browser path', async () => {
    for (const native of [true, false]) {
      assert.equal(await classify(`${SITE}/challenge/list`, {}, native), 'CLOUDFLARE');
      assert.equal(await classify(`${SITE}/challenge/api/list`, {}, native), 'CLOUDFLARE');
      assert.equal(await classify(`${SITE}/gated/list`, {}, native), 'CLOUDFLARE');
    }
    assert.equal(upstream.challenge.challengePage((await kit.newClient().get(`${SITE}/challenge/list`)).text()), true);
  });

  test('cases 13, 14 and 16, the age gate, the session 403 and ordinary pages are not recognised', async () => {
    const own = await startKit();
    try {
      await own.mock.control('POST', '/state', { challengeEnabled: false });
      for (const path of ['/interstitial/a', '/interstitial/b', '/passive/', '/gated/list', '/session/api/list', '/passive/api/list', '/list', '/', '/account/login', '/widget-page', '/escape/all']) {
        for (const native of [true, false]) {
          const response = await own.newClient().get(`${SITE}${path}`);
          const verdict = upstream.challenge.responseChallenge({ status: response.status, headers: response.headers, body: response.text() }, native);
          assert.equal(verdict, undefined, `${path} (native ${native}) is classified as ${verdict}`);
        }
      }
    } finally {
      await own.mock.close();
    }
  });
});
