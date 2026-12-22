// Persistent EntityStore, CJK variant folding, cross-source alias linking and taxonomy resolution.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { EntityStore, extractNameVariants, foldEntityName } from '../../dist/jfox/entities.js';
import { removeFolder } from './files.mjs';

const source = (key) => ({ key });

describe('entity name folding and variant extraction', () => {
  test('folds Simplified, Traditional and Japanese Shinjitai variants together', () => {
    assert.equal(foldEntityName('瀬戸環奈'), foldEntityName('瀨戶環奈'));
    assert.equal(foldEntityName('瀬戸環奈'), foldEntityName('瀬户环奈'));
    assert.equal(foldEntityName('金松季歩'), foldEntityName('金松季步'));
    assert.equal(foldEntityName('三上悠亜'), foldEntityName('三上悠亞'));
    assert.equal(foldEntityName('三上 悠亜'), foldEntityName('三上悠亚'));
  });

  test('extracts main name and parenthesized aliases while skipping numeric noise', () => {
    assert.deepEqual(extractNameVariants('金松季步 (金松季歩)'), ['金松季步', '金松季歩']);
    assert.deepEqual(extractNameVariants('山田ゆり（山田百合）'), ['山田ゆり', '山田百合']);
    assert.deepEqual(extractNameVariants('瀬戸環奈 (2025)'), ['瀬戸環奈']);
  });
});

describe('EntityStore persistence and cross-source linking', () => {
  test('extracts v1.1.0 namespace tags and legacy tag URLs, links solo-actor aliases, and persists to disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jfox-entities-'));
    const file = join(dir, 'entities.json');
    try {
      const store = new EntityStore(file);
      store.absorbWorkDetail('JQJ-019', 'jable', {
        actors: ['山田ゆり'],
        tags: [{ label: '山田ゆり', namespace: 'actor', filters: { category: '/models/jable-yuri/' } }],
      });
      store.absorbWorkDetail('JQJ-019', 'av123', {
        actors: ['Yamada Yuri'],
        studio: 'Madonna',
        series: '人妻秘書',
        tags: [
          { label: 'Yamada Yuri', namespace: 'actor', filters: { category: '/cn/actresses/yamada-yuri' } },
          { label: 'Madonna', namespace: 'studio', filters: { category: '/cn/makers/madonna' } },
          { label: '人妻秘書', namespace: 'series', filters: { category: '/cn/series/abc' } },
        ],
      });
      // Legacy tag payload where namespace is 'tag' but category path reveals the entity kind.
      store.absorbWorkDetail('SNOS-458', 'missav', {
        tags: [
          { label: '金松季步 (金松季歩)', namespace: 'tag', filters: { category: '/dm145/cn/actresses/tokiho' } },
        ],
      });

      const reloaded = new EntityStore(file);
      const targets = reloaded.resolveTargets('person', '山田ゆり', [source('jable'), source('av123')]);
      assert.deepEqual(
        targets.map((entry) => [entry.source.key, entry.category]),
        [
          ['jable', '/models/jable-yuri/'],
          ['av123', '/cn/actresses/yamada-yuri'],
        ],
      );
      assert.ok(reloaded.aliasesOf('person', '山田ゆり').has(foldEntityName('Yamada Yuri')));

      const legacyTargets = reloaded.resolveTargets('person', '金松季歩', [source('missav')]);
      assert.deepEqual(
        legacyTargets.map((entry) => [entry.source.key, entry.category]),
        [['missav', '/dm145/cn/actresses/tokiho']],
      );
      assert.equal(
        reloaded.resolveTargets('studio', 'Madonna', [source('av123')])[0]?.category,
        '/cn/makers/madonna',
      );
      assert.equal(
        reloaded.resolveTargets('series', '人妻秘書', [source('av123')])[0]?.category,
        '/cn/series/abc',
      );
    } finally {
      await removeFolder(dir);
    }
  });
});
