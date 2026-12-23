// EntityStore: which names are one, what keeps names apart, the pages a search asks, and the file.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
/** The address of a page named after somebody. */
const own = (name) => `/actresses/${encodeURIComponent(name)}`;
/** What two sources say about these titles, each naming one person. */
const say = (store, id, one, two) => {
  store.absorbWorkDetail(id, 'one', work([one].flat()));
  store.absorbWorkDetail(id, 'two', work([two].flat()));
};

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
    assert.equal(store.shown('person', '山田花子', 'en'), 'Hanako Yamada');
    assert.equal(store.shown('person', 'Hanako Yamada', 'zh-CN'), '山田花子');
    assert.equal(store.shown('person', 'Hanako Yamada', 'es'), 'Hanako Yamada');
  });

  test('a page has an address in each language of its site; it is asked in that of the interface', () => {
    const store = new EntityStore(file);
    const ask = (known, name, language) => known.resolveTargets('person', name, sources, language).map((entry) => entry.category);
    store.recordTaxonomyBatch([page('山田花子', 'one', '/cn/actresses/hanako-yamada'), page('山田花子', 'two', '/models/h1/')]);
    for (const language of ['zh-CN', 'en', 'es', undefined]) assert.deepEqual(ask(store, '山田花子', language), ['/cn/actresses/hanako-yamada', '/models/h1/'], language);

    store.recordTaxonomyBatch([page('Hanako Yamada', 'one', '/en/actresses/hanako-yamada'), page('山田花子', 'one', '/ja/actresses/hanako-yamada')]);
    for (const known of [store, new EntityStore(file)]) {
      for (const name of ['山田花子', 'Hanako Yamada']) {
        assert.deepEqual(ask(known, name, 'en'), ['/en/actresses/hanako-yamada', '/models/h1/'], name);
        assert.deepEqual(ask(known, name, 'zh-CN'), ['/cn/actresses/hanako-yamada', '/models/h1/'], name);
        // Sources have no Spanish: they are asked for what is written in Japanese.
        assert.deepEqual(ask(known, name, 'es'), ['/ja/actresses/hanako-yamada', '/models/h1/'], name);
      }
    }

    // Not there in English: the others stay. Gone in all of them: nothing to ask until it is shown again.
    store.gone('person', 'one', '/en/actresses/hanako-yamada');
    assert.deepEqual(ask(store, 'Hanako Yamada', 'en'), ['/cn/actresses/hanako-yamada', '/models/h1/']);
    store.gone('person', 'one', '/cn/actresses/hanako-yamada');
    store.gone('person', 'one', '/ja/actresses/hanako-yamada');
    assert.deepEqual(ask(store, 'Hanako Yamada', 'en'), ['/models/h1/']);
    assert.ok(same(store, '山田花子', 'Hanako Yamada'));
    store.recordTaxonomyBatch([page('Hanako Yamada', 'one', '/en/actresses/hanako-yamada')]);
    assert.deepEqual(ask(store, '山田花子', 'zh-CN'), ['/en/actresses/hanako-yamada', '/models/h1/']);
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

  test('a genre of the table is one on every page, and a page of two genres is of neither', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('水着', 'one', '/genres/g1', 'genre'),
      page('Red Hats', 'one', '/genres/g1', 'genre'),
      page('Swimsuit', 'two', '/tags/h1', 'genre'),
      page('泳衣', 'two', '/tags/h1', 'genre'),
      page('Swimsuit', 'three', '/tags/x', 'genre'),
      page('Drama', 'three', '/tags/x', 'genre'),
    ]);
    assert.ok(same(store, 'Red Hats', 'Swimsuit', 'genre'));
    assert.equal(same(store, 'Drama', 'Swimsuit', 'genre'), false);
    assert.equal(store.groups().length, 1);
  });

  test('make one person of the pages another source has for each, unless their own source has one more page of either', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田花子', 'one', '/actresses/a1'), page('佐藤はな子', 'one', '/actresses/a2')]);
    assert.equal(same(store, '山田花子', '佐藤はな子'), false);
    store.recordTaxonomyBatch([page('佐藤はな子', 'two', own('山田花子'))]);
    for (const name of ['山田花子', '佐藤はな子']) assert.deepEqual(targets(store, name), [['one', '/actresses/a1'], ['one', '/actresses/a2'], ['two', own('山田花子')]], name);

    // The source knows one of them from another page: a label of this one is wrong.
    store.recordTaxonomyBatch([page('佐藤はな子', 'two', own('佐藤はな子'))]);
    assert.equal(same(store, '山田花子', '佐藤はな子'), false);
  });

  test('an address is the same page in capitals or with a note where one came from; an id is not', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('山田花子', 'one', '/cn/actresses/hanako-yamada?utm_source=list&page=2'),
      page('Hanako Yamada', 'one', '/EN/Actresses/Hanako-Yamada?sort=views#top'),
      page('佐藤一', 'two', '/actors/aB3x'),
      page('鈴木花', 'two', '/actors/Ab3X'),
    ]);
    assert.ok(same(store, '山田花子', 'Hanako Yamada'));
    assert.equal(same(store, '佐藤一', '鈴木花'), false);
  });
});

