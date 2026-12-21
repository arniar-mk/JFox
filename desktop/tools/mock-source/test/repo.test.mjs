// The plugin repository and the mock plugins, checked without upstream's code. The
// rules asserted here are the ones upstream's host applies when it reads a repository
// (clients/web/apps/api/src/source-packages.ts at commit 5b382d3); the checks that run
// upstream's own validator are in test/upstream/.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { defaultWorkDir, exportRepository, OTHER_REPOSITORY_URL, PACKAGE_ROOT, REPOSITORY_URL, UPDATE_PERMISSION_DELTA } from '../src/index.mjs';
import { REPO, sha256, startKit } from './helpers.mjs';

let kit;
before(async () => {
  kit = await startKit();
});
after(async () => {
  await kit.mock.close();
});

const RELEASE = /^\d+\.\d+\.\d+$/;
const KEY = /^[A-Za-z0-9_-]{1,100}$/;
/** upstream: source-host/src/index.ts, compatible() */
function compatible(actual, required) {
  const a = actual.split(/[.-]/).slice(0, 3).map(Number);
  const r = required.split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] > r[i]) return true;
    if (a[i] < r[i]) return false;
  }
  return true;
}
const scriptField = (source, name) => new RegExp(`^  ${name}: '([^']*)',$`, 'm').exec(source)?.[1];
const index = async (client = kit.client) => {
  const response = await client.get(REPOSITORY_URL);
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^application\/json/);
  return response.json();
};

