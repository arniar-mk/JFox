// EntityStore: which names are one, what keeps names apart, the pages a search asks, and the file.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { EntityStore } from '../../dist/jfox/entities.js';
import { createNameIndex, foldName } from '../../dist/jfox/libs.js';
import { removeFolder } from './files.mjs';

const source = (key) => ({ key });
const sources = ['one', 'two', 'three'].map(source);
/** A page of a source's own list. */
const page = (label, from, category, kind = 'person') => ({ kind, label, source: from, category });
/** What a source says about a title with these people. */
const work = (...people) => ({
  actors: people.map(([name]) => name),
  tags: people.flatMap(([label, category]) => (category ? [{ label, namespace: 'actor', filters: { category } }] : [])),
});
const targets = (store, name, kind = 'person') => store.resolveTargets(kind, name, sources).map((entry) => [entry.source.key, entry.category]);
const same = (store, a, b, kind = 'person') => store.keyOf(kind, a) === store.keyOf(kind, b);

let dir;
let file;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jfox-entities-'));
  file = join(dir, 'entities.json');
});
afterEach(() => removeFolder(dir));

describe('names on one page', () => {
  test('are one person in every language of the site, and every name finds the same pages', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田花子', 'one', '/cn/actresses/hanako-yamada'), page('山田花子', 'two', '/models/h1/')]);
    assert.equal(same(store, '山田花子', 'Hanako Yamada'), false);
    assert.deepEqual(targets(store, 'Hanako Yamada'), []);

    store.recordTaxonomyBatch([page('Hanako Yamada', 'one', '/en/actresses/hanako-yamada')]);
    const expected = [['one', '/cn/actresses/hanako-yamada'], ['two', '/models/h1/']];
    for (const name of ['山田花子', 'Hanako Yamada', 'hanako  yamada', '山田　花子', 'Hanako Yamada (花子)']) assert.deepEqual(targets(store, name), expected, name);
    assert.deepEqual(store.groups(), [{ kind: 'person', names: ['山田花子', 'Hanako Yamada'] }]);
    assert.deepEqual([...store.aliasesOf('person', 'Hanako Yamada')].sort(), ['hanakoyamada', '山田花子']);
    assert.equal(store.shown('person', '山田花子', 'en'), 'Hanako Yamada');
    assert.equal(store.shown('person', 'Hanako Yamada', 'zh-CN'), '山田花子');
    assert.equal(store.shown('person', 'Hanako Yamada', 'es'), 'Hanako Yamada');
  });

  test('an address that spells a name says one more, whatever comes before it', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('Hanako Yamada', 'one', `/dm12/en/actresses/${encodeURIComponent('山田はな子')}`),
      page('山田花子', 'one', `/cn/actresses/${encodeURIComponent('山田はな子')}`),
    ]);
    for (const name of ['山田花子', '山田はな子']) assert.ok(same(store, name, 'Hanako Yamada'), name);
    assert.equal(targets(store, '山田花子').length, 1);
  });

  test('the segment before the last says what an address is the page of, in the singular too', () => {
    const store = new EntityStore(file);
    store.absorbWorkDetail('t1', 'one', {
      tags: [
        ['山田花子', '/cn/actress/hanako'],
        ['系列一', '/series/s1'],
        ['导演甲', '/director/d1'],
        ['片商一', '/maker/m1'],
        ['红帽子', '/cn/category/red-hats'],
        ['第1页', '/new/2'],
      ].map(([label, category]) => ({ label, filters: { category } })),
    });
    const known = Object.fromEntries(['person', 'series', 'director', 'studio', 'genre'].map((kind) => [kind, store.knownNames(kind)]));
    assert.deepEqual(known, { person: ['山田花子'], series: ['系列一'], director: ['导演甲'], studio: ['片商一'], genre: ['Red Hats', '红帽子'] });
    store.recordTaxonomyBatch([page('Studio One', 'one', '/en/maker/m1', 'studio')]);
    assert.ok(same(store, '片商一', 'Studio One', 'studio'));
  });

  test('series, directors and studios are recognised alike, a studio by its usual spelling', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('系列一', 'one', '/cn/series/abc', 'series'),
      page('Series One', 'one', '/en/series/abc', 'series'),
      page('导演甲', 'one', '/cn/directors/d1', 'director'),
      page('Director A', 'one', '/en/directors/d1', 'director'),
      page('das', 'one', '/en/makers/das', 'studio'),
      page('ダス', 'one', '/ja/makers/das', 'studio'),
    ]);
    assert.deepEqual(targets(store, 'Series One', 'series'), targets(store, '系列一', 'series'));
    assert.deepEqual(targets(store, 'Director A', 'director'), targets(store, '导演甲', 'director'));
    assert.equal(store.shown('studio', 'ダス', 'en'), 'Das!');
    assert.equal(store.shown('studio', 'DAS', 'zh-CN'), 'Das!');
  });

  test('genres: the table first, then the page, then the words of the address', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('红帽子', 'one', '/cn/genres/red-hats', 'genre'),
      page('Sombreros rojos', 'one', 'red-hats', 'genre'),
      page('Red Hats', 'two', '/tags/red-hats/', 'genre'),
      page('水着', 'two', '/tags/swimsuit/', 'genre'),
    ]);
    assert.ok(same(store, '红帽子', 'Red Hats', 'genre'));
    assert.ok(same(store, '红帽子', 'Sombreros rojos', 'genre'));
    assert.equal(store.shown('genre', '红帽子', 'en'), 'Red Hats');
    assert.ok(same(store, '水着', 'Swimsuit', 'genre'));
    assert.equal(same(store, '水着', '红帽子', 'genre'), false);
  });

  test('a list, a page told apart by its query and a page with many names join nobody', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('山田花子', 'one', '/actresses?id=1'),
      page('佐藤一', 'one', '/actresses?id=2'),
      page('山田花子', 'two', '/actresses/all?id=1'),
      page('佐藤一', 'two', '/actresses/all?id=2'),
    ]);
    assert.equal(same(store, '山田花子', '佐藤一'), false);
    assert.deepEqual(targets(store, '佐藤一'), [['one', '/actresses?id=2'], ['two', '/actresses/all?id=2']]);

    store.recordTaxonomyBatch([...'甲乙丙丁戊己庚辛壬'].map((letter) => page('演员' + letter, 'three', '/models/unknown/')));
    assert.equal(same(store, '演员甲', '演员乙'), false);
    assert.deepEqual(store.groups(), []);
  });
});

