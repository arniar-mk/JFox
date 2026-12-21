// The data volume: what a first start creates, where the volume key lives, and which
// damaged states upstream's volume rules refuse to open. No network is involved.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, describe, test } from 'node:test';
import { VolumeKey } from '@hentai-park/api/data-key';
import { CoreVolumeError, createCore, makeDirs, processesMentioning, runtimeLabel } from './helpers.mjs';

const visibleEntries = (directory) => fs.readdirSync(directory).filter((name) => !name.startsWith('._')).sort();

describe(`data volume (${runtimeLabel})`, () => {
  const cleanup = [];
  let core;
  const dirsFor = (label) => {
    const dirs = makeDirs(label);
    cleanup.push(dirs);
    return dirs;
  };
  const open = async (dirs) => {
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir });
    return core;
  };
  const close = async () => {
    await core?.close();
    core = undefined;
  };
  const refusedWith = (code) => (error) => {
    assert.ok(error instanceof CoreVolumeError, String(error));
    assert.equal(error.code, code);
    return true;
  };
  afterEach(close);
  after(() => {
    for (const dirs of cleanup) {
      assert.deepEqual(processesMentioning(dirs.root), []);
      dirs.remove();
    }
  });

  test('a first start creates upstream\'s layout, an empty registry, and a 32-byte key outside the data directory', async () => {
    const dirs = dirsFor('fresh');
    // Upstream's default location for a local volume's key, which JFox must not use.
    const homeKeys = path.join(os.homedir(), '.hentai-park', 'web-keys', createHash('sha256').update(path.resolve(dirs.dataDir)).digest('hex'));
    await open(dirs);
    assert.deepEqual(visibleEntries(dirs.root), ['data', 'keys']);
    assert.deepEqual(visibleEntries(dirs.keyDir), ['instance.key']);
    const dataEntries = visibleEntries(dirs.dataDir);
    for (const name of ['.park-key-check', 'cache', 'instance.key', 'logs', 'plugins', 'private', 'web.sqlite']) assert.ok(dataEntries.includes(name), name);
    assert.ok(!dataEntries.includes('downloads'), 'JFox has no download directory');
    assert.deepEqual(visibleEntries(core.paths.plugins), []);
    assert.deepEqual(visibleEntries(core.paths.privateState), []);
    assert.deepEqual(core.host.registry.list(), []);
    assert.equal(core.db.db.prepare('SELECT COUNT(*) AS n FROM source_registry').get().n, 0);
    assert.equal(core.db.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');

    const keyFile = path.join(dirs.keyDir, 'instance.key');
    const keyBytes = fs.readFileSync(keyFile);
    assert.equal(keyBytes.length, 32);
    assert.ok(!fs.existsSync(homeKeys), 'the key did not go to the home directory');
    // The marker in the data directory is sealed with that key and proves they belong together.
    const marker = fs.readFileSync(path.join(dirs.dataDir, '.park-key-check'), 'utf8');
    assert.equal(new VolumeKey(keyBytes).open('volume', marker), 'park-web');
    // The other file called instance.key is upstream's per-instance secret, a different thing.
    assert.notEqual(fs.readFileSync(path.join(dirs.dataDir, 'instance.key'), 'utf8').trim(), keyBytes.toString('base64url'));
    // File modes mean nothing on Windows and on volumes without them (exFAT, FAT).
    const probe = path.join(dirs.root, 'mode-probe');
    fs.writeFileSync(probe, '', { mode: 0o600 });
    const honoursModes = process.platform !== 'win32' && (fs.statSync(probe).mode & 0o777) === 0o600;
    fs.rmSync(probe);
    if (honoursModes) {
      assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
      assert.equal(fs.statSync(dirs.keyDir).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path.join(dirs.dataDir, 'instance.key')).mode & 0o777, 0o600);
    }
  });

  test('a second start opens the same volume with the same key', async () => {
    const dirs = dirsFor('reopen');
    await open(dirs);
    const key = fs.readFileSync(path.join(dirs.keyDir, 'instance.key'));
    const secret = fs.readFileSync(path.join(dirs.dataDir, 'instance.key'), 'utf8');
    core.db.db.prepare("INSERT INTO app_settings(key,value_json,updated_at) VALUES('jfoxTestMarker','42','2026-01-01T00:00:00.000Z')").run();
    await close();
    await open(dirs);
    assert.deepEqual(fs.readFileSync(path.join(dirs.keyDir, 'instance.key')), key);
    assert.equal(fs.readFileSync(path.join(dirs.dataDir, 'instance.key'), 'utf8'), secret);
    assert.equal(core.db.db.prepare("SELECT value_json FROM app_settings WHERE key='jfoxTestMarker'").get().value_json, '42');
  });

  test('a volume whose key is missing is not opened, and no new key is made for it', async () => {
    const dirs = dirsFor('nokey');
    await open(dirs);
    await close();
    fs.rmSync(path.join(dirs.keyDir, 'instance.key'));
    await assert.rejects(open(dirs), refusedWith('WEB_DATA_KEY_REQUIRED'));
    assert.deepEqual(visibleEntries(dirs.keyDir), []);
  });

  test('a volume opened with another key is refused', async () => {
    const dirs = dirsFor('wrongkey');
    await open(dirs);
    await close();
    fs.writeFileSync(path.join(dirs.keyDir, 'instance.key'), randomBytes(32));
    await assert.rejects(open(dirs), refusedWith('WEB_DATA_KEY_MISMATCH'));
    fs.writeFileSync(path.join(dirs.keyDir, 'instance.key'), randomBytes(16));
    await assert.rejects(open(dirs), refusedWith('WEB_DATA_KEY_INVALID'));
  });

  test('a volume that lost its database but still has plugin files is refused', async () => {
    const dirs = dirsFor('nodb');
    await open(dirs);
    await close();
    fs.writeFileSync(path.join(dirs.dataDir, 'plugins', 'left-over.js'), '// a file that belongs to a database which is gone\n');
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(dirs.dataDir, 'web.sqlite' + suffix), { force: true });
    await assert.rejects(open(dirs), refusedWith('missing_web_database'));
    assert.ok(!fs.existsSync(path.join(dirs.dataDir, 'web.sqlite')), 'no empty database was bound to the old data');
  });

  test('after each refusal the process is clean: another volume opens', async () => {
    const dirs = dirsFor('after');
    await open(dirs);
    assert.deepEqual(core.host.registry.list(), []);
  });
});
