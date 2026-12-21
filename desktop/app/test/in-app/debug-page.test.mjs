// The developer debug page against the mock source, in the app's own debug window: every
// button's function (add a repository address, preview, confirm the install, enable and
// disable, check for an update, uninstall, feed, next page, search, detail, streams, play,
// stop, event loop). The suite calls the same functions the buttons call
// (window.jfoxDebug.actions); it sends no input events. Runs inside the app with
// --jfox-mock: pnpm test:app.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { backend, debugAction, debugPage, desktopRoot, inPage, parameters, shell, until } from './helpers.mjs';

const shotsDir = typeof parameters.shotsDir === 'string' ? parameters.shotsDir : join(desktopRoot, '.tmp', 'shots');

const ok = (result, label) => {
  assert.ok(!result?.__error, label + ': ' + JSON.stringify(result?.__error));
  return result;
};

describe('the debug page against the mock source', () => {
  let page;
  let mock;

  test('opens with the shell facts and the mock repository address filled in', async () => {
    mock = shell.mock;
    assert.ok(mock, 'the app was started with --jfox-mock');
    page = await debugPage();
    assert.equal(new URL(page.webContents.getURL()).pathname, '/__jfox/debug/');
    const view = await inPage(
      page,
      `({
        repository: document.querySelector('#repository-url').value,
        facts: document.querySelector('#facts').textContent,
        actions: Object.keys(window.jfoxDebug.actions).sort(),
        wired: [...document.querySelectorAll('[data-action]')].map((node) => node.dataset.action).concat([...document.querySelectorAll('[data-submit]')].map((node) => node.dataset.submit)),
        hls: typeof window.Hls === 'function' && window.Hls.isSupported(),
      })`,
    );
    assert.equal(view.repository, mock.repositoryUrl);
    assert.match(view.facts, /mock source/);
    assert.match(view.facts, /runner-lock ok, sqlite ok, runner ok, key ok/);
    for (const action of view.wired) assert.ok(view.actions.includes(action), 'a control calls the unknown action ' + action);
    assert.equal(view.hls, true, 'hls.js loaded under the CSP and MSE is available');
  });

  test('with every source removed through the page, it lists zero sources', async () => {
    // Suites that ran before this one in the same app (window) may have installed some.
    for (const source of ok(await debugAction(page, 'refreshSources'), 'sources')) ok(await debugAction(page, 'uninstall', { source: source.source }), 'uninstall ' + source.source);
    assert.deepEqual(ok(await debugAction(page, 'refreshSources'), 'sources'), []);
  });

  test('the repository address lists the mock plugins with version and SHA-256', async () => {
    const listing = ok(await debugAction(page, 'listRepository', { url: mock.repositoryUrl }), 'list');
    assert.equal(listing.entries.length, 7);
    const rows = await inPage(page, "document.querySelectorAll('#repository-entries [data-action=preview]').length");
    assert.equal(rows, 7);
  });

  test('preview shows the exact bytes, their SHA-256 and the permissions; nothing is installed yet', async () => {
    const candidate = ok(await debugAction(page, 'preview', { key: 'jfoxmock' }), 'preview');
    assert.equal(candidate.sha256, mock.repository.plugins.v1.sha256);
    assert.ok(candidate.permissions.added.includes('network:site.jfox-mock.test'));
    const box = await inPage(page, "({ text: document.querySelector('#preview').textContent, confirm: Boolean(document.querySelector('#preview [data-action=install]')) })");
    assert.ok(box.text.includes(candidate.sha256));
    assert.ok(box.text.includes('network:site.jfox-mock.test'));
    assert.equal(box.confirm, true);
    assert.deepEqual(ok(await debugAction(page, 'refreshSources'), 'sources'), []);
  });

  test('"Confirm install" installs it; the source is enabled and listed', async () => {
    const result = ok(await debugAction(page, 'install'), 'install');
    assert.deepEqual([result.source, result.status], ['jfoxmock', 'completed']);
    const sources = ok(await debugAction(page, 'refreshSources'), 'sources');
    assert.deepEqual(sources.map((item) => [item.source, item.enabled]), [['jfoxmock', true]]);
    assert.equal(await inPage(page, "document.querySelector('#preview').hidden"), true);
  });

  test('disable and enable', async () => {
    ok(await debugAction(page, 'setEnabled', { source: 'jfoxmock', enabled: 'false' }), 'disable');
    let sources = ok(await debugAction(page, 'refreshSources'), 'sources');
    assert.equal(sources[0].enabled, false);
    const refused = await debugAction(page, 'feed', { source: 'jfoxmock', feed: 'latest' });
    assert.deepEqual([refused.__error?.status, refused.__error?.code], [409, 'CONFIG']);
    ok(await debugAction(page, 'setEnabled', { source: 'jfoxmock', enabled: 'true' }), 'enable');
    sources = ok(await debugAction(page, 'refreshSources'), 'sources');
    assert.equal(sources[0].enabled, true);
  });

  test('the update check answers for the installed version', async () => {
    const result = ok(await debugAction(page, 'checkUpdate', { source: 'jfoxmock' }), 'check update');
    assert.equal(typeof result, 'object');
  });

  test('feed, next page, search and detail return the fixtures; covers load through the media proxy', async () => {
    const first = ok(await debugAction(page, 'feed', { source: 'jfoxmock', feed: 'latest' }), 'feed');
    assert.equal(first.items.length, 5);
    assert.equal(first.items[0].workCode, 'MOCK-101');
    const more = ok(await debugAction(page, 'moreFeed'), 'next page');
    assert.equal(more.items.length, 5);
    assert.equal(await inPage(page, "document.querySelectorAll('#results li').length"), 10);
    const covers = await until(
      () => inPage(page, "(() => { const images = [...document.querySelectorAll('#results img[src]')]; return images.length && images.every((image) => image.complete) ? images.map((image) => image.naturalWidth) : null; })()"),
      { label: 'the covers' },
    );
    assert.ok(covers.length >= 10 && covers.every((width) => width > 0), 'every cover decoded: ' + JSON.stringify(covers));

    const found = ok(await debugAction(page, 'search', { query: 'MOCK-104', source: 'jfoxmock' }), 'search');
    assert.deepEqual(found.items.map((item) => item.workId), ['m104']);
    const keyword = ok(await debugAction(page, 'search', { query: '字幕', source: 'jfoxmock' }), 'keyword search');
    assert.ok(keyword.items.length >= 2);

    const detail = ok(await debugAction(page, 'detail', { source: 'jfoxmock', workId: 'm101' }), 'detail');
    assert.equal(detail.work.workCode, 'MOCK-101');
    assert.deepEqual(detail.chapters.map((chapter) => chapter.chapterId), ['_']);
    assert.equal(await inPage(page, "Boolean(document.querySelector('#detail [data-action=streams]'))"), true);
  });

  test('streams list the reader stream and the choices; HLS plays through hls.js with its worker file', async () => {
    const streams = ok(await debugAction(page, 'streams', { source: 'jfoxmock', workId: 'm101', chapterId: '_' }), 'streams');
    assert.equal(streams.reader.format, 'hls');
    const options = await inPage(page, 'window.jfoxDebug.state.options.map((option) => option.format)');
    assert.ok(options.length >= 4, JSON.stringify(options));
    assert.equal(options[0], 'hls');
    const workerHitsBefore = backend().files.hits()['/__jfox/vendor/hls/hls.worker.js'] ?? 0;
    const started = ok(await debugAction(page, 'play', { index: '0' }), 'play');
    assert.deepEqual([started.format, started.engine], ['hls', 'hls.js']);
    assert.match(started.url, /^\/api\/v1\/media\/[\w-]+$/);
    const status = await until(
      async () => {
        const now = await inPage(page, 'window.jfoxDebug.player()');
        return now.currentTime > 4 && now.totalVideoFrames > 50 ? now : null;
      },
      { timeoutMs: 30_000, label: 'HLS playback' },
    );
    assert.equal(status.mediaError, null);
    assert.deepEqual(status.hlsErrors.filter((error) => error.fatal), []);
    assert.equal(status.worker, 'file', JSON.stringify(status.workerLog));
    assert.ok((backend().files.hits()['/__jfox/vendor/hls/hls.worker.js'] ?? 0) > workerHitsBefore, 'the worker file was fetched from the app');
    assert.ok(status.videoWidth >= 640, 'picture size ' + status.videoWidth);
    // What the page looks like while it plays (the debug window is as tall as a screen; the shot is its top).
    const image = await page.webContents.capturePage();
    mkdirSync(shotsDir, { recursive: true });
    writeFileSync(join(shotsDir, 'debug-page.png'), image.toPNG());
  });

  test('an MP4 choice plays through the media proxy with Range requests', async () => {
    const index = await inPage(page, "window.jfoxDebug.state.options.findIndex((option) => option.format === 'mp4' && option.origin === 'media-choices')");
    assert.ok(index > 0);
    const started = ok(await debugAction(page, 'play', { index: String(index) }), 'play mp4');
    assert.deepEqual([started.format, started.engine], ['mp4', 'video element']);
    const status = await until(
      async () => {
        const now = await inPage(page, 'window.jfoxDebug.player()');
        return now.currentTime > 2 ? now : null;
      },
      { timeoutMs: 30_000, label: 'MP4 playback' },
    );
    assert.equal(status.mediaError, null);
    ok(await debugAction(page, 'stop'), 'stop');
    assert.deepEqual(await inPage(page, 'window.jfoxDebug.player()'), { playing: false });
  });

  test('a browser-mode source works through the Electron browser transport (M6) with zero undeclared contacts', async () => {
    ok(await debugAction(page, 'preview', { key: 'jfoxmock-browser' }), 'preview browser source');
    ok(await debugAction(page, 'install'), 'install browser source');
    const result = ok(await debugAction(page, 'feed', { source: 'jfoxmock-browser', feed: 'scripted' }), 'scripted feed');
    assert.equal(result.items.length, 5);
    assert.equal(result.items[0].workCode, 'MOCK-101');
    const log = await inPage(page, 'window.jfoxDebug.state.log[0]');
    assert.equal(log.status, 200);
  });

  test('uninstall removes a source', async () => {
    ok(await debugAction(page, 'uninstall', { source: 'jfoxmock-browser' }), 'uninstall');
    const sources = ok(await debugAction(page, 'refreshSources'), 'sources');
    assert.deepEqual(sources.map((item) => item.source), ['jfoxmock']);
  });

  test('the event-loop figures are shown', async () => {
    const runtime = ok(await debugAction(page, 'refreshRuntime'), 'runtime');
    assert.ok(runtime.eventLoop.samples > 0);
    assert.match(await inPage(page, "document.querySelector('#runtime').textContent"), /p99 [\d.]+ ms/);
  });

  test("nothing reached a host the plugins do not declare, and the mock's router refused nothing", async () => {
    const summary = await mock.control('GET', '/summary');
    assert.equal(summary.undeclaredHostContacts, 0, JSON.stringify(summary));
    assert.deepEqual(summary.refusedByRouter, []);
  });
});