describe('other names in brackets', () => {
  test('are names of the same person, with a page for each or with none', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田花子 (佐藤はな、鈴木花、はな)', 'one', '/actresses/x1')]);
    for (const name of ['佐藤はな', '鈴木花', 'はな', '山田花子 (佐藤はな、鈴木花)']) assert.deepEqual(targets(store, name), [['one', '/actresses/x1']], name);

    store.recordTaxonomyBatch([page('高橋一 (田中花子)', 'two', own('高橋一')), page('田中花子', 'two', own('田中花子'))]);
    assert.ok(same(store, '高橋一', '田中花子'), 'a site may have a page for each stage name');
    assert.equal(targets(store, '高橋一').length, 2);

    store.absorbWorkDetail('JFX-201', 'three', { actors: ['伊藤三 (渡辺三郎)'] });
    assert.ok(same(store, '伊藤三', '渡辺三郎'));
  });

  test('stay out where the source has another page for that name, and when they are said of two people', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('高橋二 (鈴木花)', 'one', '/actresses/x3'), page('鈴木花', 'one', '/actresses/x4'), page('鈴木花', 'two', own('鈴木花')), page('Hana Suzuki', 'two', own('鈴木花'))]);
    assert.equal(same(store, '高橋二', '鈴木花'), false);
    assert.ok(same(store, 'Hana Suzuki', '鈴木花'));

    store.recordTaxonomyBatch([page('山田花子 (佐藤はな)', 'one', '/actresses/x1'), page('佐藤一 (佐藤はな)', 'one', '/actresses/x2')]);
    assert.equal(same(store, '山田花子', '佐藤一'), false);
    assert.equal(same(store, '山田花子', '佐藤はな'), false);
  });

  test('of one word say nothing once somebody has a page by them, and a remark never does', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田はな (はな、新人)', 'one', '/actresses/x1'), page('佐藤はな', 'two', '/models/h2/')]);
    assert.ok(same(store, '山田はな', 'はな'));
    assert.equal(same(store, '山田はな', '新人'), false);
    store.recordTaxonomyBatch([page('はな', 'two', '/models/h1/'), page('佐藤はな (新人、はな)', 'one', '/actresses/x2')]);
    assert.deepEqual(store.groups(), []);
  });

  test('join nobody behind a word that stands for a name', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('素人 (山田花子)', 'one', '/actresses/x1'), page('素人 (佐藤花)', 'two', '/models/h1/')]);
    assert.deepEqual(store.groups(), []);
    store.recordTaxonomyBatch([page('山田花子', 'one', '/actresses/x2'), page('佐藤花', 'one', '/actresses/x3')]);
    assert.deepEqual(targets(store, '山田花子'), [['one', '/actresses/x2']]);
  });

  test('do not say who a label is about; a search may ask by them where nothing is known of the name before them', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('鈴木花', 'one', '/ja/actresses/x4'), page('Hana Suzuki', 'one', '/en/actresses/x4'), page('高橋二 (鈴木花)', 'one', '/ja/actresses/x3')]);
    assert.ok(same(store, '高橋二 (鈴木花)', '高橋二'));
    assert.equal(store.shown('person', '高橋二 (鈴木花)', 'en'), '高橋二 (鈴木花)');
    assert.deepEqual(targets(store, '高橋二 (鈴木花)'), [['one', '/ja/actresses/x3']]);
    assert.equal(same(store, '佐藤三 (鈴木花)', '鈴木花'), false);
    assert.deepEqual(targets(store, '佐藤三 (鈴木花)'), targets(store, 'Hana Suzuki'));
    assert.equal(targets(store, '佐藤三 (鈴木花)').length, 1);
    const index = createNameIndex(store.groups());
    for (const label of ['高橋二 (鈴木花)', '佐藤三 (鈴木花)', '鈴木花 (高橋二)']) assert.equal(index.key('person', label), store.keyOf('person', label), label);
  });
});

