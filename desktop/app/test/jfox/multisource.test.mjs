// Multi-source home shelves filter (?source=) and edition label helpers.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { editionOfWork } from '../../dist/jfox/streams.js';
import { observe } from '../../dist/jfox/titles.js';
import { installFromMock, jfoxClient } from './client.mjs';
import { startTestBackend } from './harness.mjs';

describe('multi-source helpers and ?source= filter', () => {
  let t, api;

  before(async () => {
    t = await startTestBackend();
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, t.mock, ['jfoxmock', 'jfoxmock-meta']);
  });
  after(() => t?.stop());

  test('editionOfWork maps workId suffixes to readable labels', () => {
    assert.equal(editionOfWork('jfx-458-chinese-subtitle'), '中字');
    assert.equal(editionOfWork('jfx-458-c'), '中字');
    assert.equal(editionOfWork('jfx-458-uncensored-leak'), '无码流出');
    assert.equal(editionOfWork('jfx-458-uncensored-leaked'), '无码流出');
    assert.equal(editionOfWork('jfx-458-uncensored'), '无码');
    assert.equal(editionOfWork('jfx-458-english-subtitle'), '英字');
    assert.equal(editionOfWork('jfx-458'), undefined);
  });

  test('R4b ?source= filters shelves to the requested source or returns empty for an unknown one', async () => {
    const unknown = await api.get('/api/v1/jfox/home/shelves?kind=live-action&source=nonexistent');
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.json, { todayHot: [], shelves: [], studios: [] });

    const single = await api.get('/api/v1/jfox/home/shelves?kind=live-action&source=jfoxmock');
    assert.equal(single.status, 200);
    assert.ok(Array.isArray(single.json.todayHot));
    assert.ok(Array.isArray(single.json.shelves));
    // Only studios its titles name: the mock names one, in the details of a title, so none until those are read.
    assert.deepEqual(single.json.studios, []);
    const { title } = (await api.get('/api/v1/jfox/titles/MOCK-101')).json;
    assert.equal(title.studio, 'JFox Mock Pictures');
    const known = await api.get('/api/v1/jfox/home/shelves?kind=live-action&source=jfoxmock');
    assert.deepEqual(known.json.studios, [title.studio]);
  });

  test('observe extracts actors/authors fallback, series, director, studio/publisher, and namespaced tags cleanly', () => {
    const sourceInfo = {
      key: 'mock',
      version: '1.1.0',
      order: 0,
      role: 'video',
      category: 'jav',
      language: 'zh',
      enabled: true,
      liveAction: true,
      browserMode: false,
      capabilities: new Set(['detail']),
      manifest: {},
      address: null,
    };
    const seen = observe(
      {
        workId: 'jfx-458',
        workCode: 'JFX-458',
        title: 'Test',
        actors: ['山田花子'],
        authors: ['Ignored Author'],
        series: 'Night Series',
        director: 'Taro',
        publisher: 'Studio One Label',
        tags: [
          { namespace: 'genre', label: '巨乳' },
          { namespace: 'actor', label: '山田花子' },
          { namespace: 'director', label: 'Taro' },
          { namespace: 'studio', label: 'Studio One' },
          { namespace: 'series', label: 'Night Series' },
        ],
      },
      sourceInfo,
    );
    assert.deepEqual(seen.cast, ['山田花子']);
    assert.equal(seen.series, 'Night Series');
    assert.equal(seen.director, 'Taro');
    assert.equal(seen.studio, 'Studio One Label');
    assert.deepEqual(seen.genres, ['巨乳']);

    const fallback = observe(
      {
        workId: 'mock-001',
        title: 'Fallback',
        authors: ['Alice'],
        tags: [
          { namespace: 'studio', label: 'Studio Two' },
          { namespace: 'director', label: 'Ken' },
          { namespace: 'series', label: 'Solo' },
          { namespace: 'genre', label: '剧情' },
        ],
      },
      sourceInfo,
    );
    assert.deepEqual(fallback.cast, ['Alice']);
    assert.equal(fallback.studio, 'Studio Two');
    assert.equal(fallback.director, 'Ken');
    assert.equal(fallback.series, 'Solo');
    assert.deepEqual(fallback.genres, ['剧情']);
  });

  test('R3b /catalog/facets exposes series and directors arrays', async () => {
    const res = await api.get('/api/v1/jfox/catalog/facets?kind=live-action');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json.series));
    assert.ok(Array.isArray(res.json.directors));
  });
});
