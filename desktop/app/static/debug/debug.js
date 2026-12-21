// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The developer debug page (development builds only; milestone M5, used by the owner's
// check in M7-O). It drives the running app's own loopback API, the same one the UI uses:
//
//   1 repository   POST /api/v1/source-packages/repository, /repository-preview, /install
//                  (the install is sent only after "Confirm install", with confirmed: true
//                  and the SHA-256 and versions the preview showed)
//   2 sources      GET /api/v1/sources, POST /sources/:key/enable, /check-update, DELETE /sources/:key
//   3 browse       GET  /api/v1/jfox/debug/feed, POST /api/v1/jfox/debug/search,
//                  GET  /api/v1/jfox/debug/detail/:source/:workId
//   4 streams      GET  /api/v1/jfox/debug/streams/:source/:workId/:chapterId
//                  POST /api/v1/jfox/debug/play -> /api/v1/media/<token>, played with
//                  hls.js (its worker is a file of this origin) or by the video element
//
// Every button carries data-action and every form data-submit; both call the functions
// in `actions`. window.jfoxDebug exposes those functions, the page state and the player's
// status, so that the in-app tests run exactly the code the buttons run. Text from
// sources is only ever set as textContent.
'use strict';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = { overview: null, repositoryUrl: '', entries: [], preview: null, sources: [], results: [], cursor: null, lastFeed: null, detail: null, streams: null, options: [], log: [], lastError: null };
  let keyCounter = 0;
  const requestKey = (label) => 'debug-' + label + '-' + Date.now().toString(36) + '-' + ++keyCounter;

  // ---------------------------------------------------------------- elements
  function el(tag, attributes, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes ?? {})) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'dataset') Object.assign(node.dataset, value);
      else if (name === 'text') node.textContent = String(value);
      else node.setAttribute(name, value === true ? '' : String(value));
    }
    for (const child of children.flat()) {
      if (child === undefined || child === null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }
  const button = (label, action, data = {}, disabled = false) => el('button', { type: 'button', dataset: { action, ...data }, disabled }, label);
  const short = (value, length = 12) => (typeof value === 'string' && value.length > length ? value.slice(0, length) + '…' : value ?? '');
  function facts(target, pairs) {
    target.replaceChildren(...pairs.filter(([, value]) => value !== undefined).flatMap(([name, value]) => [el('dt', { text: name }), el('dd', {}, value instanceof Node ? value : String(value))]));
  }
  function row(cells, header = false) {
    return el('tr', {}, cells.map((cell) => el(header ? 'th' : 'td', {}, cell)));
  }

  // ---------------------------------------------------------------- requests
  async function call(method, path, body) {
    const started = performance.now();
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    const error = json && typeof json === 'object' ? json.error : undefined;
    state.log.unshift({
      at: new Date().toTimeString().slice(0, 8),
      method,
      path: path.split('?')[0],
      status: response.status,
      ms: Math.round(performance.now() - started),
      code: error?.code ?? '',
      requestId: json?.requestId ?? error?.requestId ?? '',
      verificationId: error?.verificationId ?? '',
    });
    state.log.length = Math.min(state.log.length, 200);
    renderLog();
    if (!response.ok) {
      const failure = new Error(method + ' ' + path.split('?')[0] + ' answered ' + response.status + (error?.code ? ' ' + error.code : ''));
      failure.status = response.status;
      failure.code = error?.code;
      failure.body = json;
      throw failure;
    }
    return json;
  }

  function renderLog() {
    const table = $('#log');
    table.replaceChildren(
      row(['time', 'method', 'path', 'status', 'ms', 'code', 'request', 'verification'], true),
      ...state.log.slice(0, 40).map((entry) =>
        el(
          'tr',
          {},
          el('td', { text: entry.at }),
          el('td', { text: entry.method }),
          el('td', { text: entry.path }),
          el('td', { class: entry.status < 400 ? 'ok' : 'bad', text: entry.status }),
          el('td', { text: entry.ms }),
          el('td', { text: entry.code }),
          el('td', { text: short(entry.requestId, 8) }),
          el('td', { text: short(entry.verificationId, 8) }),
        ),
      ),
    );
  }

  function showError(error) {
    state.lastError = { message: error?.message ?? String(error), status: error?.status, code: error?.code, body: error?.body };
    const pre = $('#last-error');
    pre.hidden = false;
    pre.textContent = state.lastError.message + (error?.body ? '\n' + JSON.stringify(error.body, null, 2) : '');
  }

  // ---------------------------------------------------------------- overview
  async function refreshOverview() {
    const overview = await call('GET', '/api/v1/jfox/debug/overview');
    state.overview = overview;
    const shell = overview.shell ?? {};
    const tests = (shell.selfTests ?? []).map((test) => test.name + (test.ok ? ' ok' : ' FAILED')).join(', ');
    facts($('#facts'), [
      ['app', (shell.app?.version ?? '') + ', Electron ' + (shell.versions?.electron ?? '') + ', Chromium ' + (shell.versions?.chrome ?? '') + ', Node ' + (shell.versions?.node ?? '')],
      ['origin', shell.origin],
      ['network', shell.network],
      ['interface', shell.ui === 'ui-build' ? 'UI build (apps/ui/dist)' : 'placeholder (no UI build)'],
      ['plugin compatibility', shell.compatibilityVersion],
      ['self-tests', tests],
      ['session', overview.session?.mode],
      ['sources', overview.sources?.installed + ' installed, ' + overview.sources?.enabled + ' enabled'],
      ['mock repository', shell.mock?.repositoryUrl],
      ['user data', shell.userData],
    ]);
    const input = $('#repository-url');
    if (!input.value && shell.mock?.repositoryUrl) input.value = shell.mock.repositoryUrl;
    return overview;
  }

  // ---------------------------------------------------------------- 1 repository
  async function listRepository(given = {}) {
    const url = given.url ?? $('#repository-url').value.trim();
    if (!url) throw new Error('enter the address of a repository index');
    $('#repository-url').value = url;
    const listing = await call('POST', '/api/v1/source-packages/repository', { url });
    state.repositoryUrl = url;
    state.entries = listing.entries ?? [];
    $('#repository-entries').replaceChildren(
      row(['key', 'name', 'version', 'min. app', 'SHA-256', ''], true),
      ...state.entries.map((entry) => row([el('code', { text: entry.key }), entry.name ?? '', entry.version ?? '', entry.minAppVersion ?? '', el('code', { text: short(entry.sha256, 16) }), button('Preview', 'preview', { key: entry.key })])),
    );
    const failures = Object.keys(listing.failures ?? {});
    if (failures.length) showError(new Error('entries the repository could not list: ' + failures.join(', ')));
    return listing;
  }

  async function preview(given) {
    const key = given?.key;
    if (!key) throw new Error('no plugin key');
    const candidate = await call('POST', '/api/v1/source-packages/repository-preview', { url: state.repositoryUrl || $('#repository-url').value.trim(), key });
    state.preview = candidate;
    const manifest = candidate.manifest ?? {};
    const box = $('#preview');
    box.hidden = false;
    const permissions = (list) => (list?.length ? el('ul', {}, list.map((item) => el('li', {}, el('code', { text: item })))) : 'none');
    box.replaceChildren(
      el('h3', { text: 'Preview of ' + candidate.source + ' ' + candidate.version }),
      el(
        'dl',
        { class: 'facts' },
        ...[
          ['name', manifest.name],
          ['address', el('code', { text: candidate.url })],
          ['SHA-256 of these bytes', el('code', { text: candidate.sha256 })],
          ['installed now', candidate.currentVersion ? candidate.currentVersion + ' (' + short(candidate.currentSha256, 16) + ')' : 'no'],
          ['network mode', manifest.network?.mode],
          ['media mode', manifest.media?.mode],
          ['domains', (manifest.domains ?? []).join(', ')],
          ['permissions added', permissions(candidate.permissions?.added)],
          ['permissions removed', permissions(candidate.permissions?.removed)],
        ].flatMap(([name, value]) => [el('dt', { text: name }), el('dd', {}, value ?? '')]),
      ),
      el('div', { class: 'row' }, button('Confirm install', 'install'), button('Discard', 'discardPreview')),
    );
    return candidate;
  }

  async function install() {
    const candidate = state.preview;
    if (!candidate) throw new Error('preview a plugin first');
    const result = await call('POST', '/api/v1/source-packages/install', {
      source: candidate.source,
      candidateId: candidate.candidateId,
      expectedSha256: candidate.sha256,
      expectedVersion: candidate.version,
      expectedCurrentVersion: candidate.currentVersion,
      confirmed: true,
      requestKey: requestKey('install'),
    });
    discardPreview();
    await refreshSources();
    await refreshOverview();
    return result;
  }

  function discardPreview() {
    state.preview = null;
    const box = $('#preview');
    box.hidden = true;
    box.replaceChildren();
  }

  // ---------------------------------------------------------------- 2 sources
  async function refreshSources() {
    const list = await call('GET', '/api/v1/sources');
    state.sources = list.items ?? [];
    $('#source-list').replaceChildren(
      row(['source', 'name', 'version', 'state', 'network', 'kind', ''], true),
      ...state.sources.map((item) =>
        row([
          el('code', { text: item.source }),
          item.manifest?.name ?? '',
          item.version ?? '',
          el('span', { class: item.enabled ? 'ok' : 'muted', text: item.enabled ? 'enabled' : 'disabled' }),
          item.manifest?.network?.mode ?? '',
          item.manifest?.metadataOnly ? 'metadata' : item.manifest?.type ?? '',
          el(
            'span',
            { class: 'row' },
            button(item.enabled ? 'Disable' : 'Enable', 'setEnabled', { source: item.source, enabled: item.enabled ? 'false' : 'true' }),
            button('Check update', 'checkUpdate', { source: item.source }),
            button('Uninstall', 'uninstall', { source: item.source }),
          ),
        ]),
      ),
    );
    const select = $('#browse-source');
    const before = select.value;
    select.replaceChildren(...state.sources.filter((item) => item.enabled).map((item) => el('option', { value: item.source }, item.source)));
    if ([...select.options].some((option) => option.value === before)) select.value = before;
    fillFeeds();
    return state.sources;
  }

  function fillFeeds() {
    const item = state.sources.find((source) => source.source === $('#browse-source').value);
    const feeds = item?.manifest?.feeds ?? [];
    $('#browse-feed').replaceChildren(el('option', { value: '' }, '(default feed)'), ...feeds.map((feed) => el('option', { value: feed.key }, feed.key + ' · ' + (feed.label ?? ''))));
  }

  async function setEnabled(given) {
    const enabled = given.enabled === true || given.enabled === 'true';
    const result = await call('POST', '/api/v1/sources/' + encodeURIComponent(given.source) + '/enable', { enabled, requestKey: requestKey('enable') });
    await refreshSources();
    await refreshOverview();
    return result;
  }

  async function checkUpdate(given) {
    const result = await call('POST', '/api/v1/sources/' + encodeURIComponent(given.source) + '/check-update', {});
    showError(new Error('update check of ' + given.source + ': ' + JSON.stringify(result)));
    return result;
  }

  async function uninstall(given) {
    const result = await call('DELETE', '/api/v1/sources/' + encodeURIComponent(given.source), { requestKey: requestKey('uninstall') });
    await refreshSources();
    await refreshOverview();
    return result;
  }

  // ---------------------------------------------------------------- 3 browse
  function showResults(items, append) {
    state.results = append ? state.results.concat(items) : items;
    $('#results').replaceChildren(
      ...state.results.map((item) =>
        el(
          'li',
          {},
          item.coverAuthorization?.directUrl ? el('img', { src: item.coverAuthorization.directUrl, alt: '', loading: 'lazy' }) : el('img', { alt: '' }),
          el(
            'div',
            {},
            el('div', {}, el('code', { text: item.workCode ?? item.workId }), ' ', item.title ?? ''),
            el('div', { class: 'muted', text: item.source + ' / ' + item.workId + (item.duration ? ' · ' + item.duration + ' s' : '') }),
            button('Detail', 'detail', { source: item.source, workId: item.workId }),
          ),
        ),
      ),
    );
  }

  async function feed(given = {}) {
    const source = given.source ?? $('#browse-source').value;
    if (!source) throw new Error('install and enable a source first');
    const feedKey = given.feed ?? $('#browse-feed').value;
    const query = new URLSearchParams({ source });
    if (feedKey) query.set('feed', feedKey);
    if (given.cursor) query.set('cursor', given.cursor);
    const page = await call('GET', '/api/v1/jfox/debug/feed?' + query.toString());
    state.lastFeed = { source, feed: feedKey };
    state.cursor = page.page?.nextCursor ?? null;
    $('#more-feed').disabled = !state.cursor;
    showResults(page.items ?? [], Boolean(given.cursor));
    return page;
  }

  async function moreFeed() {
    if (!state.cursor || !state.lastFeed) throw new Error('no further page');
    return feed({ ...state.lastFeed, cursor: state.cursor });
  }

  async function search(given = {}) {
    const query = given.query ?? $('#search-query').value.trim();
    if (!query) throw new Error('enter a keyword or a code');
    const everywhere = given.source === undefined ? $('#search-all').checked : !given.source;
    const body = { query };
    if (!everywhere) body.source = given.source ?? $('#browse-source').value;
    const found = await call('POST', '/api/v1/jfox/debug/search', body);
    state.cursor = null;
    $('#more-feed').disabled = true;
    showResults(found.items ?? [], false);
    return found;
  }

  async function detail(given) {
    const result = await call('GET', '/api/v1/jfox/debug/detail/' + encodeURIComponent(given.source) + '/' + encodeURIComponent(given.workId));
    state.detail = result;
    const work = result.work ?? {};
    const box = $('#detail');
    box.hidden = false;
    box.replaceChildren(
      el('h3', {}, el('code', { text: work.workCode ?? work.workId }), ' ', work.title ?? ''),
      el(
        'div',
        { class: 'row' },
        work.coverAuthorization?.directUrl ? el('img', { src: work.coverAuthorization.directUrl, alt: '' }) : null,
        el(
          'dl',
          { class: 'facts' },
          ...[
            ['source', work.source + ' / ' + work.workId],
            ['cast', (work.actors ?? []).join('、')],
            ['studio', work.studio],
            ['released', work.releaseDate],
            ['length', work.duration ? work.duration + ' s' : undefined],
            ['summary', work.summary],
          ]
            .filter(([, value]) => value)
            .flatMap(([name, value]) => [el('dt', { text: name }), el('dd', { text: value })]),
        ),
      ),
      el('table', {}, row(['chapter', 'title', ''], true), ...(result.chapters ?? []).map((chapter) => row([el('code', { text: chapter.chapterId }), chapter.title ?? '', button('Streams', 'streams', { source: chapter.source, workId: chapter.workId, chapterId: chapter.chapterId })]))),
    );
    return result;
  }

  // ---------------------------------------------------------------- 4 streams and player
  async function streams(given) {
    const result = await call('GET', '/api/v1/jfox/debug/streams/' + encodeURIComponent(given.source) + '/' + encodeURIComponent(given.workId) + '/' + encodeURIComponent(given.chapterId));
    state.streams = result;
    const reader = result.reader ?? {};
    const options = [];
    if (reader.mediaAuthorization) options.push({ origin: 'reader', label: 'default stream', format: reader.format, authorization: reader.mediaAuthorization });
    for (const choice of reader.mediaChoices ?? []) options.push({ origin: 'reader choice', label: choice.label, quality: choice.quality, format: choice.format, authorization: choice.mediaAuthorization });
    for (const choice of result.choices ?? []) options.push({ origin: 'media-choices', label: choice.label, quality: choice.quality, format: choice.format ?? 'mp4', authorization: choice.mediaAuthorization });
    state.options = options;
    $('#stream-list').replaceChildren(
      row(['#', 'from', 'label', 'format', 'quality', ''], true),
      ...options.map((option, index) => row([String(index), option.origin, option.label ?? '', option.format ?? '', option.quality ? option.quality + 'p' : '', button('Play', 'play', { index: String(index) })])),
    );
    if (result.choicesError) showError(new Error('media-choices: ' + JSON.stringify(result.choicesError)));
    return result;
  }

  // The player. hls.js runs its transmuxer in a worker loaded from this origin (the CSP
  // allows workers from 'self' only, so the inline blob worker would be refused).
  const video = () => $('#video');
  let hls = null;
  let player = null;
  let statusTimer = null;
  const hlsLogger = (level) => (...parts) => {
    if (!player) return;
    const text = parts.map((part) => (typeof part === 'string' ? part : part instanceof Error ? part.message : '')).join(' ');
    if (/worker/i.test(text)) player.workerLog.push(level + ': ' + text.slice(0, 200));
    if (level === 'error' || level === 'warn') player.hlsMessages.push(level + ': ' + text.slice(0, 200));
    player.workerLog.length = Math.min(player.workerLog.length, 20);
    player.hlsMessages.length = Math.min(player.hlsMessages.length, 50);
  };

  function playerStatus() {
    const media = video();
    if (!player) return { playing: false };
    const quality = typeof media.getVideoPlaybackQuality === 'function' ? media.getVideoPlaybackQuality() : null;
    const buffered = media.buffered.length ? media.buffered.end(media.buffered.length - 1) : 0;
    return {
      playing: true,
      format: player.format,
      engine: player.engine,
      url: player.url,
      currentTime: Math.round(media.currentTime * 100) / 100,
      duration: Number.isFinite(media.duration) ? Math.round(media.duration * 100) / 100 : null,
      paused: media.paused,
      ended: media.ended,
      readyState: media.readyState,
      bufferedEnd: Math.round(buffered * 100) / 100,
      videoWidth: media.videoWidth,
      videoHeight: media.videoHeight,
      totalVideoFrames: quality?.totalVideoFrames ?? null,
      droppedVideoFrames: quality?.droppedVideoFrames ?? null,
      corruptedVideoFrames: quality?.corruptedVideoFrames ?? null,
      mediaError: media.error ? { code: media.error.code, message: media.error.message } : null,
      hlsErrors: player.hlsErrors.slice(),
      hlsMessages: player.hlsMessages.slice(),
      worker: player.workerLog.some((line) => /^log: loading Web Worker/.test(line)) && !player.workerLog.some((line) => /fallback to inline|error/i.test(line)) ? 'file' : player.engine === 'hls.js' ? 'none' : 'n/a',
      workerLog: player.workerLog.slice(),
      level: hls ? hls.currentLevel : null,
      levels: hls ? hls.levels.map((level) => level.height) : [],
      loops: player.loops,
      startedAt: player.startedAt,
    };
  }

  function renderPlayer() {
    const status = playerStatus();
    if (!status.playing) {
      facts($('#player-status'), [['player', 'stopped']]);
      return;
    }
    facts($('#player-status'), [
      ['stream', status.format + ' via ' + status.engine + (status.engine === 'hls.js' ? ', worker: ' + status.worker : '')],
      ['position', status.currentTime + ' / ' + (status.duration ?? '?') + ' s, buffered to ' + status.bufferedEnd + ' s' + (status.loops ? ', loop ' + status.loops : '')],
      ['picture', status.videoWidth + ' x ' + status.videoHeight + (status.levels.length ? ' (levels ' + status.levels.join(', ') + ', now ' + status.level + ')' : '')],
      ['frames', status.totalVideoFrames + ' decoded, ' + status.droppedVideoFrames + ' dropped, ' + status.corruptedVideoFrames + ' corrupted'],
      ['errors', status.mediaError ? 'media: ' + status.mediaError.code + ' ' + status.mediaError.message : status.hlsErrors.length ? status.hlsErrors.map((error) => error.details + (error.fatal ? ' (fatal)' : '')).join(', ') : 'none'],
    ]);
  }

  function stop() {
    if (statusTimer) clearInterval(statusTimer);
    statusTimer = null;
    if (hls) hls.destroy();
    hls = null;
    const media = video();
    media.pause();
    media.removeAttribute('src');
    media.load();
    player = null;
    renderPlayer();
  }

  async function play(given) {
    const option = state.options[Number(given.index)];
    if (!option) throw new Error('no such stream; load the streams first');
    const answer = await call('POST', '/api/v1/jfox/debug/play', option.authorization);
    stop();
    const media = video();
    player = { url: answer.url, format: option.format === 'hls' ? 'hls' : 'mp4', engine: '', startedAt: Date.now(), hlsErrors: [], hlsMessages: [], workerLog: [], loops: 0, lastTime: 0 };
    media.loop = given.loop === true || given.loop === 'true';
    if (player.format === 'hls' && window.Hls?.isSupported()) {
      player.engine = 'hls.js';
      hls = new window.Hls({
        workerPath: '/__jfox/vendor/hls/hls.worker.js',
        enableWorker: true,
        debug: { log: hlsLogger('log'), info: hlsLogger('info'), debug: () => {}, warn: hlsLogger('warn'), error: hlsLogger('error') },
      });
      hls.on(window.Hls.Events.ERROR, (_event, data) => {
        if (!player) return;
        player.hlsErrors.push({ type: data.type, details: data.details, fatal: data.fatal });
        player.hlsErrors.length = Math.min(player.hlsErrors.length, 50);
      });
      hls.attachMedia(media);
      hls.loadSource(answer.url);
    } else {
      player.engine = 'video element';
      media.src = answer.url;
    }
    statusTimer = setInterval(renderPlayer, 500);
    await media.play().catch((error) => {
      if (player) player.hlsMessages.push('play(): ' + error.message);
    });
    renderPlayer();
    return { url: answer.url, format: player?.format, engine: player?.engine };
  }

  // ---------------------------------------------------------------- runtime
  async function refreshRuntime(given = {}) {
    const runtime = await call('GET', '/api/v1/jfox/debug/runtime' + (given.reset ? '?reset=1' : ''));
    const loop = runtime.eventLoop;
    facts($('#runtime'), [
      ['event-loop delay', 'p50 ' + loop.p50Ms + ' ms, p99 ' + loop.p99Ms + ' ms, max ' + loop.maxMs + ' ms (' + Math.round(loop.windowMs / 1000) + ' s, ' + loop.samples + ' samples)'],
      ['main process memory', runtime.memoryMb.rss + ' MB resident, ' + runtime.memoryMb.heapUsed + ' MB heap'],
      ['in-process calls', runtime.innerCalls],
    ]);
    return runtime;
  }

  const resetRuntime = () => refreshRuntime({ reset: true });

  // ---------------------------------------------------------------- wiring
  const actions = { refreshOverview, listRepository, preview, install, discardPreview, refreshSources, setEnabled, checkUpdate, uninstall, feed, moreFeed, search, detail, streams, play, stop, refreshRuntime, resetRuntime };

  async function run(name, given) {
    try {
      $('#last-error').hidden = true;
      return await actions[name](given);
    } catch (error) {
      showError(error);
      return undefined;
    }
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!target || target.disabled) return;
    void run(target.dataset.action, { ...target.dataset });
  });
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.dataset.submit) return;
    event.preventDefault();
    void run(form.dataset.submit, {});
  });
  $('#browse-source').addEventListener('change', fillFeeds);
  // A loop is the position jumping back by more than a few seconds while looping.
  video().addEventListener('timeupdate', () => {
    if (!player) return;
    const now = video().currentTime;
    if (video().loop && now + 5 < player.lastTime) player.loops++;
    player.lastTime = now;
  });

  window.jfoxDebug = Object.freeze({ actions, state, player: playerStatus, ready: null });
  const ready = (async () => {
    renderLog();
    renderPlayer();
    await run('refreshOverview');
    await run('refreshSources');
  })();
  window.jfoxDebug = Object.freeze({ actions, state, player: playerStatus, ready });
})();
