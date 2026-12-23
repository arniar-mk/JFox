import { describe, expect, it } from 'vitest';
import {
  attachStream,
  chooseEngine,
  createHlsLoader,
  HLS_SCRIPT,
  HLS_TYPE,
  HLS_WORKER,
  isHlsClass,
  type HlsClass,
  type HlsErrorData,
  type MediaElementLike,
  type ScriptHost,
} from './hlsEngine';

/** An `Hls` class that records what is done with its instances. */
function fakeHls(supported = true) {
  const log: string[] = [];
  const instances: FakeInstance[] = [];
  class FakeInstance {
    listeners = new Map<string, (event: string, data: HlsErrorData) => void>();
    constructor(readonly config: { workerPath: string; enableWorker: boolean }) {
      instances.push(this);
      log.push(`new ${config.workerPath}`);
    }
    on(event: string, listener: (event: string, data: HlsErrorData) => void) {
      this.listeners.set(event, listener);
    }
    loadSource(url: string) {
      log.push(`load ${url}`);
    }
    attachMedia() {
      log.push('attach');
    }
    destroy() {
      log.push('destroy');
    }
    error(fatal: boolean, type = 'networkError') {
      this.listeners.get('hlsError')?.('hlsError', { fatal, type });
    }
  }
  const Hls = Object.assign(FakeInstance, {
    isSupported: () => supported,
    Events: { ERROR: 'hlsError' },
  }) as unknown as HlsClass;
  return { Hls, log, instances };
}

