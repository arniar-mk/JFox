import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n';
import type { Api } from './api';
import {
  keepNames,
  nameKey,
  nameOf,
  namesOf,
  namesVersion,
  sameFollow,
  sameName,
  setNames,
  subscribeNames,
  uniqueNames,
} from './names';
import type { KnownNames, NameGroup } from './types';

const groups: readonly NameGroup[] = [
  { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
  { kind: 'studio', names: ['片商一', 'Studio One'] },
];

beforeEach(() => setLocale('zh-CN'));
afterEach(() => setNames([]));

describe('who is who', () => {
  it('knows a name by its spelling until more is known', () => {
    expect(sameName('person', '山田花子', 'Hanako Yamada')).toBe(false);
    // The same characters in other forms, with or without a space.
    expect(sameName('person', '瀨戶花子', '瀬戸 花子')).toBe(true);
    expect(sameName('studio', 'STUDIO-ONE', 'Studio One')).toBe(true);
    // Genres have a table of their own.
    expect(sameName('genre', '剧情', 'Drama')).toBe(true);
    expect(namesOf('person', '山田花子')).toEqual(['山田花子']);
  });

  it('joins the names of a group, whichever is asked about', () => {
    setNames(groups);
    expect(sameName('person', 'hanako yamada', '山田はな')).toBe(true);
    expect(nameKey('person', '山田 花子')).toBe(nameKey('person', 'Hanako Yamada'));
    expect(sameName('person', '山田花子 (山田はな)', 'Hanako Yamada')).toBe(true);
    expect(sameName('person', '山田花子', '佐藤')).toBe(false);
    expect(namesOf('person', '山田はな')).toEqual(['山田花子', 'Hanako Yamada', '山田はな']);
  });

  it('keeps the kinds apart', () => {
    setNames(groups);
    expect(sameName('studio', '山田花子', 'Hanako Yamada')).toBe(false);
    expect(sameName('person', '片商一', 'Studio One')).toBe(false);
  });

  it('forgets what it worked out when more becomes known', () => {
    const before = nameKey('person', 'Hanako Yamada');
    expect(nameKey('person', '山田花子')).not.toBe(before);
    setNames(groups);
    expect(nameKey('person', '山田花子')).toBe(nameKey('person', 'Hanako Yamada'));
    setNames([]);
    expect(nameKey('person', 'Hanako Yamada')).toBe(before);
    expect(sameName('person', '山田花子', 'Hanako Yamada')).toBe(false);
  });

  it('compares follows by what they are of, not by their scope', () => {
    setNames(groups);
    const follow = { kind: 'person', name: '山田花子', contentKind: 'live-action' } as const;
    expect(sameFollow(follow, { kind: 'person', name: 'Hanako Yamada' })).toBe(true);
    expect(sameFollow(follow, { kind: 'director', name: '山田花子' })).toBe(false);
  });

  it('gives each once, under the first of the names listed', () => {
    setNames(groups);
    expect(uniqueNames('person', ['Hanako Yamada', '佐藤', '山田花子', '佐 藤'])).toEqual(['Hanako Yamada', '佐藤']);
    expect(uniqueNames('genre', ['剧情', '夜晚', 'Drama'])).toEqual(['剧情', '夜晚']);
  });
});

describe('the name shown', () => {
  it('is the one of the interface language, for any of the names', () => {
    setNames(groups);
    for (const name of groups[0]!.names) expect(nameOf('person', name)).toBe('山田花子');
    expect(nameOf('studio', 'Studio One')).toBe('片商一');
    setLocale('en');
    for (const name of groups[0]!.names) expect(nameOf('person', name)).toBe('Hanako Yamada');
    expect(nameOf('genre', '剧情')).toBe('Drama');
  });

  it('is the name given when no other is known', () => {
    setLocale('en');
    expect(nameOf('person', '佐藤')).toBe('佐藤');
  });
});

describe('news about names', () => {
  it('is told once for each change, and not when nothing changed', () => {
    const heard = vi.fn();
    const stop = subscribeNames(heard);
    const start = namesVersion();
    setNames(groups);
    expect(namesVersion()).not.toBe(start);
    expect(heard).toHaveBeenCalledTimes(1);

    // The same again, in lists of its own as an answer of the backend is.
    const version = namesVersion();
    setNames(structuredClone(groups));
    expect(namesVersion()).toBe(version);
    expect(heard).toHaveBeenCalledTimes(1);

    // One name more, after those that were known.
    setNames([{ kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな', '佐藤'] }, groups[1]!]);
    expect(sameName('person', '佐藤', '山田花子')).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2);

    // Another order may show another name.
    setNames([{ kind: 'person', names: ['Hanako Yamada', '山田花子', '山田はな', '佐藤'] }, groups[1]!]);
    expect(namesVersion()).not.toBe(version);
    expect(heard).toHaveBeenCalledTimes(3);

    stop();
    setNames([]);
    expect(heard).toHaveBeenCalledTimes(3);
  });
});

describe('keeping them up to date', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Keeps them with an Api that answers like this. */
  function keep(answer: () => Promise<KnownNames>) {
    const listeners = new Set<() => void>();
    const api: Partial<Api> = {
      getNames: vi.fn(answer),
      watch(topic, listener) {
        if (topic === 'names') listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const ready = vi.fn();
    const stop = keepNames(api as Api, ready);
    return { getNames: api.getNames, ready, stop, change: () => listeners.forEach((listener) => listener()) };
  }

  it.each([
    ['the first answer', () => Promise.resolve({ revision: 0, groups: [] }), 0],
    ['an answer that fails', () => Promise.reject(new Error('unavailable')), 0],
    ['a second without an answer', () => new Promise<never>(() => undefined), 1000],
  ])('is ready after %s', async (_, answer, ms) => {
    const { ready } = keep(answer);
    vi.advanceTimersByTime(Math.max(0, ms - 1));
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalled();
  });

  it('asks again whenever they change, until it is stopped', () => {
    const { getNames, change, stop } = keep(() => Promise.resolve({ revision: 0, groups: [] }));
    expect(getNames).toHaveBeenCalledTimes(1);
    change();
    expect(getNames).toHaveBeenCalledTimes(2);
    stop();
    change();
    expect(getNames).toHaveBeenCalledTimes(2);
  });
});