describe('other names in brackets', () => {
  test('do not say who is meant; a search may ask by them where nothing is known of the name before them', () => {
    const store = new EntityStore(file);
    const own = encodeURIComponent('鈴木花');
    store.recordTaxonomyBatch([page('鈴木花', 'one', '/ja/actresses/' + own), page('Hana Suzuki', 'one', '/en/actresses/' + own), page('高橋二 (鈴木花)', 'one', '/ja/actresses/x3')]);
    assert.equal(same(store, '高橋二', '鈴木花'), false, 'two pages of one source are two people');
    assert.ok(same(store, '高橋二 (鈴木花)', '高橋二'));
    assert.equal(store.shown('person', '高橋二 (鈴木花)', 'en'), '高橋二 (鈴木花)');
    assert.deepEqual(targets(store, '高橋二 (鈴木花)'), [['one', '/ja/actresses/x3']]);
    assert.equal(same(store, '佐藤三 (鈴木花)', '鈴木花'), false);
    assert.deepEqual(targets(store, '佐藤三 (鈴木花)'), targets(store, 'Hana Suzuki'));
    assert.equal(targets(store, '佐藤三 (鈴木花)').length, 1);
    const index = createNameIndex(store.groups());
    for (const label of ['高橋二 (鈴木花)', '佐藤三 (鈴木花)', '鈴木花 (高橋二)']) assert.equal(index.key('person', label), store.keyOf('person', label), label);
  });

  test('are names of the same person', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田花子 (佐藤はな、鈴木花)', 'one', '/actresses/x1')]);
    for (const name of ['佐藤はな', '鈴木花', '山田花子 (佐藤はな、鈴木花)']) assert.deepEqual(targets(store, name), [['one', '/actresses/x1']], name);
  });

  test('stay out when they are said of two people, or have a page of their own', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田花子 (はな)', 'one', '/actresses/x1'), page('佐藤一 (はな)', 'one', '/actresses/x2')]);
    assert.equal(same(store, '山田花子', '佐藤一'), false);
    assert.equal(same(store, '山田花子', 'はな'), false);

    const own = `/actresses/${encodeURIComponent('鈴木花')}`;
    store.recordTaxonomyBatch([page('高橋二 (鈴木花)', 'one', '/actresses/x3'), page('鈴木花', 'one', own)]);
    assert.equal(same(store, '高橋二', '鈴木花'), false);
    assert.deepEqual(targets(store, '鈴木花'), [['one', own]]);
  });
});

