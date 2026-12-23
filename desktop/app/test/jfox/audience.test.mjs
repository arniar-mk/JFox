// Who each JFox route is for (spec M8 2.1): the routes that change what the app is are for
// the computer only; M10's phone listener registers the others. The list is exact.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestBackend } from './harness.mjs';

describe('route audiences', () => {
  let t;
  before(async () => {
    t = await startTestBackend();
  });
  after(() => t?.stop());

  test("the 'computer' audience is exactly R13-R18, R21, R25-R27, R29-R31, R34-R36, R38-R41 and R44", () => {
    assert.deepEqual(t.backend.hooks.routesFor('computer'), [
      { method: 'POST', url: '/api/v1/jfox/sources/:id/enabled' },
      { method: 'POST', url: '/api/v1/jfox/sources/:id/check' },
      { method: 'POST', url: '/api/v1/jfox/sources/:id/verify' },
      { method: 'DELETE', url: '/api/v1/jfox/sources/:id' },
      { method: 'POST', url: '/api/v1/jfox/repositories/inspect' },
      { method: 'POST', url: '/api/v1/jfox/repositories/install' },
      { method: 'POST', url: '/api/v1/jfox/subtitles/sync' },
      { method: 'POST', url: '/api/v1/jfox/subtitles/import' },
      { method: 'POST', url: '/api/v1/jfox/subtitles/remove' },
      { method: 'POST', url: '/api/v1/jfox/subtitles/restore' },
      { method: 'POST', url: '/api/v1/jfox/lock/passcode' },
      { method: 'GET', url: '/api/v1/jfox/network' },
      { method: 'POST', url: '/api/v1/jfox/network' },
      { method: 'POST', url: '/api/v1/jfox/app/restart' },
      { method: 'GET', url: '/api/v1/jfox/update' },
      { method: 'POST', url: '/api/v1/jfox/update/check' },
      { method: 'POST', url: '/api/v1/jfox/update/automatic' },
      { method: 'POST', url: '/api/v1/jfox/phone-access/enabled' },
      { method: 'POST', url: '/api/v1/jfox/phone-access/devices/:id/approve' },
      { method: 'POST', url: '/api/v1/jfox/phone-access/devices/:id/decline' },
      { method: 'POST', url: '/api/v1/jfox/phone-access/devices/:id/remove' },
    ]);
  });

  test("every other JFox route is 'any', and every JFox route is on the outside list with its HEAD, except the event stream", () => {
    const any = t.backend.hooks.routesFor('any').map(({ method, url }) => method + ' ' + url);
    assert.deepEqual(any, [
      'GET /api/v1/jfox/catalog',
      'GET /api/v1/jfox/catalog/features',
      'GET /api/v1/jfox/catalog/vocabulary',
      'GET /api/v1/jfox/catalog/facets',
      'GET /api/v1/jfox/catalog/facets/search',
      'GET /api/v1/jfox/actresses',
      'GET /api/v1/jfox/catalog/names',
      'GET /api/v1/jfox/home',
      'GET /api/v1/jfox/home/shelves',
      'POST /api/v1/jfox/titles/summaries',
      'GET /api/v1/jfox/titles/:id',
      'POST /api/v1/jfox/titles/:id/similar/more',
      'POST /api/v1/jfox/titles/search',
      'GET /api/v1/jfox/titles/:id/streams',
      'GET /api/v1/jfox/play/:streamId',
      'GET /api/v1/jfox/covers/:titleId',
      'GET /api/v1/jfox/stills/:titleId/:index',
      'GET /api/v1/jfox/sources',
      'GET /api/v1/jfox/subtitles/library',
      'GET /api/v1/jfox/subtitles/package',
      'POST /api/v1/jfox/subtitles/search',
      'GET /api/v1/jfox/lock',
      'POST /api/v1/jfox/lock/verify',
      'GET /api/v1/jfox/phone-access',
      'GET /api/v1/jfox/user-state',
      'POST /api/v1/jfox/user-state',
      'POST /api/v1/jfox/lock/unlock',
      'POST /api/v1/jfox/lock/lock',
      'GET /api/v1/jfox/events',
    ]);
    const table = t.backend.hooks.table;
    for (const { method, url } of [...t.backend.hooks.routesFor('any'), ...t.backend.hooks.routesFor('computer')]) {
      assert.equal(table.classify(method, url), 'outside', method + ' ' + url);
      if (method === 'GET') assert.equal(table.classify('HEAD', url), url === '/api/v1/jfox/events' ? 'closed' : 'outside', 'HEAD ' + url);
    }
    // Fastify has no HEAD route for it either (a HEAD of a hijacked reply is never answered).
    assert.ok(!t.backend.hooks.reported.some((route) => route.method === 'HEAD' && route.url === '/api/v1/jfox/events'));
    assert.ok(t.backend.hooks.reported.some((route) => route.method === 'HEAD' && route.url === '/api/v1/jfox/play/:streamId'));
  });
});
