import { describe, expect, it } from 'vitest';
import { foldName, genreConcept, genreLabel, genreRows, genreWords, shownName } from '../src';

describe('the genre table', () => {
  it('gives every label of a genre one key', () => {
    for (const label of ['制服诱惑', '制服誘惑', 'Uniform', 'uniform', 'UNIFORM'])
      expect(genreConcept(label)).toBe('uniform');
    expect(genreConcept('水着')).toBe(genreConcept('泳装'));
    // What Taiwan calls them.
    expect(genreConcept('高畫質')).toBe(genreConcept('高清'));
    expect(genreConcept('錄影')).toBe(genreConcept('录像'));
    expect(genreConcept('uncensored-leak')).toBe(genreConcept('無碼流出'));
    expect(genreConcept('Uncensored')).not.toBe(genreConcept('Uncensored Leak'));
  });

  it('does not join genres over a word they do not share', () => {
    // One Spanish word for both, and once an English one by mistake.
    expect(genreConcept('老师')).not.toBe(genreConcept('女教师'));
    expect(genreConcept('Petite')).toBe(genreConcept('娇小'));
    expect(genreConcept('Petite')).not.toBe(genreConcept('贫乳'));
  });

  it('knows its own labels and shows each in its language', () => {
    for (const row of genreRows) {
      expect(genreConcept(row['zh-CN'])).not.toBeNull();
      expect(genreConcept(row.en)).not.toBeNull();
      for (const language of ['zh-CN', 'en', 'es'] as const)
        expect(genreLabel(row['zh-CN'], language)).toBe(row[language]);
    }
  });

  it('says so when it does not know a label', () => {
    expect(genreConcept('没有这个类型')).toBeNull();
    expect(genreLabel('没有这个类型', 'en')).toBeNull();
    expect(genreWords('没有这个类型')).toEqual(['没有这个类型']);
  });

  it('lists the words for a genre, each once, whichever is asked about', () => {
    const words = genreWords('Swimsuit');
    expect(words).toEqual(expect.arrayContaining(['水着', '泳装', 'Swimsuit', 'bikini']));
    expect(new Set(words).size).toBe(words.length);
    expect(new Set(genreWords('泳装'))).toEqual(new Set(words));
  });

  it('is keyed by folded words', () => {
    for (const row of genreRows) expect(genreConcept(foldName('genre', row.en))).toBe(genreConcept(row.en));
  });
});

describe('shownName', () => {
  it('shows characters to a reader of Chinese and Latin letters to the others', () => {
    const names = ['山田はな', '山田花子', 'Hanako Yamada'];
    expect(shownName('person', names, 'zh-CN')).toBe('山田花子');
    expect(shownName('person', names, 'en')).toBe('Hanako Yamada');
    expect(shownName('person', names, 'es')).toBe('Hanako Yamada');
  });

  it('shows what there is when no name is in the language, the first of equals', () => {
    expect(shownName('person', ['さくら', 'Sakura'], 'zh-CN')).toBe('さくら');
    expect(shownName('person', ['山田はな', '山田花子'], 'en')).toBe('山田はな');
    expect(shownName('person', ['山田花子', '佐藤花子'], 'zh-CN')).toBe('山田花子');
    expect(shownName('person', [], 'en')).toBe('');
  });

  it('prefers the Latin letters of a brand to its reading in kana', () => {
    expect(shownName('studio', ['スタジオ', 'Studio One'], 'zh-CN')).toBe('Studio One');
    expect(shownName('studio', ['Studio One', '片商一'], 'zh-CN')).toBe('片商一');
  });

  it('shows a genre by the table', () => {
    expect(shownName('genre', ['Uniform'], 'zh-CN')).toBe('制服诱惑');
    expect(shownName('genre', ['没有这个类型', 'Uniform'], 'es')).toBe('Uniforme');
    expect(shownName('genre', ['没有这个类型', 'No Such Genre'], 'en')).toBe('No Such Genre');
  });
});
