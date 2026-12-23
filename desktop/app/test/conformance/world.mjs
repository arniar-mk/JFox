// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The `http` world of the conformance suite (spec M8 §8): HttpApi over Node's fetch against
// a backend started by BACKEND's startTestBackend(), as the app's window would use it.
//
// - fetch: a cookie jar that holds the gate cookie and the session cookie upstream sets,
//   and sends the app's own Origin on writes (what the window's fetch does by itself).
// - events: R24 read as server-sent events over fetch streaming, reconnecting after the
//   `retry` the stream announces, as EventSource does.
// - probePlayback: follows a play address by hand (redirect: 'manual'), then reads what it
//   leads to: a range of an MP4, or a playlist and the first variant it names.
// - verification: the mock source's `challengeApi` switch on its control port, which makes
//   the site answer its human check, and lets the user through again, as a site would.
// Only JFox's own routes and the mock's control port are called; nothing here touches a page.

/** The mock site's titles are dated from January 2026 on: on this day those of its first page are new releases. */
const TODAY = Date.UTC(2026, 2, 31);
const MEDIA_PREFIX = '/api/v1/media/';
const HLS = 'application/vnd.apple.mpegurl';

/** A fetch that keeps cookies for `origin` and sends `Origin` on every request that is not GET or HEAD. */
export function cookieFetch(origin, gate) {
  const cookies = new Map();
  const remember = (pair) => {
    const at = pair.indexOf('=');
    if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  };
  remember(gate);
  return async (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') headers.set('origin', origin);
    const response = await fetch(new URL(input, origin), { ...init, headers });
    for (const line of response.headers.getSetCookie()) remember(line.split(';')[0]);
    return response;
  };
}

/**
 * HttpApi's event stream over fetch: one connection per stream, `change` events handed on,
 * and a new connection `retry` ms after one ends or fails, until it is closed.
 * `closeAll()` ends every stream still open (before the backend stops).
 */
export function fetchEventStreams(fetchWithJar) {
  const streams = new Set();
  const factory = (url, handlers) => {
    let closed = false;
    let connection = null;
    let pause = null;
    const stream = {
      close() {
        closed = true;
        connection?.abort();
        if (pause) {
          clearTimeout(pause.timer);
          pause.resolve();
        }
        streams.delete(stream);
      },
    };
    streams.add(stream);
    const wait = (ms) =>
      new Promise((resolve) => {
        pause = { resolve, timer: setTimeout(resolve, ms) };
      });
    const read = async (response, setRetry) => {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      let type = 'message';
      let data = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
          const line = buffer.slice(0, at).replace(/\r$/, '');
          buffer = buffer.slice(at + 1);
          if (line === '') {
            if (type === 'change' && data.length) handlers.onMessage(data.join('\n'));
            type = 'message';
            data = [];
            continue;
          }
          if (line.startsWith(':')) continue;
          const colon = line.indexOf(':');
          const field = colon < 0 ? line : line.slice(0, colon);
          const text = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
          if (field === 'event') type = text;
          else if (field === 'data') data.push(text);
          else if (field === 'retry' && /^\d+$/.test(text)) setRetry(Number(text));
        }
      }
    };
    (async () => {
      let retry = 2000;
      while (!closed) {
        connection = new AbortController();
        try {
          const response = await fetchWithJar(url, { headers: { accept: 'text/event-stream' }, signal: connection.signal });
          if (response.status !== 200 || !response.body) throw new Error(`event stream answered ${response.status}`);
          handlers.onOpen();
          await read(response, (ms) => (retry = ms));
        } catch {
          // Closed, refused or dropped: told below unless it was closed.
        }
        if (closed) return;
        handlers.onError();
        await wait(retry);
      }
    })();
    return stream;
  };
  return { factory, closeAll: () => [...streams].forEach((stream) => stream.close()) };
}

/** URIs a playlist names: its non-tag lines and the URI attributes of its tags. */
function playlistUris(text) {
  const uris = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    if (!trimmed.startsWith('#')) uris.push(trimmed);
    else for (const match of trimmed.matchAll(/URI="([^"]*)"/g)) uris.push(match[1]);
  }
  return uris;
}

/** Follows a stream's play address and reports what answered (spec §8, C12 and C13). */
export function playbackProbe(origin, fetchWithJar) {
  return async (stream) => {
    const play = await fetchWithJar(origin + stream.playback.url, { redirect: 'manual' });
    await play.arrayBuffer();
    if (play.status !== 307) return { status: play.status, contentType: '', ranged: false, mediaOnly: false };
    const target = new URL(play.headers.get('location') ?? '', origin);
    const onMedia = (url) => url.origin === origin && url.pathname.startsWith(MEDIA_PREFIX);
    if (stream.playback.mimeType !== HLS) {
      const media = await fetchWithJar(target.href, { headers: { range: 'bytes=0-1023' }, redirect: 'manual' });
      await media.arrayBuffer();
      return { status: play.status, contentType: media.headers.get('content-type') ?? '', ranged: media.status === 206, mediaOnly: onMedia(target) };
    }
    const playlist = await fetchWithJar(target.href, { redirect: 'manual' });
    const text = await playlist.text();
    let uris = playlistUris(text);
    // A master playlist: the first variant's playlist must name only media addresses too.
    if (/#EXT-X-STREAM-INF/.test(text) && uris[0]?.startsWith(MEDIA_PREFIX)) {
      const variant = await fetchWithJar(new URL(uris[0], origin).href, { redirect: 'manual' });
      uris = [...uris, ...playlistUris(await variant.text())];
    }
    return {
      status: play.status,
      contentType: playlist.headers.get('content-type') ?? '',
      ranged: false,
      mediaOnly: playlist.status === 200 && onMedia(target) && uris.length > 0 && uris.every((uri) => uri.startsWith(MEDIA_PREFIX)),
    };
  };
}

/** The `http` world for a backend started by startTestBackend(), with HttpApi from the suite's bundle. */
export function httpWorld({ origin, gate, mock }, HttpApi) {
  const fetchWithJar = cookieFetch(origin, gate);
  const events = fetchEventStreams(fetchWithJar);
  const api = new HttpApi({ fetch: fetchWithJar, events: events.factory, base: origin, now: () => TODAY });
  return {
    name: 'http',
    api,
    repository: mock.repositoryUrl,
    // A name under the mock's domain that its router refuses: nothing answers there.
    unreachableRepository: 'https://unknown.jfox-mock.test/index.json',
    playable: { code: 'MOCK-101', typed: 'mock101' },
    chart: false,
    probePlayback: playbackProbe(origin, fetchWithJar),
    verification: {
      require: async () => void (await mock.control('POST', '/state', { challengeApi: true })),
      clear: async () => void (await mock.control('POST', '/state', { challengeApi: false })),
    },
    close: events.closeAll,
  };
}