function element(nativeHls = false) {
  const log: string[] = [];
  const video: MediaElementLike & { log: string[] } = {
    log,
    src: '',
    canPlayType: (type) => (type === HLS_TYPE && nativeHls ? 'maybe' : ''),
    removeAttribute: (name) => {
      log.push(`remove ${name}`);
      video.src = '';
    },
    load: () => log.push('load'),
  };
  return video;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('isHlsClass', () => {
  it('recognises the class hls.js puts on window, and nothing else', () => {
    expect(isHlsClass(fakeHls().Hls)).toBe(true);
    expect(isHlsClass(undefined)).toBe(false);
    expect(isHlsClass({ isSupported: () => true, Events: { ERROR: 'e' } })).toBe(false);
    expect(isHlsClass(Object.assign(() => undefined, { isSupported: () => true }))).toBe(false);
  });
});

describe('createHlsLoader', () => {
  function host(outcome: 'loads' | 'fails' | 'other') {
    const added: string[] = [];
    let global: unknown;
    const { Hls } = fakeHls();
    const value: ScriptHost = {
      createScript(src, done) {
        added.push(src);
        setTimeout(() => {
          if (outcome !== 'fails') global = outcome === 'loads' ? Hls : { not: 'hls' };
          done(outcome !== 'fails');
        }, 0);
      },
      global: () => global,
    };
    return { value, added, Hls };
  }

  it('adds the shell’s script once, and every caller gets the same class', async () => {
    const { value, added, Hls } = host('loads');
    const load = createHlsLoader(value);
    const [a, b] = await Promise.all([load(), load()]);
    expect(a).toBe(Hls);
    expect(b).toBe(Hls);
    expect(await load()).toBe(Hls);
    expect(added).toEqual([HLS_SCRIPT]);
  });

  it('answers null when the script does not load or is not hls.js, and tries again next time', async () => {
    const failing = host('fails');
    const load = createHlsLoader(failing.value);
    expect(await load()).toBeNull();
    expect(await load()).toBeNull();
    expect(failing.added).toEqual([HLS_SCRIPT, HLS_SCRIPT]);
    expect(await createHlsLoader(host('other').value)()).toBeNull();
  });
});

describe('chooseEngine', () => {
  const { Hls } = fakeHls();
  const none = () => '';
  it('leaves MP4 to the element', () => {
    expect(chooseEngine('video/mp4', Hls, none)).toBe('element');
    expect(chooseEngine('video/mp4', null, none)).toBe('element');
  });

  it('plays HLS with hls.js where it works, else natively, else not at all', () => {
    expect(chooseEngine(HLS_TYPE, Hls, none)).toBe('hls.js');
    expect(chooseEngine('Application/Vnd.Apple.MpegURL', Hls, none)).toBe('hls.js');
    expect(chooseEngine(HLS_TYPE, fakeHls(false).Hls, () => 'maybe')).toBe('element');
    expect(chooseEngine(HLS_TYPE, null, () => 'probably')).toBe('element');
    expect(chooseEngine(HLS_TYPE, null, none)).toBe('unsupported');
  });
});

describe('attachStream', () => {
  const events = () => {
    const heard: string[] = [];
    return {
      heard,
      onAttached: () => heard.push('attached'),
      onFatal: (code: string) => heard.push(code),
      onUnsupported: () => heard.push('unsupported'),
    };
  };

  it('gives an MP4 address to the element and takes it back when stopped', async () => {
    const video = element();
    const { heard, ...handlers } = events();
    let asked = 0;
    const stop = attachStream(
      video,
      { url: '/api/v1/jfox/play/a', mimeType: 'video/mp4' },
      {
        loadHls: async () => (asked++, null),
        ...handlers,
      },
    );
    // At once: playback can be asked for in the same turn.
    expect(video.src).toBe('/api/v1/jfox/play/a');
    expect(heard).toEqual(['attached']);
    stop();
    expect(video.src).toBe('');
    expect(video.log).toEqual(['remove src', 'load']);
    expect(asked).toBe(0);
  });

  it('plays HLS through hls.js with the shell’s worker, and destroys it when stopped', async () => {
    const video = element();
    const { Hls, log, instances } = fakeHls();
    const { heard, ...handlers } = events();
    const stop = attachStream(
      video,
      { url: '/api/v1/jfox/play/h', mimeType: HLS_TYPE },
      {
        loadHls: async () => Hls,
        ...handlers,
      },
    );
    // Nothing to play before hls.js is here.
    expect(heard).toEqual([]);
    await settle();
    expect(log).toEqual([`new ${HLS_WORKER}`, 'attach', 'load /api/v1/jfox/play/h']);
    expect(instances[0]!.config).toEqual({ workerPath: HLS_WORKER, enableWorker: true });
    expect(video.src).toBe('');
    expect(heard).toEqual(['attached']);

    // hls.js recovers from what is not fatal itself; a fatal error is the player's.
    instances[0]!.error(false);
    instances[0]!.error(true);
    expect(heard).toEqual(['attached', 'network']);
    instances[0]!.error(true, 'mediaError');
    expect(heard).toEqual(['attached', 'network', 'decode']);

    stop();
    expect(log.at(-1)).toBe('destroy');
    instances[0]!.error(true);
    expect(heard).toEqual(['attached', 'network', 'decode']);
  });

  it('falls back to the element’s own HLS, and says so when nothing plays it', async () => {
    const native = element(true);
    const { heard: first, ...firstHandlers } = events();
    attachStream(native, { url: '/p', mimeType: HLS_TYPE }, { loadHls: async () => null, ...firstHandlers });
    await settle();
    expect(native.src).toBe('/p');
    expect(first).toEqual(['attached']);

    const plain = element(false);
    const { heard: second, ...secondHandlers } = events();
    const { Hls } = fakeHls(false);
    attachStream(plain, { url: '/p', mimeType: HLS_TYPE }, { loadHls: async () => Hls, ...secondHandlers });
    await settle();
    expect(plain.src).toBe('');
    expect(second).toEqual(['unsupported']);
  });

  it('does not put it down to the format when hls.js itself did not arrive', async () => {
    for (const loadHls of [async () => null, () => Promise.reject(new Error('x'))]) {
      const video = element(false);
      const { heard, ...handlers } = events();
      attachStream(video, { url: '/p', mimeType: HLS_TYPE }, { loadHls, ...handlers });
      await settle();
      expect(video.src).toBe('');
      expect(heard).toEqual(['network']);
    }
  });

  it('starts nothing when stopped before hls.js has arrived', async () => {
    const video = element();
    const { Hls, log } = fakeHls();
    const { heard, ...handlers } = events();
    let arrive: (Hls: HlsClass) => void = () => undefined;
    const stop = attachStream(
      video,
      { url: '/p', mimeType: HLS_TYPE },
      {
        loadHls: () => new Promise((resolve) => (arrive = resolve)),
        ...handlers,
      },
    );
    stop();
    arrive(Hls);
    await settle();
    expect(log).toEqual([]);
    expect(heard).toEqual([]);
  });
});
