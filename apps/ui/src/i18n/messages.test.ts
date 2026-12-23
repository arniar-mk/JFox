import { describe, expect, it } from 'vitest';
import { en, enSources } from './en';
import { es, esSources } from './es';
import { getLocale, locales, offeredLocales } from './index';
import { zhCN, zhCNSources } from './zh-CN';
import { EMPTY_USER_STATE } from '../state/userStore';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('the message catalogue', () => {
  it('has no key defined in two source files', () => {
    // Spreading the sources would silently let the later one win.
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const [owner, messages] of Object.entries(zhCNSources)) {
      for (const key of Object.keys(messages)) {
        if (seen.has(key)) clashes.push(`${key}: ${seen.get(key)} and ${owner}`);
        seen.set(key, owner);
      }
    }
    expect(clashes).toEqual([]);
    expect(seen.size).toBe(Object.keys(zhCN).length);
  });

  it('keeps every screen to keys under its own name', () => {
    for (const [owner, messages] of Object.entries(zhCNSources)) {
      if (owner === 'common') continue;
      const foreign = Object.keys(messages).filter((key) => !key.startsWith(`${owner}.`));
      expect(foreign, `screens/${owner}/messages.ts`).toEqual([]);
    }
    // And nothing shared squats on a screen's prefix.
    const screens = Object.keys(zhCNSources).filter((owner) => owner !== 'common');
    const squatting = Object.keys(zhCNSources.common).filter((key) =>
      screens.some((screen) => key.startsWith(`${screen}.`)),
    );
    expect(squatting).toEqual([]);
  });

  it('has no empty string and no half-width punctuation between Chinese characters', () => {
    for (const [key, text] of Object.entries(zhCN)) {
      expect(text.length, key).toBeGreaterThan(0);
      expect(/[一-鿿][,;:!?][一-鿿]/.test(text), `${key}: ${text}`).toBe(false);
    }
  });

  it('words every per-kind string for both kinds', () => {
    const keys = Object.keys(zhCN);
    for (const key of keys) {
      if (key.endsWith('.live-action')) expect(keys).toContain(key.replace(/\.live-action$/, '.animation'));
      if (key.endsWith('.animation')) expect(keys).toContain(key.replace(/\.animation$/, '.live-action'));
    }
  });
});

describe('second and third languages', () => {
  it('only translates keys that exist, with the same placeholders', () => {
    for (const [localeName, sources] of [
      ['en', enSources],
      ['es', esSources],
    ] as const) {
      for (const [owner, messages] of Object.entries(sources)) {
        for (const [key, text] of Object.entries(messages)) {
          const source = (zhCN as Record<string, string>)[key];
          expect(source, `${localeName}/${owner}: ${key} is not a zh-CN key`).toBeDefined();
          expect(placeholders(text as string), `${localeName}/${owner}: ${key}`).toEqual(placeholders(source!));
        }
      }
    }
  });

  it('has 100% key parity with zh-CN for both en and es', () => {
    const zhKeys = Object.keys(zhCN).sort();
    expect(Object.keys(en).sort()).toEqual(zhKeys);
    expect(Object.keys(es).sort()).toEqual(zhKeys);
  });

  it('has the same words about following something as about somebody, less the Spanish “a”', () => {
    const things = Object.keys(zhCN).filter((key) => key.endsWith('.thing'));
    expect(things.length).toBeGreaterThan(0);
    for (const messages of [zhCN, en, es] as Readonly<Record<string, string>>[]) {
      for (const key of things) {
        const somebody = messages[key.replace(/\.thing$/, '')]!;
        expect(messages[key], key).toBe(messages === es ? somebody.replace(' a {name}', ' {name}') : somebody);
        expect(messages[key], key).not.toContain(' a {name}');
      }
    }
  });

  it('offers English, Chinese and Spanish, and starts a new user in English', () => {
    expect([...locales].sort()).toEqual([...offeredLocales].sort());
    expect(offeredLocales).toEqual(['en', 'zh-CN', 'es']);
    expect(getLocale()).toBe('en');
    expect(EMPTY_USER_STATE.preferences.locale).toBe('en');
  });
});
