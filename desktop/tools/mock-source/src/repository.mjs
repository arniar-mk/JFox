// The mock plugin repository: one index.json in upstream's repository format
// (apiVersion 2, one entry per plugin with the SHA-256 of the exact script bytes) and
// the plugin scripts it points to.
//
// Entry rules as upstream's host applies them (clients/web/apps/api/src/source-packages.ts,
// parseSourceRepository and preview): key, name, version and minAppVersion as three
// numbers, a 64-digit sha256, an integer apiVersion, an absolute https url without a
// port; a key that appears twice removes both entries; key, version, apiVersion,
// minAppVersion, sha256 and the metadataOnly flag must equal the inspected manifest.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { origin } from './hosts.mjs';

export const REPOSITORY_API_VERSION = 2;
export const REPOSITORY_URL = `${origin('repo')}/index.json`;
/**
 * A second repository on the same host. It lists its own build of `jfoxmock` (same key and
 * version, other bytes): a client must not let it replace the jfoxmock installed from the
 * first one. It also lists one entry that is not well-formed (an invalid version), which
 * upstream's parser reports as a failure (INVALID_ENTRY) instead of an entry.
 */
export const OTHER_REPOSITORY_URL = `${origin('repo')}/other/index.json`;

/**
 * jfoxmock 0.0.2 is jfoxmock 0.0.1 with exactly these replacements: a higher version,
 * one more declared domain and a different network mode. Installing it over 0.0.1 must
 * show this permission delta (upstream's permissionChanges):
 */
const V2_CHANGES = [
  ["version: '0.0.1',", "version: '0.0.2',"],
  ["domains: ['site.jfox-mock.test', 'cdn.jfox-mock.test'],", "domains: ['site.jfox-mock.test', 'cdn.jfox-mock.test', 'img.jfox-mock.test'],"],
  ["network: {mode: 'auto'},", "network: {mode: 'browser', origin: 'https://site.jfox-mock.test'},"],
];
export const UPDATE_PERMISSION_DELTA = Object.freeze({
  added: ['network-mode:browser', 'network:img.jfox-mock.test'],
  removed: ['network-mode:auto'],
});
/**
 * Stage 3 offers two updates that ask for nothing new: jfoxmock 0.0.3 and jfoxmock-meta
 * 0.0.2, each its 0.0.1 with the version changed. Two updates in one install, so a client
 * can show that a failure of the second leaves the first rolled back.
 */
const V3_CHANGES = [["version: '0.0.1',", "version: '0.0.3',"]];
const META_V2_CHANGES = [["version: '0.0.1',", "version: '0.0.2',"]];
/** The other repository's jfoxmock: 0.0.1 with another description, so other bytes. */
const OTHER_CHANGES = [["  description: 'JFox 模拟站点：原生请求优先的视频源',", "  description: 'JFox 模拟站点：另一个仓库的构建',"]];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function field(source, name, file) {
  const match = new RegExp(`^  ${name}: '([^']*)',$`, 'm').exec(source);
  if (!match) throw new Error(`${file}: cannot read ${name}`);
  return match[1];
}

function describe(file, bytes, fileName) {
  const source = bytes.toString('utf8');
  const key = field(source, 'key', file);
  const version = field(source, 'version', file);
  return {
    key,
    name: field(source, 'name', file),
    version,
    minAppVersion: field(source, 'minAppVersion', file),
    description: field(source, 'description', file),
    metadataOnly: /^  metadataOnly: true,$/m.test(source),
    file: fileName ?? `${key}-${version}.js`,
    bytes,
    sha256: sha256(bytes),
  };
}

function derive(source, changes, label) {
  let out = source;
  for (const [from, to] of changes) {
    if (out.split(from).length !== 2) throw new Error(`${label}: expected exactly one "${from}"`);
    out = out.replace(from, to);
  }
  return out;
}