describe('one spelling, several people', () => {
  test('a name on two pages of one source belongs to both and joins neither', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('Hana Sato', 'one', `/en/actresses/${encodeURIComponent('佐藤花')}`),
      page('Hana Sato', 'one', `/en/actresses/${encodeURIComponent('佐藤華菜')}`),
    ]);
    assert.equal(same(store, '佐藤花', '佐藤華菜'), false);
    assert.equal(same(store, '佐藤花', 'Hana Sato'), false);
    assert.equal(targets(store, 'Hana Sato').length, 2);
    assert.equal(targets(store, '佐藤花').length, 1);
  });

  test('a full name joins two ways to write it, until a source shows two people', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('Yuri Yamada', 'one', '/en/actresses/yuri-yamada'),
      page('山田百合', 'one', '/cn/actresses/yuri-yamada'),
      page('Yuri Yamada', 'two', `/en/actresses/${encodeURIComponent('山田ゆり')}`),
    ]);
    assert.ok(same(store, '山田百合', '山田ゆり'));

    store.recordTaxonomyBatch([page('山田百合', 'two', `/cn/actresses/${encodeURIComponent('山田百合')}`)]);
    assert.equal(same(store, '山田百合', '山田ゆり'), false);
    assert.equal(same(store, '山田百合', 'Yuri Yamada'), false);
  });

  test('a single word joins nobody it is written differently for', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('Hana', 'one', '/en/actresses/hana'),
      page('花', 'one', '/cn/actresses/hana'),
      page('Hana', 'two', `/en/actresses/${encodeURIComponent('はな')}`),
    ]);
    assert.equal(same(store, '花', 'はな'), false);
    assert.equal(same(store, '花', 'Hana'), false);
  });

  test('of several pages of a name, a group asks the one its other names are on', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('Hanako Yamada', 'one', '/en/actresses/a1'),
      page('山田花子', 'one', '/cn/actresses/a1'),
      page('Hanako Yamada', 'one', '/en/actresses/a2'),
    ]);
    assert.ok(same(store, '山田花子', 'Hanako Yamada'));
    for (const name of ['山田花子', 'Hanako Yamada']) assert.deepEqual(targets(store, name), [['one', '/cn/actresses/a1']], name);

    // The page is gone: the other one is hers after all.
    store.gone('person', 'one', '/en/actresses/a1');
    assert.deepEqual(targets(store, 'Hanako Yamada'), [['one', '/en/actresses/a2']]);
  });
});

describe('a page that is gone', () => {
  test('leaves the names it told to be one together, and they get the next page together', () => {
    const store = new EntityStore(file);
    const names = ['山田花子', 'Hanako Yamada', '山田はな', 'Hanako Y.', 'ハナコ', 'Hana Yamada'];
    store.recordTaxonomyBatch([...names, 'Hana'].map((name) => page(name, 'one', '/actresses/hanako')));
    store.recordTaxonomyBatch([page('片商一', 'one', '/makers/m1', 'studio'), page('Studio', 'one', '/makers/m1', 'studio')]);
    store.gone('person', 'one', '/actresses/hanako');
    store.gone('studio', 'one', '/makers/m1');
    for (const known of [store, new EntityStore(file)]) {
      for (const name of names) {
        assert.ok(same(known, '山田花子', name), name);
        assert.deepEqual(targets(known, name), [], name);
      }
      assert.equal(same(known, '山田花子', 'Hana'), false, 'may be anybody by now');
      assert.ok(same(known, '片商一', 'Studio', 'studio'));
    }
    store.recordTaxonomyBatch([page('山田花子', 'one', '/actresses/hanako-2')]);
    for (const name of names) assert.deepEqual(targets(store, name), [['one', '/actresses/hanako-2']], name);
  });

  test('joins nobody it did not join before: too many names on it, or a list', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([...'甲乙丙丁戊己庚辛壬'].map((letter) => page('演员' + letter, 'one', '/models/unknown/')));
    store.recordTaxonomyBatch(['山田花子', '佐藤一'].map((name) => page(name, 'two', '/actresses?id=1')));
    store.gone('person', 'one', '/models/unknown/');
    store.gone('person', 'two', '/actresses?id=1');
    assert.deepEqual(store.groups(), []);
    assert.deepEqual([...targets(store, '演员甲'), ...targets(store, '山田花子')], []);
  });
});

