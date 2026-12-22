// Milestone M8 end to end, in the real app started with --jfox-mock: the mock repository
// added through JFox's routes, the sources in the window, finding a title by code, HLS and
// MP4 through the play address with seeking and another stream, a source switched off and
// its playback refused, recovery when the site's signed addresses expire, a browser-mode
// source shown as not supported yet, and a needs-verification error that leads to the
// Sources screen and back (spec M8 9, BACKEND item 11). Runs inside the app:
// pnpm test:app --only m8.
//
// Actions go over JFox's own HTTP routes from the test (a session of the test's own). The
// window is the UI's own page, reached by navigation and observed with helpers.inPage
// expressions that read, plus video.play() and setting video.currentTime on JFox's own
// player: no click, no form write. So the install dialog itself is not opened here (its
// address field takes typing); its answer, R17, is checked over HTTP instead.
// The mock's signed stream addresses live 40 s in this suite (streamTtlSeconds).
//
// The window is captured at every step into <shots>/m8/<nn>-<step>.png (desktop/.tmp/shots
// unless test.mjs is told otherwise), for a person to look at.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { backend, debugAction, debugPage, desktopRoot, inPage, installThroughJfox, jfoxSession, parameters, removeEverySource, shell, sleep, until as waitFor, writeOutput } from './helpers.mjs';

const STREAM_TTL_SECONDS = 40;
const capturesDir = join(typeof parameters.shotsDir === 'string' ? parameters.shotsDir : join(desktopRoot, '.tmp', 'shots'), 'm8');

/** What the page's video element is doing now. */
const VIDEO = `(() => {
  const video = document.querySelector('video');
  if (!video) return null;
  return {
    readyState: video.readyState,
    currentTime: video.currentTime,
    paused: video.paused,
    videoWidth: video.videoWidth,
    currentSrc: video.currentSrc,
    error: video.error ? video.error.code : null,
  };
})()`;
const text = (ui) => inPage(ui, 'document.body.innerText');

/**
 * Waits like helpers.until; when the wait fails, what the window showed is kept for a
 * person to look at (desktop/.tmp/m5/m8-<label>.png and .txt).
 */
async function until(check, options) {
  try {
    return await waitFor(check, options);
  } catch (error) {
    const ui = shell.ui;
    if (ui && !ui.isDestroyed()) {
      const name = 'm8-' + String(options?.label ?? 'wait').replace(/[^\w-]+/g, '-').slice(0, 60);
      writeOutput(name + '.png', (await ui.webContents.capturePage()).toPNG());
      writeOutput(name + '.txt', location(ui) + '\n\n' + (await text(ui)));
    }
    throw error;
  }
}
const location = (ui) => ui.webContents.getURL();
const go = async (ui, hash) => {
  await inPage(ui, 'location.hash = ' + JSON.stringify(hash) + '; true');
  await until(() => inPage(ui, 'location.hash === ' + JSON.stringify(hash)), { label: hash });
};
/** Opens the player afresh, as from the title page: a start position is read when the player opens. */
const play = async (ui, titleId, query) => {
  await go(ui, '#/title/' + titleId);
  await until(() => inPage(ui, "!document.querySelector('video')"), { label: 'the player closed' });
  await go(ui, '#/play/' + titleId + '?' + query);
};
/** Brings the element `selector` names to the middle of the window (what a person scrolls to). */
const scrollTo = (ui, selector) => inPage(ui, `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' }); true`);
/** Waits until the window's text holds every one of `words`. */
const shows = (ui, words, options) =>
  until(async () => {
    const page = await text(ui);
    return words.every((word) => page.includes(word));
  }, { label: words.join(' + '), ...options });

let captured = 0;
/**
 * Keeps the window as it is now in <shots>/m8/<nn>-<name>.png, once its fonts and images
 * have loaded (or failed) and the entrance transitions have run.
 */