describe('repository index', () => {
  test('index.json has the shape upstream parses: apiVersion 2 and well-formed entries', async () => {
    const repo = await index();
    assert.equal(repo.apiVersion, 2);
    assert.equal(typeof repo.name, 'string');
    assert.ok(Array.isArray(repo.sources) && repo.sources.length === 7);
    const keys = repo.sources.map((entry) => entry.key);
    assert.equal(new Set(keys).size, keys.length, 'a key that appears twice would remove both entries');
    assert.deepEqual(keys, ['jfoxmock', 'jfoxmock-browser', 'jfoxmock-gate', 'jfoxmock-meta', 'jfoxmock-min015', 'jfoxmock-future', 'jfoxmock-badsha']);
    for (const entry of repo.sources) {
      assert.match(entry.key, KEY);
      assert.notEqual(entry.key, '_app');
      assert.ok(typeof entry.name === 'string' && entry.name.trim() && entry.name.length <= 256);
      assert.match(entry.version, RELEASE);
      assert.match(entry.minAppVersion, RELEASE);
      assert.match(entry.sha256, /^[a-f0-9]{64}$/);
      assert.equal(entry.apiVersion, 2);
      const url = new URL(entry.url);
      assert.deepEqual([url.protocol, url.hostname, url.port, url.username, url.password, url.hash], ['https:', 'repo.jfox-mock.test', '', '', '', '']);
      assert.ok(entry.url.length <= 8192);
      for (const flag of ['rankingOnly', 'reverseSearchOnly', 'metadataOnly']) assert.ok(entry[flag] === undefined || typeof entry[flag] === 'boolean');
    }
    assert.deepEqual(repo.sources.filter((entry) => entry.metadataOnly).map((entry) => entry.key), ['jfoxmock-meta']);
  });

  test('each script is served byte for byte with the digest the index lists, except the wrong-hash entry', async () => {
    const repo = await index();
    for (const entry of repo.sources) {
      const response = await kit.client.get(entry.url);
      assert.equal(response.status, 200, entry.key);
      assert.match(response.headers['content-type'], /^text\/javascript; charset=utf-8$/);
      assert.equal(response.headers['content-encoding'], undefined);
      const source = new TextDecoder('utf-8', { fatal: true }).decode(response.body);
      assert.ok(response.body.length < 8 * 1024 * 1024);
      if (entry.key === 'jfoxmock-badsha') {
        assert.notEqual(sha256(response.body), entry.sha256, 'the index lies about this one on purpose');
      } else {
        assert.equal(sha256(response.body), entry.sha256, entry.key);
      }
      // What the index says must be what the script registers.
      assert.equal(scriptField(source, 'key'), entry.key);
      assert.equal(scriptField(source, 'name'), entry.name);
      assert.equal(scriptField(source, 'version'), entry.version);
      assert.equal(scriptField(source, 'minAppVersion'), entry.minAppVersion);
      assert.equal(/^  metadataOnly: true,$/m.test(source), entry.metadataOnly === true);
      assert.equal((source.match(/Park\.register\(/g) ?? []).length, 1);
    }
    assert.equal((await kit.client.get(`${REPO}/plugins/nope.js`)).status, 404);
  });

  test('the boundary entries: 0.15.0 installs on 0.16.1 only, 99.0.0 nowhere', async () => {
    const byKey = Object.fromEntries((await index()).sources.map((entry) => [entry.key, entry]));
    assert.equal(byKey['jfoxmock-min015'].minAppVersion, '0.15.0');
    assert.equal(compatible('0.16.1', '0.15.0'), true, 'the version JFox passes to the host');
    assert.equal(compatible('0.14.8', '0.15.0'), false, 'the host\'s built-in default would refuse it');
    assert.equal(byKey['jfoxmock-future'].minAppVersion, '99.0.0');
    assert.equal(compatible('0.16.1', '99.0.0'), false);
    for (const key of ['jfoxmock', 'jfoxmock-browser', 'jfoxmock-gate', 'jfoxmock-meta', 'jfoxmock-badsha']) {
      assert.equal(compatible('0.14.8', byKey[key].minAppVersion), true, key);
    }
  });

  test('stage 2 offers jfoxmock 0.0.2 at the same address: one more domain and another network mode', async () => {
    const own = await startKit();
    try {
      const before = (await index(own.client)).sources[0];
      assert.deepEqual([before.key, before.version], ['jfoxmock', '0.0.1']);
      await own.mock.control('POST', '/state', { repoStage: 2 });
      const repo = await index(own.client);
      const next = repo.sources[0];
      assert.deepEqual([next.key, next.version, next.minAppVersion], ['jfoxmock', '0.0.2', '0.14.0']);
      assert.notEqual(next.sha256, before.sha256);
      assert.notEqual(next.url, before.url);
      assert.deepEqual(repo.sources.slice(1).map((e) => e.version), ['0.0.1', '0.0.1', '0.0.1', '0.0.1', '0.0.1', '0.0.1']);
      const oldSource = (await own.client.get(before.url)).text();
      const newBytes = (await own.client.get(next.url)).body;
      assert.equal(sha256(newBytes), next.sha256);
      // Exactly three lines differ.
      const oldLines = oldSource.split('\n');
      const newLines = newBytes.toString('utf8').split('\n');
      assert.equal(newLines.length, oldLines.length);
      const changed = newLines.map((line, i) => [oldLines[i], line]).filter(([a, b]) => a !== b);
      assert.deepEqual(changed, [
        ["  version: '0.0.1',", "  version: '0.0.2',"],
        ["  domains: ['site.jfox-mock.test', 'cdn.jfox-mock.test'],", "  domains: ['site.jfox-mock.test', 'cdn.jfox-mock.test', 'img.jfox-mock.test'],"],
        ["  network: {mode: 'auto'},", "  network: {mode: 'browser', origin: 'https://site.jfox-mock.test'},"],
      ]);
      assert.deepEqual(UPDATE_PERMISSION_DELTA, { added: ['network-mode:browser', 'network:img.jfox-mock.test'], removed: ['network-mode:auto'] });
      // The old script stays available at its own address.
      assert.equal((await own.client.get(before.url)).status, 200);
    } finally {
      await own.mock.close();
    }
  });

  test('stage 3 offers two plain updates: jfoxmock 0.0.3 and jfoxmock-meta 0.0.2, each one line changed', async () => {
    const own = await startKit();
    try {
      const before = (await index(own.client)).sources;
      await own.mock.control('POST', '/state', { repoStage: 3 });
      const after = (await index(own.client)).sources;
      assert.deepEqual(after.map((entry) => [entry.key, entry.version]), [
        ['jfoxmock', '0.0.3'],
        ['jfoxmock-browser', '0.0.1'],
        ['jfoxmock-gate', '0.0.1'],
        ['jfoxmock-meta', '0.0.2'],
        ['jfoxmock-min015', '0.0.1'],
        ['jfoxmock-future', '0.0.1'],
        ['jfoxmock-badsha', '0.0.1'],
      ]);
      for (const at of [0, 3]) {
        const oldLines = (await own.client.get(before[at].url)).text().split('\n');
        const bytes = (await own.client.get(after[at].url)).body;
        assert.equal(sha256(bytes), after[at].sha256);
        const changed = bytes.toString('utf8').split('\n').map((line, i) => [oldLines[i], line]).filter(([a, b]) => a !== b);
        assert.deepEqual(changed, [["  version: '0.0.1',", `  version: '${after[at].version}',`]]);
        assert.equal(after[at].metadataOnly, before[at].metadataOnly);
      }
    } finally {
      await own.mock.close();
    }
  });

  test('the other repository lists its own jfoxmock build and one entry upstream refuses', async () => {
    const response = await kit.client.get(OTHER_REPOSITORY_URL);
    assert.equal(response.status, 200);
    const repo = response.json();
    assert.equal(repo.apiVersion, 2);
    const [own, broken] = repo.sources;
    const main = (await index()).sources[0];
    assert.deepEqual([own.key, own.version], [main.key, main.version]);
    assert.notEqual(own.sha256, main.sha256, 'other bytes');
    const bytes = (await kit.client.get(own.url)).body;
    assert.equal(sha256(bytes), own.sha256);
    assert.match(bytes.toString('utf8'), /^  description: 'JFox 模拟站点：另一个仓库的构建',$/m);
    // Upstream's parser refuses an entry whose version is not x.y.z (INVALID_ENTRY).
    assert.equal(broken.key, 'jfoxmock-broken');
    assert.doesNotMatch(broken.version, RELEASE);
  });

  test('export-repo writes the same bytes the mock serves', async () => {
    const out = path.join(defaultWorkDir(), `export-test-${process.pid}`);
    try {
      exportRepository(path.join(PACKAGE_ROOT, 'plugins'), out);
      const repo = await index();
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')), repo);
      for (const entry of repo.sources) {
        const file = path.join(out, 'plugins', path.basename(new URL(entry.url).pathname));
        assert.deepEqual(fs.readFileSync(file), (await kit.client.get(entry.url)).body, entry.key);
      }
      const stage2 = JSON.parse(fs.readFileSync(path.join(out, 'index.stage2.json'), 'utf8'));
      assert.equal(stage2.sources[0].version, '0.0.2');
      assert.ok(fs.existsSync(path.join(out, 'plugins', 'jfoxmock-0.0.2.js')));
      const stage3 = JSON.parse(fs.readFileSync(path.join(out, 'index.stage3.json'), 'utf8'));
      assert.deepEqual([stage3.sources[0].version, stage3.sources[3].version], ['0.0.3', '0.0.2']);
      for (const file of ['jfoxmock-0.0.3.js', 'jfoxmock-meta-0.0.2.js', 'jfoxmock-0.0.1-other.js']) assert.ok(fs.existsSync(path.join(out, 'plugins', file)), file);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'other', 'index.json'), 'utf8')), (await kit.client.get(OTHER_REPOSITORY_URL)).json());
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});