describe('the only person of one title', () => {
  test('is one person, whatever the sources call her', () => {
    const store = new EntityStore(file);
    store.absorbWorkDetail('JFX-204', 'one', work(['山田花子', '/models/h1/']));
    store.absorbWorkDetail('JFX-204', 'two', { ...work(['Hanako Yamada', '/en/actresses/hanako-yamada']), studio: 'Studio One' });
    store.absorbWorkDetail('JFX-204', 'three', { ...work(), studio: '片商一' });
    assert.deepEqual(targets(store, '山田花子'), [['one', '/models/h1/'], ['two', '/en/actresses/hanako-yamada']]);
    assert.deepEqual(targets(store, '山田花子'), targets(store, 'Hanako Yamada'));
    assert.ok(same(store, '片商一', 'Studio One', 'studio'));
  });

  test('says nothing when a source names two', () => {
    const store = new EntityStore(file);
    store.absorbWorkDetail('JFX-205', 'one', work(['山田花子', '/models/h1/'], ['佐藤一', '/models/s1/']));
    store.absorbWorkDetail('JFX-205', 'two', work(['Hanako Yamada', '/en/actresses/hanako-yamada']));
    assert.deepEqual(store.groups(), []);
  });

  test('does not count against pages that tell two people apart', () => {
    const store = new EntityStore(file);
    store.absorbWorkDetail('JFX-206', 'one', work(['山田花子', '/models/h1/']));
    store.absorbWorkDetail('JFX-206', 'two', work(['佐藤一', '/en/actresses/sato']));
    assert.ok(same(store, '山田花子', '佐藤一'));
    store.recordTaxonomyBatch([page('山田花子', 'two', '/cn/actresses/hanako')]);
    assert.equal(same(store, '山田花子', '佐藤一'), false);
  });

  test('may have a page for each of two stage names', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch(['山田花子', '佐藤はな'].map((name) => page(name, 'one', `/actresses/${encodeURIComponent(name)}`)));
    store.absorbWorkDetail('JFX-207', 'one', work(['山田花子', `/actresses/${encodeURIComponent('山田花子')}`]));
    store.absorbWorkDetail('JFX-207', 'two', work(['佐藤はな', '/models/h1/']));
    assert.ok(same(store, '山田花子', '佐藤はな'));
    assert.deepEqual(targets(store, '山田花子').map(([key]) => key), ['one', 'one', 'two']);
    assert.deepEqual(targets(store, '山田花子'), targets(store, '佐藤はな'));
  });

  test('a stand-in for people without a name does not make them one', () => {
    const store = new EntityStore(file);
    const people = ['山田花子', '佐藤一', '鈴木三'];
    people.forEach((name, index) => {
      store.absorbWorkDetail(`JFX-30${index}`, 'one', work(['Unknown', '/actresses/unknown']));
      store.absorbWorkDetail(`JFX-30${index}`, 'two', work([name, `/actresses/${encodeURIComponent(name)}`]));
    });
    assert.deepEqual(store.groups(), []);
  });
});