describe('one spelling, several people', () => {
  test('a name on two pages of one source belongs to both and joins neither', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('Hana Sato', 'one', '/en' + own('佐藤花')), page('Hana Sato', 'one', '/en' + own('佐藤華菜'))]);
    assert.equal(same(store, '佐藤花', '佐藤華菜'), false);
    assert.equal(same(store, '佐藤花', 'Hana Sato'), false);
    assert.equal(targets(store, 'Hana Sato').length, 2);
    assert.equal(targets(store, '佐藤花').length, 1);
  });

  test('two pages of one source with nothing to tell them apart are of one person, and both are asked', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch(['p1', 'p2'].flatMap((id) => [page('山田花子', 'one', '/cn/actresses/' + id), page('Hanako Yamada', 'one', '/en/actresses/' + id)]));
    store.recordTaxonomyBatch([page('山田花子', 'two', own('山田はな子'))]);
    for (const name of ['山田花子', '山田はな子', 'Hanako Yamada']) assert.deepEqual(targets(store, name).map(([, address]) => address), ['/cn/actresses/p1', '/cn/actresses/p2', own('山田はな子')], name);

    store.recordTaxonomyBatch([page('佐藤一', 'one', '/cn/actresses/s1'), page('Hajime Sato', 'one', '/en/actresses/s1'), page('佐藤一', 'one', '/cn/actresses/s2'), page('Kazu Sato', 'one', '/en/actresses/s2')]);
    assert.equal(same(store, 'Hajime Sato', 'Kazu Sato'), false);
    assert.equal(targets(store, '佐藤一').length, 2);
  });

  test('a page under the wrong name takes nobody apart: a name stays where it stands alone', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('山田花子', 'one', '/cn/actresses/a1'),
      page('Hanako Yamada', 'one', '/en/actresses/a1'),
      page('佐藤桜', 'one', '/cn/actresses/b1'),
      page('Sakura Sato', 'one', '/en/actresses/b1'),
      page('佐藤桜', 'one', '/cn/actresses/a1'),
    ]);
    assert.ok(same(store, '佐藤桜', 'Sakura Sato'));
    assert.ok(same(store, '山田花子', 'Hanako Yamada'));
    assert.equal(same(store, '山田花子', '佐藤桜'), false);
    assert.deepEqual(targets(store, '佐藤桜'), [['one', '/cn/actresses/b1']]);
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

  test('a full name in Latin letters alone does not make two people one', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([
      page('山田花子', 'one', '/cn/actresses/a1'),
      page('Hanako Yamada', 'one', '/en/actresses/a1'),
      page('山田華子', 'two', '/cn/actresses/b1'),
      page('Hanako Yamada', 'two', '/en/actresses/b1'),
    ]);
    assert.equal(same(store, '山田花子', '山田華子'), false);
    assert.deepEqual(targets(store, 'Hanako Yamada'), [['one', '/cn/actresses/a1'], ['two', '/cn/actresses/b1']]);
  });

  test('nor does a source that has only that name, and no page, for a film of each', () => {
    const store = new EntityStore(file);
    ['山田花子', '山田華子'].forEach((name, index) => say(store, `JFX-21${index}`, [name, own(name)], 'Hanako Yamada'));
    assert.equal(same(store, '山田花子', '山田華子'), false);
    for (const name of ['山田花子', '山田華子']) assert.deepEqual(targets(store, name), [['one', own(name)]], name);
    assert.equal(same(store, 'Hanako Yamada', '山田花子') || same(store, 'Hanako Yamada', '山田華子'), false);
  });

  test('a single word on several pages of a source is nobody in particular, and all of them are asked', () => {
    const store = new EntityStore(file);
    const entries = [page('山田花子', 'one', '/cn/actresses/p4'), ...['p1', 'p2', 'p3', 'p4'].map((id) => page('Hana', 'one', '/en/actresses/' + id))];
    store.recordTaxonomyBatch(entries);
    assert.equal(same(store, '山田花子', 'Hana'), false);
    assert.deepEqual(targets(store, 'Hana').map(([, address]) => address.slice(-2)), ['p1', 'p2', 'p3', 'p4']);
    assert.deepEqual(targets(store, '山田花子'), [['one', '/cn/actresses/p4']]);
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
    for (const language of ['cn', 'en']) store.gone('person', 'one', `/${language}/actresses/a1`);
    assert.deepEqual(targets(store, 'Hanako Yamada'), [['one', '/en/actresses/a2']]);
  });
});