async function capture(ui, name) {
  if (captured === 0) {
    rmSync(capturesDir, { recursive: true, force: true });
    mkdirSync(capturesDir, { recursive: true });
  }
  await inPage(ui, 'document.fonts.ready.then(() => true)');
  await until(() => inPage(ui, '[...document.images].every((image) => image.complete)'), { label: 'the images of ' + name });
  await sleep(1200);
  const image = await ui.webContents.capturePage();
  assert.ok(!image.isEmpty(), 'capturePage returned an image');
  const file = join(capturesDir, String(++captured).padStart(2, '0') + '-' + name + '.png');
  writeFileSync(file, image.toPNG());
  console.log('# ' + location(ui).replace(/^[^#]*/, '') + ' -> ' + file);
}

describe('M8 end to end in the app window', () => {
  let ui, mock, api;
  let streams;
  /** What the window wrote to its console during the walk (kept in <output>/m8-console.txt). */
  const consoleMessages = [];
  const onConsole = (details) => consoleMessages.push({ level: details.level, message: details.message, source: details.sourceId + ':' + details.lineNumber });
  const stream = (quality) => {
    const found = streams.find((item) => item.quality === quality);
    assert.ok(found, 'a stream ' + quality + ' in ' + JSON.stringify(streams.map((item) => item.quality)));
    return found;
  };
  const enable = async (id, enabled) => assert.equal((await api.post('/api/v1/jfox/sources/' + id + '/enabled', { enabled })).status, 200);

  test('set-up: the window shows the UI build; the mock signs stream addresses for 40 s; no source is installed: Home and Sources say so', async () => {
    ui = shell.ui;
    mock = shell.mock;
    assert.ok(ui && !ui.isDestroyed() && mock, 'the app runs with --jfox-mock');
    assert.equal(await backend().files.uiState(), 'ui-build', 'apps/ui/dist exists');
    ui.webContents.on('console-message', onConsole);
    await mock.control('POST', '/state', { streamTtlSeconds: STREAM_TTL_SECONDS, repoStage: 1, challengeApi: false });
    api = jfoxSession();
    await removeEverySource(api);
    await go(ui, '#/sources');
    await until(() => inPage(ui, "Boolean(document.querySelector('main input[type=url]'))"), { label: 'the address field' });
    await shows(ui, ['No sources yet']);
    await capture(ui, 'sources-no-sources');
    await go(ui, '#/');
    await shows(ui, ['No sources yet', 'Add a source']);
    await capture(ui, 'home-no-sources');
    assert.equal(await inPage(ui, 'document.documentElement.lang'), 'en', 'somebody new starts in English');
  });

  test('1. R17 previews the repository with hosts and permissions (spec M8 5.1); R18 installs jfoxmock and jfoxmock-meta; Home, on screen, follows', async () => {
    const catalog = await api.get('/api/v1/jfox/catalog');
    assert.equal(catalog.status, 200);
    assert.deepEqual(catalog.json.capabilities, { browserSources: true, verificationWindow: true, subtitles: true, subtitleSync: false, phoneAccess: true });

    const inspected = await api.post('/api/v1/jfox/repositories/inspect', { address: mock.repositoryUrl });
    assert.equal(inspected.status, 200, inspected.text);
    assert.equal(inspected.json.status, 'ok');
    const rows = Object.fromEntries(inspected.json.repository.plugins.map((plugin) => [plugin.id, [plugin.state, plugin.role, plugin.hosts, plugin.permissions, plugin.rejection]]));
    assert.deepEqual(rows, {
      jfoxmock: ['new', 'video', ['cdn.jfox-mock.test', 'cdn2.jfox-mock.test', 'site.jfox-mock.test'], ['verification'], null],
      'jfoxmock-browser': ['new', 'video', ['cdn.jfox-mock.test', 'img.jfox-mock.test', 'site.jfox-mock.test'], ['browser', 'verification'], null],
      'jfoxmock-gate': ['new', 'video', ['login.jfox-mock.test', 'site.jfox-mock.test'], ['browser', 'verification', 'session'], null],
      'jfoxmock-meta': ['new', 'metadata', ['site.jfox-mock.test'], [], null],
      'jfoxmock-min015': ['new', 'video', ['site.jfox-mock.test'], [], null],
      'jfoxmock-future': ['incompatible', 'video', [], [], null],
      'jfoxmock-badsha': ['rejected', 'video', [], [], 'checks'],
    });

    const { installed } = await installThroughJfox(api, ['jfoxmock', 'jfoxmock-meta']);
    assert.deepEqual(installed.sources.map((source) => [source.id, source.role, source.enabled]), [['jfoxmock', 'video', true], ['jfoxmock-meta', 'metadata', true]]);
    // Home after adding the sources: their latest titles (what a person lands on). The window
    // has stayed on Home: it follows the sources (their event) without being opened again.
    assert.deepEqual((await api.get('/api/v1/jfox/home?kind=live-action')).json.latest.map((title) => title.id), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105']);
    await shows(ui, ['New on your sources', 'カラーバーの午後', 'MOCK-105'], { timeoutMs: 15_000, label: 'Home shows the latest of the new sources' });
    await capture(ui, 'home-latest');
  });

  test('2. #/sources lists both rows; switching one off and on shows in its row within 5 s (events reach the UI)', async () => {
    await go(ui, '#/sources');
    await shows(ui, ['JFox Mock', 'JFox Mock Info'], { label: 'both source rows' });
    await capture(ui, 'sources-installed');
    const rowOf = (name) => inPage(ui, `[...document.querySelectorAll('li')].map((row) => row.innerText).find((row) => row.split('\\n')[0].trim().startsWith(${JSON.stringify(name)}) && !row.includes('JFox Mock Info')) ?? ''`);
    await enable('jfoxmock', false);
    await until(async () => (await rowOf('JFox Mock')).includes('Off'), { timeoutMs: 5000, label: 'the row says the source is off' });
    await capture(ui, 'sources-off');
    await enable('jfoxmock', true);
    await until(async () => !(await rowOf('JFox Mock')).includes('Off'), { timeoutMs: 5000, label: 'the row says the source is on' });
    await capture(ui, 'sources-on');
  });

  test('3. #/find?q=mock101 finds MOCK-101; #/title/MOCK-101 shows its name and four streams', async () => {
    await go(ui, '#/find?q=mock101');
    await shows(ui, ['MOCK-101'], { timeoutMs: 30_000, label: 'a result with the code MOCK-101' });
    await capture(ui, 'find-mock101');
    await go(ui, '#/title/MOCK-101');
    await shows(ui, ['カラーバーの午後'], { timeoutMs: 30_000, label: 'the name' });
    await until(() => inPage(ui, "document.querySelectorAll('[role=radiogroup] input[type=radio]').length === 4"), { timeoutMs: 30_000, label: 'four streams' });
    await capture(ui, 'title-MOCK-101');
    await scrollTo(ui, '#title-streams');
    await capture(ui, 'title-MOCK-101-streams');
    streams = (await api.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams;
    assert.equal(streams.length, 4);
    // What the list names, in the order R8 gives: each stream by its source and quality.
    const rows = await inPage(ui, "[...document.querySelectorAll('[role=radiogroup] label')].map((row) => row.innerText.replace(/\\s+/g, ' ').trim())");
    assert.deepEqual(rows.map((row, index) => row.startsWith(streams[index].sourceName + ' ' + streams[index].quality)), [true, true, true, true], JSON.stringify(rows));
  });

  test('4. HLS 720P plays through hls.js and seeks; ?t=30 starts paused near 30 s; another stream, MP4 360p, plays', async () => {
    const hls = stream('720p');
    await go(ui, '#/play/MOCK-101?stream=' + encodeURIComponent(hls.id));
    await until(() => inPage(ui, "Boolean(document.querySelector('video')?.currentSrc)"), { timeoutMs: 30_000, label: 'the player attached a source' });
    await inPage(ui, "document.querySelector('video').play().then(() => true, () => false)");
    const playing = await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.readyState >= 3 && now.currentTime > 1 ? now : null;
    }, { timeoutMs: 30_000, label: 'HLS playback' });
    assert.equal(playing.videoWidth, 1280);
    assert.ok(playing.currentSrc.startsWith('blob:'), 'hls.js over MSE: ' + playing.currentSrc);
    assert.equal(playing.error, null);
    await capture(ui, 'play-hls-720p');
    await inPage(ui, "document.querySelector('video').currentTime = 45; true");
    await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.currentTime > 45.5 && now.readyState >= 3 ? now : null;
    }, { timeoutMs: 10_000, label: 'playing past 45 s after the seek' });
    await capture(ui, 'play-hls-720p-seeked-45s');

    await play(ui, 'MOCK-101', 'stream=' + encodeURIComponent(hls.id) + '&t=30');
    const paused = await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.paused && now.readyState >= 2 && Math.abs(now.currentTime - 30) <= 1 ? now : null;
    }, { timeoutMs: 30_000, label: 'paused near 30 s' });
    assert.equal(paused.error, null);
    await capture(ui, 'play-hls-720p-paused-30s');

    const mp4 = stream('MP4 360p (cdn → cdn2)');
    await play(ui, 'MOCK-101', 'stream=' + encodeURIComponent(mp4.id) + '&t=10');
    await until(() => inPage(ui, "(document.querySelector('video')?.readyState ?? 0) >= 2"), { timeoutMs: 30_000, label: 'the MP4 loaded' });
    await inPage(ui, "document.querySelector('video').play().then(() => true, () => false)");
    const mp4Playing = await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.currentTime > 10.5 && now.readyState >= 3 ? now : null;
    }, { timeoutMs: 30_000, label: 'MP4 playback' });
    assert.equal(mp4Playing.videoWidth, 640);
    assert.equal(mp4Playing.error, null);
    await capture(ui, 'play-mp4-360p');
  });

  test('5. a source switched off: its play address is refused, its streams leave the title and the player; on again, they are back', async () => {
    const mp4 = stream('MP4 360p (cdn → cdn2)');
    const address = mp4.playback.url;
    assert.equal((await api.get(address)).status, 307, 'the play address plays while the source is on');
    await enable('jfoxmock', false);
    try {
      const refused = await api.get(address);
      assert.deepEqual([refused.status, refused.json?.error?.code, refused.json?.error?.details?.reason], [409, 'CONFLICT', 'source-disabled']);
      assert.deepEqual((await api.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams, []);
      await go(ui, '#/title/MOCK-101');
      // The metadata source is still on: the way out is to manage the sources, not to add one.
      await shows(ui, ['カラーバーの午後', 'No streams available', 'Manage sources'], { timeoutMs: 30_000 });
      await capture(ui, 'title-source-off');
      await go(ui, '#/play/MOCK-101?stream=' + encodeURIComponent(mp4.id));
      await shows(ui, ['No stream available', 'Sources'], { timeoutMs: 30_000 });
      assert.equal(await inPage(ui, "Boolean(document.querySelector('video'))"), false, 'no player without a stream');
      await capture(ui, 'play-source-off');
    } finally {
      await enable('jfoxmock', true);
    }
    assert.equal((await api.get(address)).status, 307, 'the play address plays again');
    await go(ui, '#/title/MOCK-101');
    await until(() => inPage(ui, "document.querySelectorAll('[role=radiogroup] input[type=radio]').length === 4"), { timeoutMs: 30_000, label: 'four streams again' });
  });

  test('6. expiry: after the signed addresses expired, the stream opened again still plays, recovered through the play address', async () => {
    // The clip is 60 s long and hls.js loads all of it at once, so nothing expires while it
    // plays: the player is closed instead, and opened again when every address it loaded
    // has expired at the site (40 s). The 360P stream has not played yet in this suite.
    const hls = stream('360p');
    await play(ui, 'MOCK-101', 'stream=' + encodeURIComponent(hls.id) + '&t=5');
    await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.readyState >= 2 && Math.abs(now.currentTime - 5) <= 1 ? now : null;
    }, { timeoutMs: 30_000, label: 'paused near 5 s' });
    await go(ui, '#/title/MOCK-101');
    await until(() => inPage(ui, "!document.querySelector('video')"), { label: 'the player closed' });
    await sleep((STREAM_TTL_SECONDS + 5) * 1000);
    const since = (await mock.control('GET', '/log?since=999999999')).lastSeq;
    await go(ui, '#/play/MOCK-101?stream=' + encodeURIComponent(hls.id) + '&t=50');
    await until(() => inPage(ui, "(document.querySelector('video')?.readyState ?? 0) >= 2"), { timeoutMs: 15_000, label: 'the stream loaded again' });
    await inPage(ui, "document.querySelector('video').play().then(() => true, () => false)");
    const recovered = await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.currentTime > 50.5 && now.readyState >= 3 ? now : null;
    }, { timeoutMs: 15_000, label: 'playback past 50 s after the addresses expired' });
    assert.equal(recovered.error, null);
    await capture(ui, 'play-hls-360p-after-expiry');
    // What happened at the site: an expired address was refused, then the plugin was asked
    // for fresh ones (videos(), through a new token on the same authorisation).
    const seen = (await mock.control('GET', '/log?kind=request&since=' + since)).entries;
    assert.ok(seen.some((row) => row.host === 'cdn.jfox-mock.test' && row.status === 403), 'an expired address was refused: ' + JSON.stringify(seen.map((row) => [row.host, row.path.split('?')[0], row.status])));
    assert.ok(seen.some((row) => row.host === 'site.jfox-mock.test' && row.path === '/api/videos/m101'), 'a fresh address was asked for');
  });

  test('7. a browser-mode source installs through R18 and runs its scripted feed (M6)', async () => {
    await installThroughJfox(api, ['jfoxmock-browser']);
    try {
      const listed = (await api.get('/api/v1/jfox/sources')).json.sources.find((source) => source.id === 'jfoxmock-browser');
      assert.equal(listed?.enabled, true);
      assert.notEqual(listed?.problem, 'unsupported');
      await go(ui, '#/');
      await go(ui, '#/sources');
      await shows(ui, ['JFox Mock Browser'], { timeoutMs: 15_000 });
      assert.equal((await text(ui)).includes('needs a newer JFox'), false);
      const checked = await api.post('/api/v1/jfox/sources/jfoxmock-browser/check', {});
      assert.equal(checked.status, 200);
      assert.equal(checked.json.source.health, 'ok');
      await capture(ui, 'sources-browser-supported');
    } finally {
      assert.equal((await api.delete('/api/v1/jfox/sources/jfoxmock-browser')).status, 204);
    }
  });

  test('8. needs-verification: the Sources screen offers the verification window; title, player and Find show the way to Sources; cleared, it plays', async () => {
    await mock.control('POST', '/state', { challengeApi: true });
    try {
      const checked = (await api.post('/api/v1/jfox/sources/jfoxmock/check', {})).json.source;
      assert.equal(checked.health, 'needs-verification');
      await go(ui, '#/sources');
      await shows(ui, ['Needs verification', 'Open verification window'], { timeoutMs: 5000, label: 'Needs verification and its button on the Sources screen' });
      await capture(ui, 'sources-needs-verification');
      await go(ui, '#/title/MOCK-102');
      await shows(ui, ['A source needs verification', 'View sources'], { timeoutMs: 30_000, label: 'the needs-verification state with the way to Sources' });
      await capture(ui, 'title-needs-verification');
      await go(ui, '#/play/MOCK-102');
      await shows(ui, ['A source needs verification', 'Sources'], { timeoutMs: 30_000, label: 'the player says the source needs verification' });
      await capture(ui, 'play-needs-verification');
      // A word no title has: only the sites could have answered it, and they ask for their check.
      await go(ui, '#/find?q=' + encodeURIComponent('verification-wanted'));
      await shows(ui, ['A source needs verification', 'View sources'], { timeoutMs: 30_000, label: 'Find says the source needs verification' });
      await capture(ui, 'find-needs-verification');
    } finally {
      await mock.control('POST', '/state', { challengeApi: false });
    }
    // Each source keeps what its last call found (Find above met the check on the metadata
    // source too) until it is checked again, as a person would with Check now.
    for (const id of ['jfoxmock', 'jfoxmock-meta']) assert.equal((await api.post('/api/v1/jfox/sources/' + id + '/check', {})).json.source.health, 'ok', id);
    await go(ui, '#/sources');
    await until(async () => {
      const page = await text(ui);
      return page.includes('JFox Mock Info') && !page.includes('Needs verification');
    }, { timeoutMs: 5000, label: 'both rows, neither asking for verification' });
    await capture(ui, 'sources-verified-again');
    await go(ui, '#/play/MOCK-102');
    await until(() => inPage(ui, "(document.querySelector('video')?.readyState ?? 0) >= 2"), { timeoutMs: 30_000, label: 'MOCK-102 loaded' });
    await inPage(ui, "document.querySelector('video').play().then(() => true, () => false)");
    const playing = await until(async () => {
      const now = await inPage(ui, VIDEO);
      return now && now.currentTime > 1 && now.readyState >= 3 ? now : null;
    }, { timeoutMs: 30_000, label: 'MOCK-102 playback' });
    assert.equal(playing.error, null);
    await capture(ui, 'play-MOCK-102');
  });

  test('9. Demo data (development builds): with its flag the window runs the demo, marked in the sidebar, on a profile of its own; without it, the backend again', async () => {
    await go(ui, '#/settings');
    await shows(ui, ['Demo data']);
    await scrollTo(ui, '#settings-about');
    await capture(ui, 'settings-demo-off');
    await go(ui, '#/');
    // Home leads with what was being watched: the steps before this one played two titles.
    await shows(ui, ['Continue watching'], { timeoutMs: 30_000 });
    const profile = await inPage(ui, "localStorage.getItem('jfox.profile')");
    assert.ok(profile, 'the real profile exists');
    // What the switch does (Settings › About writes the flag, then starts the page again); the switch itself takes a click.
    await inPage(ui, "localStorage.setItem('jfox.demo', '1'); location.reload(); true");
    await shows(ui, ['Demo data'], { timeoutMs: 30_000, label: 'the demo marker in the sidebar' });
    await capture(ui, 'home-demo');
    await go(ui, '#/sources');
    await shows(ui, ['来源 A', '资料库 A'], { label: 'the demo sources' });
    assert.equal((await text(ui)).includes('JFox Mock'), false, 'no source of the backend in the demo');
    await capture(ui, 'sources-demo');
    await go(ui, '#/');
    await inPage(ui, "localStorage.removeItem('jfox.demo'); location.reload(); true");
    await until(async () => {
      const page = await text(ui);
      return page.includes('Continue watching') && !page.includes('Demo data');
    }, { timeoutMs: 30_000, label: 'the backend again, without the marker' });
    await capture(ui, 'home-demo-off');
    assert.equal(await inPage(ui, "localStorage.getItem('jfox.profile')"), profile, 'the demo left the real profile as it was');
  });

  test("nothing reached a host the plugins do not declare, the router refused nothing, and no gate page was operated", async () => {
    const summary = await mock.control('GET', '/summary');
    assert.equal(summary.undeclaredHostContacts, 0, JSON.stringify(summary));
    assert.deepEqual(summary.refusedByRouter, []);
    assert.equal((await mock.control('GET', '/gate-events')).operated, 0);
    await go(ui, '#/');
  });

  test('the window threw nothing during the walk (its console is kept in m8-console.txt)', async () => {
    // Control experiment: a line the page writes does reach the record.
    await inPage(ui, "console.info('m8: console probe'); true");
    await until(() => consoleMessages.some((entry) => entry.message === 'm8: console probe'), { timeoutMs: 5000, label: 'the console probe' });
    ui.webContents.off('console-message', onConsole);
    writeOutput('m8-console.txt', consoleMessages.map((entry) => entry.level + '  ' + entry.message + '  (' + entry.source + ')').join('\n') + '\n');
    assert.deepEqual(consoleMessages.filter((entry) => /Uncaught|Unhandled/i.test(entry.message)), []);
  });
});