describe('the file', () => {
  test('gives the same groups again, in whatever order they were learnt', () => {
    const entries = [
      page('山田花子', 'one', '/cn/actresses/hanako-yamada'),
      page('Hanako Yamada', 'one', '/en/actresses/hanako-yamada'),
      page('山田花子 (山田はな)', 'two', '/models/h1/'),
      page('Hana', 'two', '/models/h1/'),
      page('Hana', 'two', '/models/h2/'),
      page('佐藤花', 'two', '/models/h2/'),
      page('Studio One', 'one', '/en/makers/one', 'studio'),
      page('片商一', 'one', '/cn/makers/one', 'studio'),
    ];
    const store = new EntityStore(file);
    store.recordTaxonomyBatch(entries);
    const reloaded = new EntityStore(file);
    assert.deepEqual(reloaded.groups(), store.groups());
    assert.ok(reloaded.revision > store.revision, 'a build may see other groups in the same file');

    const other = new EntityStore(join(dir, 'other.json'));
    for (const entry of [...entries].reverse()) other.recordTaxonomyBatch([entry]);
    assert.deepEqual(other.groups().map((group) => [...group.names].sort()), store.groups().map((group) => [...group.names].sort()));
  });

  test('of an older build is read again: names on one page come together, links stay', () => {
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        kinds: {
          person: {
            paths: {
              // The folding of the time, and one address per name and source.
              山田花子: { one: '/cn/actresses/hanako-yamada', two: '/models/h1/' },
              hanakoyamada: { one: '/en/actresses/hanako-yamada' },
              sakura: { three: `/en/actresses/${encodeURIComponent('桜井')}` },
              佐藤一: { two: '/models/s1/' },
            },
            display: { 山田花子: '山田花子', hanakoyamada: 'Hanako Yamada', sakura: 'Sakura', 佐藤一: '佐藤一', '佐藤(一男)': '佐藤 (一男)' },
            aliases: { 佐藤一: ['satohajime'], satohajime: ['佐藤一'] },
          },
          studio: { paths: { 'das!': { one: '/makers/das' }, das: { two: '/makers/das' } }, display: { 'das!': 'DAS!', das: 'das' }, aliases: {} },
        },
      }),
    );
    const store = new EntityStore(file);
    assert.deepEqual(targets(store, 'Hanako Yamada'), [['one', '/cn/actresses/hanako-yamada'], ['two', '/models/h1/']]);
    assert.ok(same(store, 'Sakura', '櫻井'));
    assert.ok(same(store, 'Sato Hajime', '佐藤一'));
    assert.deepEqual(targets(store, 'Das!', 'studio'), [['one', '/makers/das'], ['two', '/makers/das']]);
    assert.ok(store.knownNames('person').includes('佐藤') && !store.knownNames('person').some((name) => name.includes('(')));
  });

  test('a damaged one is as good as none', () => {
    for (const text of ['', '{', '[]', '{"version":2}', '{"version":1,"kinds":{"person":{"paths":[1],"display":5,"aliases":{"a":7}}}}']) {
      writeFileSync(file, text);
      const store = new EntityStore(file);
      assert.deepEqual(store.groups(), [], text);
      assert.ok(store.recordTaxonomyBatch([page('山田花子', 'one', '/actresses/x')]));
    }
  });
});

test('the revision grows, and is announced, only when names join or come apart', () => {
  let told = 0;
  const store = new EntityStore(file, () => (told += 1));
  store.recordTaxonomyBatch([page('山田花子', 'one', '/cn/actresses/x'), page('佐藤一', 'one', '/cn/actresses/y')]);
  assert.deepEqual([store.revision, told, store.size], [0, 0, 2]);
  store.recordTaxonomyBatch([page('Hanako Yamada', 'one', '/en/actresses/x')]);
  assert.deepEqual([store.revision, told], [1, 1]);
  const saved = readFileSync(file, 'utf8');
  assert.equal(store.recordTaxonomyBatch([page('Hanako Yamada', 'one', '/en/actresses/x')]), false);
  assert.deepEqual([store.revision, told, readFileSync(file, 'utf8')], [1, 1, saved]);
});

test('the interface works out the same people from the groups', () => {
  const store = new EntityStore(file);
  store.recordTaxonomyBatch([
    page('山田花子 (山田はな)', 'one', '/cn/actresses/x'),
    page('Hanako Yamada', 'one', '/en/actresses/x'),
    page('佐藤一', 'one', '/cn/actresses/y'),
    page('红帽子', 'one', '/cn/genres/red-hats', 'genre'),
  ]);
  const index = createNameIndex(store.groups());
  for (const name of ['山田花子', '山田はな', 'Hanako Yamada', '山田花子 (山田はな)', '佐藤一', '佐藤 一', 'Nobody']) {
    assert.equal(index.key('person', name), store.keyOf('person', name), name);
    for (const language of ['zh-CN', 'en', 'es']) assert.equal(index.shown('person', name, language), store.shown('person', name, language), name);
  }
  for (const name of ['红帽子', 'Red Hats', '水着', 'Swimsuit']) assert.equal(index.key('genre', name), store.keyOf('genre', name), name);
  assert.equal(store.keyOf('person', '佐藤 一'), foldName('person', '佐藤一'));
});
