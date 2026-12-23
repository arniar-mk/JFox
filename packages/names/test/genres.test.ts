import { describe, expect, it } from 'vitest';
import { foldName, genreConcept, genreLabel, genreRows, genreWords, shownName } from '../src';

describe('the genre table', () => {
  const LANGUAGES = ['zh-CN', 'en', 'es'] as const;

  it('gives every word for a genre one key', () => {
    for (const label of ['制服诱惑', '制服誘惑', 'Uniform', 'uniform', 'UNIFORM'])
      expect(genreConcept(label)).toBe('uniform');
    expect(genreConcept('水着')).toBe(genreConcept('泳装'));
    // What Taiwan calls them.
    expect(genreConcept('高畫質')).toBe(genreConcept('高清'));
    expect(genreConcept('錄影')).toBe(genreConcept('录像'));
    expect(genreConcept('uncensored-leak')).toBe(genreConcept('無碼流出'));
    expect(genreConcept('Uncensored')).not.toBe(genreConcept('Uncensored Leak'));
  });

  it('has a word for one genre only, in any language', () => {
    const genres = new Map<string, string>();
    for (const row of genreRows) {
      for (const word of new Set(genreWords(row.en).map((entry) => foldName('genre', entry)))) {
        expect(genres.get(word), `${word} for ${row.en}`).toBeUndefined();
        genres.set(word, row.en);
      }
    }
  });

  it('shows a genre by one word in each language, whichever a source has for it', () => {
    for (const row of genreRows) {
      for (const word of genreWords(row.en))
        for (const language of LANGUAGES) expect(genreLabel(word, language), word).toBe(row[language]);
    }
    for (const word of ['水着', '泳装', 'swimsuit', 'Bikini'])
      expect(LANGUAGES.map((language) => genreLabel(word, language))).toEqual(['泳装', 'Swimsuit', 'Traje de baño']);
  });

  it('does not take one genre for another', () => {
    for (const [a, b] of [
      ['老师', '女教师'],
      ['Petite', '贫乳'],
      ['Handjob', 'Masturbation'],
      ['Bukkake', 'Facial'],
      ['Sailor Uniform', 'Uniform'],
      ['无码精选', '无码'],
      ['企划', '特别篇'],
      ['拘束', '束缚'],
    ] as const) {
      expect(genreConcept(a), `${a} ${b}`).not.toBeNull();
      expect(genreConcept(a), `${a} ${b}`).not.toBe(genreConcept(b));
    }
    expect(genreConcept('Featured Actress')).toBe(genreConcept('单体作品'));
    // A schoolgirl is no young woman.
    expect(genreConcept('Schoolgirl')).toBeNull();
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
    expect(genreWords('泳裝')[0]).toBe('泳裝');
  });
});

describe('shownName', () => {
  it('shows characters to a reader of Chinese and Latin letters to the others', () => {
    const names = ['続き一', '系列一', 'Series One'];
    for (const language of ['zh-CN', 'zh-TW', 'zh']) expect(shownName('series', names, language)).toBe('系列一');
    for (const language of ['en', 'es']) expect(shownName('series', names, language)).toBe('Series One');
  });

  it('shows the first name of a person that is not in Latin letters to a reader of Chinese, in kana or not', () => {
    for (const kind of ['person', 'director'] as const) {
      expect(shownName(kind, ['Hana Yamada', '山田はな', '佐藤花子'], 'zh-CN')).toBe('山田はな');
      expect(shownName(kind, ['佐藤花子', '山田はな', 'Hana Yamada'], 'zh-CN')).toBe('佐藤花子');
      expect(shownName(kind, ['山田はな', '佐藤花子', 'Hana Yamada'], 'en')).toBe('Hana Yamada');
    }
  });

  it('shows what there is when no name is in the language, the first of equals', () => {
    expect(shownName('person', ['さくら', 'Sakura'], 'zh-CN')).toBe('さくら');
    expect(shownName('person', ['山田はな', '山田花子'], 'en')).toBe('山田はな');
    expect(shownName('person', ['山田花子', '佐藤花子'], 'zh-CN')).toBe('山田花子');
    expect(shownName('person', ['하나', 'Hana'], 'en')).toBe('Hana');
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
