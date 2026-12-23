/*
 * HLS playback in a page. Streams of the desktop backend come as MP4, which
 * the video element plays itself, or as HLS playlists, which Chromium does
 * not play natively: hls.js does it over Media Source Extensions. hls.js is
 * not bundled. The desktop shell serves it from the page's own origin in
 * every build (CSP `script-src 'self'`, `worker-src 'self'`), and it is
 * loaded on first need, once.
 */

/** hls.js and its transmuxing worker, as the shell serves them. */
export const HLS_SCRIPT = '/__jfox/vendor/hls/hls.min.js';
export const HLS_WORKER = '/__jfox/vendor/hls/hls.worker.js';

/** The MIME type of an HLS playlist, as `Stream.playback.mimeType` gives it. */
export const HLS_TYPE = 'application/vnd.apple.mpegurl';

/** What an hls.js error event carries, as far as it is read here. */
export interface HlsErrorData {
  /** hls.js gave up on the stream (it recovers from the others itself). */
  readonly fatal: boolean;
  /** `mediaError`: what arrived cannot be played. Else, as a rule (`networkError`), something did not arrive. */
  readonly type: string;
}

/** The part of an hls.js instance the player uses. */
export interface HlsInstance {
  on(event: string, listener: (event: string, data: HlsErrorData) => void): void;
  loadSource(url: string): void;
  attachMedia(media: unknown): void;
  destroy(): void;
}

/** The part of the `Hls` class (`window.Hls`) the player uses. */
export interface HlsClass {
  new (config: { readonly workerPath: string; readonly enableWorker: boolean }): HlsInstance;
  isSupported(): boolean;
  readonly Events: { readonly ERROR: string };
}

/** Whether a value is the `Hls` class as hls.js defines it on `window`. */
export function isHlsClass(value: unknown): value is HlsClass {
  if (typeof value !== 'function') return false;
  const { isSupported, Events } = value as unknown as Partial<Record<'isSupported' | 'Events', unknown>>;
  return (
    typeof isSupported === 'function' &&
    typeof Events === 'object' &&
    Events !== null &&
    typeof (Events as { ERROR?: unknown }).ERROR === 'string'
  );
}

/** The document and window the loader adds its script to (the browser's own, or a test's). */
export interface ScriptHost {
  createScript(src: string, done: (loaded: boolean) => void): void;
  /** `window.Hls` once the script has run. */
  global(): unknown;
}

/**
 * A loader of hls.js: the first call adds its script, later calls share
 * that load; `null` when it does not load, or loads as something else. A
 * failed load is not kept, so a later stream tries again.
 */
export function createHlsLoader(host: ScriptHost): () => Promise<HlsClass | null> {
  let loading: Promise<HlsClass | null> | null = null;
  return () => {
    const present = host.global();
    if (isHlsClass(present)) return Promise.resolve(present);
    loading ??= new Promise<HlsClass | null>((resolve) => {
      host.createScript(HLS_SCRIPT, (loaded) => {
        const Hls = loaded ? host.global() : null;
        if (!isHlsClass(Hls)) loading = null;
        resolve(isHlsClass(Hls) ? Hls : null);
      });
    });
    return loading;
  };
}

/** The page's own hls.js, from the shell's address. */
export const loadHls = createHlsLoader({
  createScript(src, done) {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.addEventListener('load', () => done(true), { once: true });
    script.addEventListener('error', () => done(false), { once: true });
    document.head.appendChild(script);
  },
  global: () => (window as { Hls?: unknown }).Hls,
});

/**
 * How a stream is played: by the element (`src`: MP4, or HLS where the
 * engine plays it natively), by hls.js, or not at all. hls.js comes first for
 * HLS wherever it works, as it does in the app's window.
 */
export type Engine = 'element' | 'hls.js' | 'unsupported';

export function chooseEngine(mimeType: string, Hls: HlsClass | null, canPlayType: (type: string) => string): Engine {
  if (mimeType.toLowerCase() !== HLS_TYPE) return 'element';
  if (Hls?.isSupported()) return 'hls.js';
  return canPlayType(HLS_TYPE) !== '' ? 'element' : 'unsupported';
}

/** The part of a video element the attachment uses. */
export interface MediaElementLike {
  src: string;
  canPlayType(type: string): string;
  removeAttribute(name: string): void;
  load(): void;
}

export interface AttachOptions {
  /** hls.js, when the stream is HLS (`loadHls` in the page). */
  readonly loadHls: () => Promise<HlsClass | null>;
  /**
   * The stream is in the element (its address set, or hls.js attached):
   * playback can be asked for. At once for MP4; once hls.js has loaded for HLS.
   */
  readonly onAttached: () => void;
  /** The stream cannot go on: it, or hls.js itself, did not arrive (`network`), or the media is damaged (`decode`). */
  readonly onFatal: (code: 'network' | 'decode') => void;
  /** Nothing here plays this kind of stream. */
  readonly onUnsupported: () => void;
}

/**
 * Starts loading a stream into a video element with the engine that plays
 * it. Returns the function that stops: the hls.js instance is destroyed and
 * the element let go of its source. Called again for another stream (or
 * another attempt at the same one), after that function.
 */
export function attachStream<E extends MediaElementLike>(
  element: E,
  stream: { readonly url: string; readonly mimeType: string },
  options: AttachOptions,
): () => void {
  let stopped = false;
  let hls: HlsInstance | null = null;
  const start = (Hls: HlsClass | null) => {
    if (stopped) return;
    const engine = chooseEngine(stream.mimeType, Hls, (type) => element.canPlayType(type));
    if (engine === 'hls.js' && Hls) {
      const instance = new Hls({ workerPath: HLS_WORKER, enableWorker: true });
      instance.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && !stopped) options.onFatal(data.type === 'mediaError' ? 'decode' : 'network');
      });
      instance.attachMedia(element);
      instance.loadSource(stream.url);
      hls = instance;
      options.onAttached();
    } else if (engine === 'element') {
      element.src = stream.url;
      options.onAttached();
    } else if (Hls) {
      options.onUnsupported();
    } else {
      options.onFatal('network');
    }
  };
  if (stream.mimeType.toLowerCase() === HLS_TYPE) void options.loadHls().then(start, () => start(null));
  else start(null);
  return () => {
    stopped = true;
    hls?.destroy();
    hls = null;
    element.removeAttribute('src');
    element.load();
  };
}
