import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setNames } from '../../data/names';
import { setLocale } from '../../i18n';
import { valueChoices } from './values';

beforeEach(() => {
  setLocale('zh-CN');
  setNames([
    { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
    { kind: 'studio', names: ['片商一', 'Studio One'] },
  ]);
});
afterEach(() => setNames([]));

const labels = (choices: ReturnType<typeof valueChoices>) => choices.map(({ label }) => label);

describe('what a filter offers', () => {
  it('is everybody once, whoever the catalogue has under two names', () => {
    const options = ['Hanako Yamada', '佐藤', '山田花子'];
    expect(valueChoices('person', { options })).toEqual([
      { value: 'Hanako Yamada', label: '山田花子', chosen: false },
      { value: '佐藤', label: '佐藤', chosen: false },
    ]);
    setLocale('en');
    expect(labels(valueChoices('person', { options }))).toEqual(['Hanako Yamada', '佐藤']);
  });

  it('has what is chosen first, though the catalogue has it under another name', () => {
    expect(valueChoices('person', { options: ['佐藤', '山田花子'], selected: ['Hanako Yamada'] })).toEqual([
      { value: 'Hanako Yamada', label: '山田花子', chosen: true },
      { value: '佐藤', label: '佐藤', chosen: false },
    ]);
  });

  it('is found by any name, in any of its spellings', () => {
    const options = ['佐藤', '山田花子', '蘇菲婭'];
    for (const typed of ['hanako', '山田はな', 'ＨＡＮＡＫＯ', 'Hanako Yamada']) {
      expect(labels(valueChoices('person', { options }, typed)).slice(0, 1), typed).toEqual(['山田花子']);
    }
    // As it is shown, and as the source writes it.
    for (const typed of ['苏菲娅', '蘇菲婭']) {
      expect(valueChoices('person', { options }, typed), typed).toEqual([
        { value: '蘇菲婭', label: '苏菲娅', chosen: false },
      ]);
    }
  });

  it('includes whatever the sources found, by a name of theirs that is not known here', () => {
    const lists = { options: ['佐藤', '山田花子'], found: ['Studio One', '佐藤'] };
    expect(labels(valueChoices('studio', lists, 'first'))).toEqual(['佐藤', '片商一', 'first']);
  });

  it('ends with the words typed when they are nobody on the list', () => {
    expect(valueChoices('person', { options: ['山田花子'] }, '山田')).toEqual([
      { value: '山田花子', label: '山田花子', chosen: false },
      { value: '山田', label: '山田', chosen: false },
    ]);
    // Known, but not to this list: under the name shown.
    expect(valueChoices('studio', { options: [] }, 'studio one')).toEqual([
      { value: 'studio one', label: '片商一', chosen: false },
    ]);
    expect(labels(valueChoices('person', { options: ['山田花子'] }, '!'))).toEqual(['!']);
  });
});

describe('the genres on offer', () => {
  it('are found in any language, and never made up', () => {
    const options = ['劇情', 'Mature', '自定'];
    expect(labels(valueChoices('genre', { options }))).toEqual(['剧情', '熟女', '自定']);
    expect(labels(valueChoices('genre', { options }, 'drama'))).toEqual(['剧情']);
    expect(labels(valueChoices('genre', { options }, 'madura'))).toEqual(['熟女']);
    expect(valueChoices('genre', { options }, '没有')).toEqual([]);
  });

  it('are one for a word that stands for two, unless the other is chosen', () => {
    setLocale('es');
    const options = ['老师', '女教师'];
    expect(labels(valueChoices('genre', { options }))).toEqual(['Profesora']);
    expect(valueChoices('genre', { options, selected: ['老师', '女教师'] })).toEqual([
      { value: '老师', label: 'Profesora', chosen: true },
      { value: '女教师', label: 'Profesora', chosen: true },
    ]);
  });
});