export function buildRepository(pluginDir) {
  const read = (...parts) => fs.readFileSync(path.join(pluginDir, ...parts));
  const base = read('jfoxmock.js');
  const variant = (bytes, changes, label, fileName) => describe(label, Buffer.from(derive(bytes.toString('utf8'), changes, label), 'utf8'), fileName);
  const v1 = describe('jfoxmock.js', base);
  const v2 = variant(base, V2_CHANGES, 'jfoxmock 0.0.2');
  const v3 = variant(base, V3_CHANGES, 'jfoxmock 0.0.3');
  const other = variant(base, OTHER_CHANGES, 'jfoxmock (other repository)', 'jfoxmock-0.0.1-other.js');
  const browser = describe('jfoxmock-browser.js', read('jfoxmock-browser.js'));
  const gate = describe('jfoxmock-gate.js', read('jfoxmock-gate.js'));
  const metaBytes = read('jfoxmock-meta.js');
  const meta = describe('jfoxmock-meta.js', metaBytes);
  const metaV2 = variant(metaBytes, META_V2_CHANGES, 'jfoxmock-meta 0.0.2');
  const min015 = describe('jfoxmock-min015.js', read('boundary', 'jfoxmock-min015.js'));
  const future = describe('jfoxmock-future.js', read('boundary', 'jfoxmock-future.js'));
  const badsha = describe('jfoxmock-badsha.js', read('boundary', 'jfoxmock-badsha.js'));
  // A well-formed digest that is not the digest of the script.
  const wrongSha256 = sha256(Buffer.concat([badsha.bytes, Buffer.from('not the script')]));

  const plugins = [v1, v2, v3, other, browser, gate, meta, metaV2, min015, future, badsha];
  const files = new Map(plugins.map((plugin) => [plugin.file, plugin]));
  const entry = (plugin, overrides = {}) => ({
    key: plugin.key,
    name: plugin.name,
    version: plugin.version,
    minAppVersion: plugin.minAppVersion,
    description: plugin.description,
    url: `${origin('repo')}/plugins/${plugin.file}`,
    sha256: plugin.sha256,
    apiVersion: REPOSITORY_API_VERSION,
    ...(plugin.metadataOnly ? { metadataOnly: true } : {}),
    ...overrides,
  });

  return {
    files,
    plugins: { v1, v2, v3, other, browser, gate, meta, metaV2, min015, future, badsha },
    wrongSha256,
    /**
     * stage 1 lists jfoxmock 0.0.1, stage 2 jfoxmock 0.0.2 (the permission-delta update),
     * stage 3 jfoxmock 0.0.3 and jfoxmock-meta 0.0.2 (two plain updates); everything else is the same.
     */
    index(stage = 1) {
      return {
        name: 'JFox mock repository',
        apiVersion: REPOSITORY_API_VERSION,
        sources: [
          entry(stage === 3 ? v3 : stage === 2 ? v2 : v1),
          entry(browser),
          entry(gate),
          entry(stage === 3 ? metaV2 : meta),
          entry(min015),
          entry(future),
          entry(badsha, { sha256: wrongSha256 }),
        ],
      };
    },
    /** The second repository (OTHER_REPOSITORY_URL). */
    otherIndex() {
      return {
        name: 'JFox mock repository (other)',
        apiVersion: REPOSITORY_API_VERSION,
        sources: [entry(other), { ...entry(v1), key: 'jfoxmock-broken', name: 'JFox Mock Broken Entry', version: 'not-a-version' }],
      };
    },
  };
}

/** Writes the whole repository to a directory, for inspection with upstream's runner. */
export function exportRepository(pluginDir, outDir) {
  const repository = buildRepository(pluginDir);
  fs.mkdirSync(path.join(outDir, 'plugins'), { recursive: true });
  for (const plugin of repository.files.values()) fs.writeFileSync(path.join(outDir, 'plugins', plugin.file), plugin.bytes);
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(repository.index(1), null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'index.stage2.json'), JSON.stringify(repository.index(2), null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'index.stage3.json'), JSON.stringify(repository.index(3), null, 2) + '\n');
  fs.mkdirSync(path.join(outDir, 'other'), { recursive: true });
  fs.writeFileSync(path.join(outDir, 'other', 'index.json'), JSON.stringify(repository.otherIndex(), null, 2) + '\n');
  return repository;
}