describe('a page that is gone', () => {
  test('leaves the names it told to be one together, and they get the next page together', () => {
    const store = new EntityStore(file);
    const names = ['山田花子', 'Hanako Yamada', '山田はな', 'Hanako Y.', 'ハナコ', 'Hana'];
    store.recordTaxonomyBatch(names.map((name) => page(name, 'one', '/actresses/hanako')));
    store.recordTaxonomyBatch([page('片商一', 'one', '/makers/m1', 'studio'), page('Studio', 'one', '/makers/m1', 'studio')]);
    store.gone('person', 'one', '/actresses/hanako');
    store.gone('studio', 'one', '/makers/m1');
    for (const known of [store, new EntityStore(file)]) {
      for (const name of names) {
        assert.ok(same(known, '山田花子', name), name);
        assert.deepEqual(targets(known, name), [], name);
      }
      assert.ok(same(known, '片商一', 'Studio', 'studio'));
    }
    store.recordTaxonomyBatch([page('山田花子', 'one', '/actresses/hanako-2')]);
    for (const name of names) assert.deepEqual(targets(store, name), [['one', '/actresses/hanako-2']], name);
  });

  test('is asked again once the source shows it, not because an old title mentions it', () => {
    const detail = { workId: 'w1', ...work(['山田花子', '/actresses/hanako']) };
    const titles = { detailedWorks: () => [{ source: 'one', workId: 'w1', titleId: 'JFX-203' }] };
    const store = new EntityStore(file);
    store.absorbWorkDetail('JFX-203', 'one', detail);
    store.gone('person', 'one', '/actresses/hanako');
    const later = new EntityStore(file);
    later.hydrateFromCore(titles, { catalog: { work: () => detail } });
    assert.deepEqual(targets(later, '山田花子'), []);
    later.absorbWorkDetail('JFX-203', 'one', detail);
    assert.deepEqual(targets(later, '山田花子'), [['one', '/actresses/hanako']]);

    rmSync(file);
    const anew = new EntityStore(file);
    anew.hydrateFromCore(titles, { catalog: { work: () => detail } });
    assert.deepEqual(targets(anew, '山田花子'), [['one', '/actresses/hanako']], 'nobody said it was gone');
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

  test('names side by side in one cast are of two, unless more titles have either as the only one', () => {
    const store = new EntityStore(file);
    say(store, 'JFX-212', '山田花子', '佐藤一');
    assert.ok(same(store, '山田花子', '佐藤一'));
    store.absorbWorkDetail('JFX-212', 'three', work(['佐藤一'], ['山田花子']));
    assert.equal(same(store, '山田花子', '佐藤一'), false);
    // The file does not say so, the stored titles do.
    const stored = [['one', ['山田花子']], ['two', ['佐藤一']], ['three', ['佐藤一', '山田花子']]].map(([from, cast]) => ({ source: from, workId: 'w1', titleId: 'JFX-212', cast }));
    const later = new EntityStore(file);
    later.hydrateFromCore({ detailedWorks: () => stored }, { catalog: { work: (from) => ({ actors: stored.find((entry) => entry.source === from).cast }) } });
    assert.equal(same(later, '山田花子', '佐藤一'), false);

    // A source that lists both names of one person.
    for (const id of ['JFX-213', 'JFX-214']) say(store, id, '山田花子', '佐藤一');
    assert.ok(same(store, '山田花子', '佐藤一'));
    for (const id of ['JFX-213', 'JFX-214']) store.absorbWorkDetail(id, 'three', work(['佐藤一'], ['山田花子']));
    assert.equal(same(store, '山田花子', '佐藤一'), false);
    // Put right, and one person in two scripts is no pair.
    for (const id of ['JFX-212', 'JFX-213']) store.absorbWorkDetail(id, 'three', work(['佐藤一']));
    assert.ok(same(store, '山田花子', '佐藤一'));
    say(store, 'JFX-215', '鈴木花', 'Hana Suzuki');
    store.absorbWorkDetail('JFX-215', 'three', work(['鈴木花'], ['Hana Suzuki']));
    assert.ok(same(store, '鈴木花', 'Hana Suzuki'));
  });

  test('does not count against pages that tell two people apart', () => {
    const store = new EntityStore(file);
    store.absorbWorkDetail('JFX-206', 'one', work(['山田花子', '/models/h1/']));
    store.absorbWorkDetail('JFX-206', 'two', work(['佐藤一', '/en/actresses/sato']));
    assert.ok(same(store, '山田花子', '佐藤一'));
    store.recordTaxonomyBatch([page('山田花子', 'two', '/cn/actresses/hanako')]);
    assert.equal(same(store, '山田花子', '佐藤一'), false);
  });

  test('may have a page for each of two stage names; one title alone may be wrong about that', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch(['山田花子', '佐藤はな'].map((name) => page(name, 'one', own(name))));
    say(store, 'JFX-207', ['山田花子', own('山田花子')], ['佐藤はな', '/models/h1/']);
    assert.equal(same(store, '山田花子', '佐藤はな'), false);
    say(store, 'JFX-208', ['山田花子', own('山田花子')], ['佐藤はな', '/models/h1/']);
    assert.ok(same(store, '山田花子', '佐藤はな'));
    assert.deepEqual(targets(store, '山田花子').map(([key]) => key), ['one', 'one', 'two']);
    assert.deepEqual(targets(store, '山田花子'), targets(store, '佐藤はな'));
  });

  test('a few wrong titles neither join nor part anybody', () => {
    const store = new EntityStore(file);
    for (let i = 0; i < 12; i += 1) say(store, `JFX-41${i}`, ['山田花子', own('山田花子')], ['佐藤はな', own('佐藤はな')]);
    ['鈴木一', '高橋二', '田中三郎'].forEach((other, i) => say(store, `JFX-42${i}`, ['山田花子', own('山田花子')], [other, own(other)]));
    assert.ok(same(store, '山田花子', '佐藤はな'));
    for (const other of ['鈴木一', '高橋二', '田中三郎']) assert.equal(same(store, '山田花子', other), false, other);
  });

  test('a title that is put right parts them again, after a restart too', () => {
    const store = new EntityStore(file);
    say(store, 'JFX-209', '山田花子', '佐藤一');
    assert.ok(same(store, '山田花子', '佐藤一'));
    store.absorbWorkDetail('JFX-209', 'two', work(['山田花子']));
    for (const known of [store, new EntityStore(file)]) assert.equal(same(known, '山田花子', '佐藤一'), false);

    say(store, 'JFX-211', '高橋二', '鈴木三');
    assert.ok(same(store, '高橋二', '鈴木三'));
    store.absorbWorkDetail('JFX-211', 'two', work(['鈴木三'], ['高橋二']));
    for (const known of [store, new EntityStore(file)]) assert.equal(same(known, '高橋二', '鈴木三'), false);
  });

  test('a stand-in for people without a name does not make them one, on the list or not', () => {
    for (const nobody of ['Unknown', 'Whoever']) {
      const store = new EntityStore(join(dir, nobody + '.json'));
      ['山田花子', '佐藤一', '鈴木三'].forEach((name, index) => {
        say(store, `JFX-30${index}`, [nobody, '/actresses/unknown'], [name, own(name)]);
        assert.deepEqual(store.groups(), [], `${nobody}, ${index + 1} titles`);
      });
    }
  });

  test('a word that a label gives as another name needs one title only', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('はなこ', 'one', '/models/h1/'), page('Hana', 'one', '/en/models/h1/'), page('花子 (はなこ)', 'two', '/actresses/x1')]);
    assert.equal(same(store, '花子', 'はなこ'), false);
    say(store, 'JFX-210', 'Hana', '花子 (はなこ)');
    assert.ok(same(store, '花子', 'はなこ'));
    assert.deepEqual(targets(store, '花子').map(([key]) => key), ['one', 'two']);
  });

  test('of a studio, its labels stay out, and an uploader is no performer', () => {
    const store = new EntityStore(file);
    const made = (id, one, two) => [['one', one], ['two', two]].forEach(([from, studio]) => store.absorbWorkDetail(id, from, { studio }));
    for (let i = 0; i < 3; i += 1) made(`JFX-50${i}`, '片商一', 'Studio One');
    made('JFX-510', '片商一', 'Studio One Gold');
    assert.ok(same(store, '片商一', 'Studio One', 'studio'));
    assert.equal(same(store, '片商一', 'Studio One Gold', 'studio'), false);

    store.absorbWorkDetail('JFX-511', 'one', { authors: ['Studio One'] });
    store.absorbWorkDetail('JFX-511', 'two', work(['山田花子']));
    assert.equal(same(store, '山田花子', 'Studio One'), false);
  });
});

