import { describe, expect, it } from 'vitest';
import { createNameIndex, groupKey, type NameGroup } from '../src';

const groups: NameGroup[] = [
  { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
  { kind: 'studio', names: ['Studio One', '片商一'] },
  { kind: 'genre', names: ['Straw Hats', '草帽'] },
  { kind: 'genre', names: ['Uniform', '统一服装'] },
];

describe('createNameIndex', () => {
  const index = createNameIndex(groups);

  it('gives every name of a person one key, however it is written', () => {
    const key = index.key('person', '山田花子');
    for (const name of [
      'Hanako Yamada',
      'hanako yamada',
      '山田はな',
      '山田ハナ',
      '山田 花子',
      '山田花子 (山田はな)',
      'Hanako Yamada（某人）',
    ]) {
      expect(index.key('person', name)).toBe(key);
    }
    expect(index.key('person', '山田花代')).not.toBe(key);
    // In brackets is who else they are called; whether that is one with somebody known, the groups say.
    expect(index.key('person', '某人 (Hanako Yamada)')).toBe(index.key('person', '某人'));
  });

  it('keeps kinds apart: a studio is not the person of that name', () => {
    expect(index.names('director', 'Hanako Yamada')).toEqual(['Hanako Yamada']);
    expect(index.key('director', 'Hanako Yamada')).not.toBe(index.key('director', '山田花子'));
    expect(index.names('series', 'Studio One')).toEqual(['Studio One']);
  });

  it('knows a name nobody linked by its spelling', () => {
    expect(index.key('person', '瀨戶太郎')).toBe(index.key('person', '瀬戸 太郎'));
    expect(index.key('person', '佐藤 (旧名)')).toBe(index.key('person', '佐藤'));
    expect(index.key('series', '系列一 (特別編)')).not.toBe(index.key('series', '系列一'));
    expect(index.names('person', '佐藤')).toEqual(['佐藤']);
    expect(index.shown('person', '佐藤', 'en')).toBe('佐藤');
  });

  it('does not take two names without a letter for one', () => {
    expect(index.key('studio', '!!!')).not.toBe(index.key('studio', '???'));
  });

  it('shows the name of the language', () => {
    expect(index.shown('person', 'Hanako Yamada', 'zh-CN')).toBe('山田花子');
    expect(index.shown('person', '山田はな', 'en')).toBe('Hanako Yamada');
    expect(index.shown('studio', 'STUDIO ONE', 'zh-CN')).toBe('片商一');
  });

  it('joins genres by the table and by groups', () => {
    expect(index.key('genre', '草帽')).toBe(index.key('genre', 'straw-hats'));
    expect(index.shown('genre', '草帽', 'en')).toBe('Straw Hats');
    // A label the table does not know, on the page of one it does.
    expect(index.key('genre', '统一服装')).toBe(index.key('genre', '制服诱惑'));
    expect(index.shown('genre', '统一服装', 'en')).toBe('Uniform');
    // Two labels of one genre keep their own words.
    expect(index.key('genre', '泳装')).toBe(index.key('genre', '水着'));
    expect(index.shown('genre', '泳装', 'zh-CN')).toBe('泳装');
  });
});

describe('groupKey', () => {
  it('does not depend on the order', () => {
    expect(groupKey('person', ['b', 'a', ''])).toBe(groupKey('person', ['a', 'b']));
    expect(groupKey('person', [])).toBe('');
  });
});
