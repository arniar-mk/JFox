import { describe, expect, it } from 'vitest';
import { dependencies, version } from '../../../package.json';
import { LICENCE, OPEN_SOURCE_NOTICES, SOURCE_CODE_URL, appVersion, buildLabel } from './about';

describe('the About group', () => {
  it("shows the desktop app's version inside its window, else the interface's own", () => {
    expect(appVersion({ version: '1.4.2' })).toBe('1.4.2');
    expect(appVersion({ version: '' })).toBe(version);
    expect(appVersion(null)).toBe(version);
  });

  it('tells one build of a version from another, where the build says which it is', () => {
    expect(buildLabel('092fe76 2026-12-22')).toBe('Dec 22, 2026 · 092fe76');
    expect(buildLabel('092fe76+ 2026-12-22')).toMatch(/ · 092fe76\+$/);
    expect(buildLabel('')).toBeNull();
    expect(buildLabel('yesterday')).toBeNull();
    // Not a release build.
    expect(buildLabel()).toBeNull();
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