describe('the names shown', () => {
  test('are those most sources use, then the ones in characters throughout, and last those only in brackets', () => {
    const store = new EntityStore(file);
    store.recordTaxonomyBatch([page('山田はな (佐藤花子)', 'one', '/actresses/x1'), page('山田花', 'one', '/cn/actresses/x1'), page('山田はな', 'two', own('山田はな'))]);
    assert.deepEqual(store.namesOf('person', '山田花'), ['山田はな', '山田花', '佐藤花子']);
    store.recordTaxonomyBatch([page('山田花', 'three', '/models/h1/')]);
    assert.deepEqual(store.namesOf('person', '山田花'), ['山田花', '山田はな', '佐藤花子']);
  });

  test('are written with a space and not in capitals, whichever came first', () => {
    const spellings = ['HanakoYamada', 'HANAKO YAMADA', 'Hanako Yamada', 'hanako yamada'];
    for (const list of [spellings, [...spellings].reverse()]) {
      const store = new EntityStore(join(dir, list[0] + '.json'));
      store.recordTaxonomyBatch(list.map((name) => page(name, 'one', '/en/actresses/x')));
      assert.deepEqual(store.knownNames('person'), ['Hanako Yamada']);
    }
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

    // What was learnt last had not been written when the application ended.
    const written = readFileSync(file, 'utf8');
    store.recordTaxonomyBatch([page('高橋一葉', 'one', '/cn/actresses/t1'), page('Kazuha Takahashi', 'one', '/en/actresses/t1')]);
    const seen = store.revision;
    writeFileSync(file, written);
    assert.ok(new EntityStore(file).revision > seen, 'no number stands for two states of the names');
  });

  test('gives the same people whatever the order and wherever a restart comes in between', () => {
    let seed = 7;
    const dice = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = (list) => list[dice(list.length)];
    const names = ['山田花子', '山田はな', '佐藤花', 'はな', '花', '鈴木一', 'Hanako Yamada', 'Hana Yamada', 'Hana', 'Hajime Suzuki'];
    let joined = 0;
    for (let round = 0; round < 40; round += 1) {
      const facts = Array.from({ length: 12 }, () => {
        const entry = page(dice(5) ? pick(names) : `${pick(names)} (${pick(names)})`, pick(['one', 'two']), dice(4) ? `/cn/actresses/p${dice(5)}` : own(pick(names)));
        return { learn: (store) => store.recordTaxonomyBatch([entry]) };
      });
      for (let title = 0; title < 5; title += 1) {
        for (const source of ['one', 'two', 'three']) {
          const said = { workId: 'w' + title, ...work([pick(names)]) };
          facts.push({ stored: { source, workId: said.workId, titleId: 'JFX-' + title, said }, learn: (store) => store.absorbWorkDetail('JFX-' + title, source, said) });
        }
      }
      const learn = (order, restarts) => {
        const path = join(dir, `${round}-${restarts}.json`);
        const stored = [];
        let store = new EntityStore(path);
        for (const fact of order) {
          fact.learn(store);
          if (fact.stored) stored.push(fact.stored);
          if (!restarts || dice(6)) continue;
          store = new EntityStore(path);
          store.hydrateFromCore({ detailedWorks: () => stored }, { catalog: { work: (source, workId) => stored.find((entry) => entry.source === source && entry.workId === workId).said } });
        }
        return { groups: store.groups(), pages: names.map((name) => targets(store, name)) };
      };
      const first = learn(facts, false);
      const shuffled = facts.map((fact) => [dice(1000), fact]).sort(([a], [b]) => a - b).map(([, fact]) => fact);
      assert.deepEqual(learn(shuffled, true), first, `round ${round}`);
      joined += first.groups.length;
    }
    assert.ok(joined > 40, 'something was joined in most rounds');
  });

  test('of an older build: the names of a page are taken over, but not people joined because they read alike', () => {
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
              // Two people of one spelling in Latin letters: each had the pages of both.
              鈴木花子: { one: '/cn/actresses/hanako-suzuki', three: `/cn${own('鈴木花子')}` },
              鈴木華子: { one: '/cn/actresses/hanako-suzuki', three: `/cn${own('鈴木花子')}` },
            },
            display: { 山田花子: '山田花子', hanakoyamada: 'Hanako Yamada', sakura: 'Sakura', 佐藤一: '佐藤一', '佐藤(一男)': '佐藤 (一男)', 鈴木花子: '鈴木花子', 鈴木華子: '鈴木華子' },
            aliases: { 佐藤一: ['satohajime'], satohajime: ['佐藤一'], 鈴木花子: ['鈴木華子'], 鈴木華子: ['鈴木花子'] },
          },
          studio: { paths: { 'das!': { one: '/makers/das' }, das: { two: '/makers/das' } }, display: { 'das!': 'DAS!', das: 'das' }, aliases: {} },
        },
      }),
    );
    const store = new EntityStore(file);
    assert.deepEqual(targets(store, 'Hanako Yamada'), [['one', '/cn/actresses/hanako-yamada'], ['two', '/models/h1/']]);
    assert.ok(same(store, 'Sakura', '櫻井'));
    assert.equal(same(store, 'Sato Hajime', '佐藤一'), false);
    assert.equal(same(store, '鈴木花子', '鈴木華子'), false);
    assert.deepEqual(targets(store, '鈴木花子'), [['three', `/cn${own('鈴木花子')}`]]);
    assert.deepEqual(targets(store, '鈴木華子'), []);
    assert.deepEqual(targets(store, 'Das!', 'studio'), [['one', '/makers/das'], ['two', '/makers/das']]);
    assert.ok(store.knownNames('person').includes('佐藤') && !store.knownNames('person').some((name) => name.includes('(')));
  });

  test('that could not be written is written with the next thing learnt; what is known holds meanwhile', () => {
    const folder = join(dir, 'later');
    writeFileSync(folder, 'in the way');
    let told = 0;
    const store = new EntityStore(join(folder, 'entities.json'), () => (told += 1));
    assert.ok(store.recordTaxonomyBatch([page('山田花子', 'one', '/cn/actresses/x'), page('Hanako Yamada', 'one', '/en/actresses/x')]));
    assert.ok(same(store, '山田花子', 'Hanako Yamada'));
    assert.equal(told, 1);
    rmSync(folder);
    mkdirSync(folder);
    store.recordTaxonomyBatch([page('山田花子', 'one', '/cn/actresses/x')]);
    assert.ok(same(new EntityStore(join(folder, 'entities.json')), '山田花子', 'Hanako Yamada'));
  });

  test('a damaged one is as good as none', () => {
    for (const text of ['', '{', '[]', '{"version":3}', '{"version":1,"kinds":{"person":{"paths":[1],"display":5,"aliases":{"a":7}}}}', '{"version":2,"kinds":{"person":{"names":3,"pages":{"one":[4]},"also":{"a":{"b":5}}}},"titles":{"JFX-1":6}}']) {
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
