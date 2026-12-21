import { describe, expect, it } from 'vitest';
import { installDesktopShell, isWindowFullscreen, readDesktopBridge } from './platform';

describe('readDesktopBridge', () => {
  it('accepts what the preload exposes', () => {
    expect(readDesktopBridge({ shell: 'electron', platform: 'darwin', version: '0.1.0' })).toEqual({
      shell: 'electron',
      platform: 'darwin',
      version: '0.1.0',
    });
    // The one event the backend plans to add comes through when it is there; anything else is left behind.
    const onVerificationDone = () => undefined;
    const bridge = readDesktopBridge({ shell: 'electron', platform: 'win32', version: '1', onVerificationDone, x: 1 });
    expect(bridge).toEqual({ shell: 'electron', platform: 'win32', version: '1', onVerificationDone });
    expect(readDesktopBridge({ shell: 'electron', onVerificationDone: 'soon' })).toEqual({
      shell: 'electron',
      platform: '',
      version: '',
    });
  });

  it('is null in a browser, and for anything that is not the bridge', () => {
    expect(readDesktopBridge(undefined)).toBeNull();
    expect(readDesktopBridge(null)).toBeNull();
    expect(readDesktopBridge('electron')).toBeNull();
    expect(readDesktopBridge({})).toBeNull();
    expect(readDesktopBridge({ shell: '' })).toBeNull();
    expect(readDesktopBridge({ platform: 'darwin' })).toBeNull();
  });

  it('tolerates missing details', () => {
    expect(readDesktopBridge({ shell: 'electron' })).toEqual({ shell: 'electron', platform: '', version: '' });
  });
});

describe('isWindowFullscreen', () => {
  const screen = { width: 1728, height: 1117 };
  it('is true only when the window covers the whole screen', () => {
    expect(isWindowFullscreen({ innerWidth: 1728, innerHeight: 1117 }, screen)).toBe(true);
    expect(isWindowFullscreen({ innerWidth: 1440, innerHeight: 900 }, screen)).toBe(false);
    // Maximised under the menu bar is not full screen: the window buttons are still there.
    expect(isWindowFullscreen({ innerWidth: 1728, innerHeight: 1079 }, screen)).toBe(false);
  });
});

describe('installDesktopShell', () => {
  function fakeWindow(innerWidth: number, innerHeight: number) {
    const listeners = new Set<() => void>();
    const dataset: Record<string, string> = {};
    const target = {
      innerWidth,
      innerHeight,
      screen: { width: 1728, height: 1117 },
      document: { documentElement: { dataset } },
      addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
    };
    return { target, dataset, resize: () => listeners.forEach((listener) => listener()), listeners };
  }

  it('marks the root element and follows the window in and out of full screen', () => {
    const { target, dataset, resize, listeners } = fakeWindow(1440, 900);
    const stop = installDesktopShell(
      { shell: 'electron', platform: 'darwin', version: '0.1.0' },
      target as unknown as Window,
    );
    expect(dataset).toEqual({ shell: 'desktop', platform: 'darwin' });

    target.innerWidth = 1728;
    target.innerHeight = 1117;
    resize();
    expect(dataset.window).toBe('fullscreen');

    target.innerHeight = 900;
    resize();
    expect('window' in dataset).toBe(false);

    stop();
    expect(listeners.size).toBe(0);
  });
});