// --- what the plugins and this kit may and may not contain --------------------------------

const textFiles = (dir, extensions) => {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // "._name" sidecars of exFAT volumes are binary and are not part of the kit.
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...textFiles(full, extensions));
    else if (extensions.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
};
const relative = (file) => path.relative(PACKAGE_ROOT, file);

describe('boundaries of the kit', () => {
  const RESERVED = /(^|\.)(test|example|invalid|localhost)$|^example\.(com|org|net)$|^127\.0\.0\.1$|^192\.0\.2\.\d+$/;
  const hostsIn = (text) => [
    ...[...text.matchAll(/\b(?:https?|wss?|stun):\/?\/?([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g)].map((m) => m[1].toLowerCase()),
    ...[...text.matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|net|org|io|tv|xxx|cc|me|co|app|dev))\b/g)].map((m) => m[1].toLowerCase()),
  ];

  test('the plugins name no host outside jfox-mock.test', () => {
    const files = textFiles(path.join(PACKAGE_ROOT, 'plugins'), ['.js']);
    assert.equal(files.length, 7);
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      const hosts = hostsIn(source);
      assert.ok(hosts.length >= 1, relative(file));
      for (const host of hosts) assert.ok(host.endsWith('.jfox-mock.test'), `${relative(file)} names ${host}`);
      assert.doesNotMatch(source, /\b(?:\d{1,3}\.){3}\d{1,3}\b/, `${relative(file)} names an IP address`);
    }
  });

  test('no file of the kit names a host outside the reserved test names', () => {
    const files = [
      ...textFiles(path.join(PACKAGE_ROOT, 'src'), ['.mjs']),
      ...textFiles(path.join(PACKAGE_ROOT, 'bin'), ['.mjs']),
      ...textFiles(path.join(PACKAGE_ROOT, 'scripts'), ['.mjs']),
      ...textFiles(path.join(PACKAGE_ROOT, 'test'), ['.mjs']),
      path.join(PACKAGE_ROOT, 'README.md'),
    ].filter((file) => fs.existsSync(file));
    assert.ok(files.length > 20);
    for (const file of files) {
      for (const host of hostsIn(fs.readFileSync(file, 'utf8'))) {
        assert.ok(host.endsWith('.jfox-mock.test') || host === 'jfox-mock.test' || RESERVED.test(host), `${relative(file)} names ${host}`);
      }
    }
  });

  test('nothing in the kit sends input into a page or hides automation', () => {
    // Built from pieces so that this file does not contain the words it looks for.
    const forbidden = [
      ['send', 'InputEvent'], ['Input.', 'dispatch'], ['dispatch', 'MouseEvent'], ['dispatch', 'KeyEvent'], ['insert', 'Text'],
      ['Automation', 'Controlled'], ['navigator.', 'webdriver'], ['click', 'ChallengeCheckbox'], ['ste', 'alth'], ['pupp', 'eteer'], ['play', 'wright'],
      ['.cli', 'ck('], ['dispatch', 'Event('],
    ].map((parts) => parts.join(''));
    const files = [
      ...textFiles(path.join(PACKAGE_ROOT, 'src'), ['.mjs']),
      ...textFiles(path.join(PACKAGE_ROOT, 'bin'), ['.mjs']),
      ...textFiles(path.join(PACKAGE_ROOT, 'scripts'), ['.mjs']),
      ...textFiles(path.join(PACKAGE_ROOT, 'plugins'), ['.js']),
    ];
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const word of forbidden) assert.ok(!source.includes(word), `${relative(file)} contains "${word}"`);
    }
  });

  test('the kit has no runtime dependency', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.dependencies, undefined);
    for (const file of [...textFiles(path.join(PACKAGE_ROOT, 'src'), ['.mjs']), ...textFiles(path.join(PACKAGE_ROOT, 'bin'), ['.mjs']), ...textFiles(path.join(PACKAGE_ROOT, 'scripts'), ['.mjs'])]) {
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/^import .* from '([^']+)';$/gm)) {
        assert.ok(match[1].startsWith('node:') || match[1].startsWith('.'), `${relative(file)} imports ${match[1]}`);
      }
    }
  });
});
