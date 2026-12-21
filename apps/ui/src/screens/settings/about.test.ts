import { describe, expect, it } from 'vitest';
import { dependencies, version } from '../../../package.json';
import { LICENCE, OPEN_SOURCE_NOTICES, SOURCE_CODE_URL, appVersion } from './about';

describe('the About group', () => {
  it("shows the desktop app's version inside its window, else the interface's own", () => {
    expect(appVersion({ version: '1.4.2' })).toBe('1.4.2');
    expect(appVersion({ version: '' })).toBe(version);
    expect(appVersion(null)).toBe(version);
  });

  it('names the licence the app is published under', () => {
    expect(LICENCE).toBe('AGPL-3.0');
  });

  it('links nowhere until the address of the source code is decided', () => {
    expect(SOURCE_CODE_URL === null || /^https:\/\//.test(SOURCE_CODE_URL)).toBe(true);
  });

  it('has a notice for every third-party package the interface ships', () => {
    const shipped = Object.keys(dependencies).filter((name) => !name.startsWith('@jfox/'));
    const noticed = OPEN_SOURCE_NOTICES.map((notice) => notice.name);
    expect(shipped.filter((name) => !noticed.includes(name))).toEqual([]);
  });

  it('lists each package once, with a licence', () => {
    const names = OPEN_SOURCE_NOTICES.map((notice) => notice.name);
    expect(new Set(names).size).toBe(names.length);
    for (const notice of OPEN_SOURCE_NOTICES) expect(notice.licence, notice.name).not.toBe('');
  });
});
