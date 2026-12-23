import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { Store } from '../../dist/jfox/store.js';
import { inferStudioFromCode, knownStudio, KNOWN_STUDIOS, studioSearchPrefixes } from '../../dist/jfox/studios.js';
import { TitleStore } from '../../dist/jfox/titles.js';

describe('studio inference from real JAV prefixes', () => {
  test('maps known real prefixes and leaves test or unknown codes alone', () => {
    assert.equal(inferStudioFromCode('SNOS-458'), 'S1 NO.1 STYLE');
    assert.equal(inferStudioFromCode('ipzz-961'), 'IdeaPocket');
    assert.equal(inferStudioFromCode('200GANA-123'), 'MGS / Shirouto');
    assert.equal(inferStudioFromCode('MOCK-101'), null);
    assert.equal(inferStudioFromCode('JFX-204'), null);
    assert.equal(inferStudioFromCode(null), null);
    assert.ok(KNOWN_STUDIOS.includes('S1 NO.1 STYLE'));
    assert.deepEqual(studioSearchPrefixes('S1 NO.1 STYLE'), ['SONE', 'SNOS']);
    assert.equal(studioSearchPrefixes('Unknown Studio'), null);
  });

  test('finds a studio and its prefixes by any spelling of its name', () => {
    for (const studio of KNOWN_STUDIOS) {
      const prefixes = studioSearchPrefixes(studio);
      assert.ok(prefixes.length > 0, studio);
      for (const spelled of [studio.toLowerCase(), studio.toUpperCase(), studio.replace(/[ -]/g, ''), ' ' + studio.replace(/-/g, ' ') + ' ']) {
        assert.equal(knownStudio(spelled), studio, spelled);
        assert.deepEqual(studioSearchPrefixes(spelled), prefixes, spelled);
      }
    }
    assert.equal(knownStudio('片商一'), null);
  });

  test('explicit work studio wins over inferred studio and backfillStudios populates missing rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jfox-studios-'));
    const store = new Store(join(dir, 'jfox.sqlite'));
    const sources = () =>
      new Map([
        [
          'jable',
          {
            key: 'jable',
            name: 'JableTV',
            version: '0.0.10',
            enabled: true,
            order: 0,
            role: 'video',
            liveAction: true,
            category: 'jav',
            language: 'zh-Hant',
            browserMode: true,
            capabilities: new Set(['search', 'feed']),
            feeds: ['hot'],
            defaultFeed: 'hot',
            manifest: {},
            address: null,
          },
        ],
      ]);
    const titles = new TitleStore(store, sources);
    titles.absorb(
      [
        { source: 'jable', workId: 'snos-458', mediaKind: 'video', workCode: 'SNOS-458', title: 'S1 sample' },
        { source: 'jable', workId: 'ipzz-961', mediaKind: 'video', workCode: 'IPZZ-961', title: 'IP sample', studio: 'Explicit Studio' },
      ],
      1,
    );
    assert.equal(titles.features(titles.resolve('SNOS-458')).studio, 'S1 NO.1 STYLE');
    assert.equal(titles.features(titles.resolve('IPZZ-961')).studio, 'Explicit Studio');

    // However a source spells a studio of the table, its titles name it as the table does.
    titles.absorb([{ source: 'jable', workId: 'jfx-901', mediaKind: 'video', workCode: 'JFX-901', title: 'Spelled otherwise', studio: KNOWN_STUDIOS[1].toUpperCase() }], 1);
    assert.equal(titles.features(titles.resolve('JFX-901')).studio, KNOWN_STUDIOS[1]);

    store.run("UPDATE titles SET studio = NULL WHERE id = 'SNOS-458'");
    titles.backfillStudios();
    assert.equal(titles.features(titles.resolve('SNOS-458')).studio, 'S1 NO.1 STYLE');

    // What Home names studios by: the titles the given sources have, and nothing from the known list.
    titles.absorb([{ source: 'jable', workId: 'snos-460', mediaKind: 'video', workCode: 'SNOS-460', title: 'S1 sample 2' }], 1);
    const counts = titles.studioCounts('live-action', ['jable']).sort((a, b) => b.titles - a.titles || (a.studio < b.studio ? -1 : 1));
    assert.deepEqual(counts.map((row) => [row.studio, row.titles]), [['S1 NO.1 STYLE', 2], ['Explicit Studio', 1], [KNOWN_STUDIOS[1], 1]]);
    assert.deepEqual(titles.studioCounts('live-action', ['another-source']), []);
    assert.deepEqual(titles.studioCounts('live-action', []), []);
    store.close();
  });
});
