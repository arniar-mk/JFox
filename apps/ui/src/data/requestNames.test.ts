import { genreRows } from '@jfox/names';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale, type Locale } from '../i18n';
import type { Vocabulary } from './interpret';
import { setNames } from './names';
import { createNameReader } from './requestNames';

const vocabulary: Vocabulary = {
  people: ['山田花子', 'Hanako Yamada', '佐藤 桜', '瀬戸花子'],
  series: ['系列一'],
  directors: ['导演乙'],
  studios: ['片商一', 'Studio One', 'V-R'],
  // All there are: which of them a word belongs to is for the table to say.
  genres: genreRows.map((row) => row['zh-CN']),
  codeLabels: ['JFX'],
  kinds: ['live-action'],
};

/** What a request looks for in the order it was typed, and behind a minus what it leaves out. */
function readerOf(known: Partial<Vocabulary> = {}) {
  const read = createNameReader({ ...vocabulary, ...known });
  return (text: string): string[] =>
    [...read(text, 2026).tokens]
      .sort((a, b) => a.span[0] - b.span[0])
      .map((token) => `${token.negated ? '-' : ''}${token.type} ${'value' in token ? token.value : ''}`);
}

const locales: Locale[] = ['zh-CN', 'en', 'es'];

beforeEach(() => {
  setLocale('zh-CN');
  setNames([
    { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
    { kind: 'studio', names: ['片商一', 'Studio One'] },
  ]);
});
afterEach(() => setNames([]));

describe('a name typed with a space inside', () => {
  const spaced = [
    ['佐藤 桜', 'person 佐藤 桜'],
    ['山田 花子', 'person 山田花子'],
    ['瀨戶・花子', 'person 瀬戸花子'],
    // By itself its first character is a word of the grammar (片).
    ['片商 一', 'studio 片商一'],
  ] as const;

  it('is left out as one name, whatever "not" is said with and whatever stands beside it', () => {
    const inFront = [
      ...'不要有 不要 不想要 不想看 不看 不考虑 不喜欢 不爱看 讨厌 别要 别给我 别来 别是 不含 不带 不包括 不包含'.split(
        ' ',
      ),
      ...'不是 不能有 不能是 不得有 排除掉 排除 除了 除去 除开 去掉 去除 过滤掉 过滤 屏蔽掉 屏蔽 剔除 略过 跳过'.split(
        ' ',
      ),
      ...'没有 不选 拒绝 非 无 没 不 别 -'.split(' '),
      ...['but not ', 'not ', 'no ', 'without ', 'except for ', 'except ', 'excluding ', 'exclude ', 'minus ', 'sans '],
      'sin ',
    ];
    const behind = '不要 不看 不想看 不想要 不考虑 不喜欢 以外 之外 除外'.split(' ');
    const read = readerOf();
    for (const [typed, name] of spaced) {
      for (const not of inFront) {
        expect(read(`${not}${typed} 雨`), `${not}${typed} 雨`).toEqual([`-${name}`, 'keyword 雨']);
        expect(read(`rain ${not}${typed}`), `rain ${not}${typed}`).toEqual(['keyword rain', `-${name}`]);
      }
      for (const not of behind) {
        expect(read(`${typed}${not}，雨`), `${typed}${not}，雨`).toEqual([`-${name}`, 'keyword 雨']);
      }
    }
  });

  it('is found between other words without a space', () => {
    const read = readerOf();
    expect(read('山田 花子的雨')).toEqual(['person 山田花子', 'keyword 雨']);
    expect(read('雨夜不要山田 花子')).toEqual(['keyword 雨夜', '-person 山田花子']);
    const all = ['-person 瀬戸花子', '-person 山田花子', '-person 佐藤 桜'];
    expect(read('不要瀨戶 花子和山田 花子和佐藤 櫻')).toEqual(all);
    expect(read('和山田 花子类似 雨')).toEqual(['similarTo 山田花子', 'keyword 雨']);
    expect(read('Hanako Yamada和瀨戶 花子')).toEqual(['person 山田花子', 'person 瀬戸花子']);
    expect(read('hotel的片子和瀨戶 花子')).toEqual(['genre 酒店', 'person 瀬戸花子']);
  });

  it('is found beside a word of the grammar that belongs to something unread', () => {
    const read = readerOf();
    expect(read('雨和山田 花子')).toEqual(['keyword 雨和', 'person 山田花子']);
    expect(read('train主演山田 花子')).toEqual(['keyword train主演', 'person 山田花子']);
    expect(read('不要山田 花子不要')).toEqual(['-person 山田花子', 'keyword 不要']);
  });

  it('is not made of pieces of longer words', () => {
    expect(readerOf()('大山田 花子')).toEqual(['keyword 大山田', 'keyword 花子']);
    expect(readerOf({ people: ['雨夜'] })('雨 夜')).toEqual(['keyword 雨', 'keyword 夜']);
    const read = readerOf({ people: ['林 桜', '瀬戸花子'] });
    expect(read('小林 桜子')).toEqual(['keyword 小林', 'keyword 桜子']);
    expect(read('林 桜 rain')).toEqual(['person 林 桜', 'keyword rain']);
    expect(read('类似林 桜')).toEqual(['similarTo 林 桜']);
    expect(read('林 桜，瀨戶花子，林 桜')).toEqual(['person 林 桜', 'person 瀬戸花子']);
  });
});

describe('a name in quotes', () => {
  it('is that name, if it is exactly one', () => {
    const read = readerOf();
    for (const text of ['“山田花子”', '"Hanako Yamada"', '「山田花子」', '“山田 花子”']) {
      expect(read(text), text).toEqual(['person 山田花子']);
    }
    expect(read('“系列一”，“导演乙”，"studio one"')).toEqual(['series 系列一', 'director 导演乙', 'studio 片商一']);
    expect(read('不要“山田花子” 雨')).toEqual(['-person 山田花子', 'keyword 雨']);
  });

  it('stays text otherwise, and a genre does too', () => {
    const read = readerOf();
    for (const words of ['剧情', 'Drama', '山田花子的雨', 'rain', '瀨戶']) {
      expect(read(`“${words}”`), words).toEqual([`keyword ${words}`]);
    }
  });
});

it('finds somebody once, however often they are named', () => {
  expect(readerOf()('瀨戶花子，瀨戶花子，雨，瀨戶花子')).toEqual(['person 瀬戸花子', 'keyword 雨']);
});

describe('a word beside words nobody knows', () => {
  it('is read as it is alone', () => {
    const read = readerOf();
    expect(read('hanakoyamada rain')).toEqual(['person 山田花子', 'keyword rain']);
    expect(read('rain studioone')).toEqual(['keyword rain', 'studio 片商一']);
    const [swimsuit] = read('bikini');
    expect(swimsuit).toMatch(/^genre /);
    expect(read('bikini rain')).toEqual([swimsuit, 'keyword rain']);
    expect(read('rain bikini')).toEqual(['keyword rain', swimsuit]);
  });

  it('is what is written so, not a brand without its marks', () => {
    const read = readerOf();
    expect(read('vr rain')).toEqual(['genre VR', 'keyword rain']);
    expect(read('v-r rain')).toEqual(['studio V-R', 'keyword rain']);
  });
});

describe('what a genre is called', () => {
  it('is text where people say it of any film', () => {
    for (const locale of locales) {
      setLocale(locale);
      const read = readerOf();
      for (const text of [
        ...['best films of 2024', 'train to the coast', 'tall buildings', 'a car ride', 'date night', 'training day'],
        ...['cute', 'model', 'individual', 'featured', 'video', 'recording', 'best', 'boss', 'teacher', 'special'],
        ...['grande', 'jefe', 'docente', 'grabación', 'proyecto', 'el tren', 'modelo'],
        ...['night train', 'like night train', 'Train to the coast', 'Tall buildings'],
      ]) {
        expect(read(text).join(), `${locale}: ${text}`).not.toContain('genre');
      }
    }
  });

  it('is the genre wherever it stands, if it says nothing else', () => {
    const read = readerOf();
    expect(read('drama with Hanako Yamada')).toEqual(['genre 剧情', 'person 山田花子']);
    expect(read('Hanako Yamada drama')).toEqual(['person 山田花子', 'genre 剧情']);
    expect(read('hotel rain')).toEqual(['genre 酒店', 'keyword rain']);
  });

  it('is the genre as the interface writes it, in a clause that has nothing else unread', () => {
    setLocale('en');
    const read = readerOf();
    const [tall, teacher] = [read('Tall')[0]!, read('Teacher')[0]!];
    expect([tall, teacher]).toEqual([expect.stringMatching(/^genre /), 'genre 老师']);
    expect(read('Tall films, not Teacher, rain')).toEqual([tall, `-${teacher}`, 'keyword rain']);
    expect(read('Tall 瀨戶 花子')).toEqual([tall, 'person 瀬戸花子']);
    expect(read('Tall rain')).toEqual(['keyword Tall', 'keyword rain']);
    expect(read('tall')).toEqual(['keyword tall']);
    setLocale('zh-CN');
    expect(readerOf()('Tall')).toEqual(['keyword Tall']);
  });

  it('is read back in every language, for every genre there is', () => {
    const not = { 'zh-CN': '不要', en: 'not ', es: 'no ' };
    for (const locale of locales) {
      setLocale(locale);
      const read = readerOf();
      for (const row of genreRows) {
        const [genre, label] = [`genre ${row['zh-CN']}`, row[locale]];
        // Subtitles in a language are a filter of their own.
        if (/字幕/.test(genre)) continue;
        expect(read(label), `${locale}: ${label}`).toEqual([genre]);
        expect(read(`系列一, ${not[locale]}${label}`), `${locale}: not ${label}`).toEqual([
          'series 系列一',
          `-${genre}`,
        ]);
      }
    }
  });
});

describe('people who are written almost alike', () => {
  it('are found by a character that only names of people keep apart', () => {
    const read = readerOf({ people: ['山田憐'], directors: ['导演採'] });
    for (const text of ['山田憐', '山田怜', '山田 怜']) expect(read(text), text).toEqual(['person 山田憐']);
    expect(read('导演采')).toEqual(['director 导演採']);
    // Words that are no names of people are not kept apart.
    expect(read('採訪 rain')).toEqual(['genre 采访', 'keyword rain']);
  });

  it('are told apart by it when the catalogue has both', () => {
    for (const people of [
      ['山田憐', '山田怜'],
      ['山田怜', '山田憐'],
    ]) {
      const read = readerOf({ people });
      for (const name of people) {
        const [family, given] = [name.slice(0, 2), name.slice(2)];
        for (const text of [name, `${family} ${given}`, `“${name}”`, `主演${family} ${given}`]) {
          expect(read(text), text).toEqual([`person ${name}`]);
        }
        expect(read(`和${name}类似`)).toEqual([`similarTo ${name}`]);
      }
    }
  });
});

it('looks for nobody where a source has no name', () => {
  const read = readerOf({ people: ['Model', 'Unknown', '素人'], studios: ['N/A'] });
  expect(read('model')).toEqual(['keyword model']);
  expect(read('unknown')).toEqual(['keyword unknown']);
  expect(read('素人')).toEqual(['genre 素人']);
  // Somebody is not nobody for being called so too.
  setNames([{ kind: 'person', names: ['山田花子', 'Idol'] }]);
  expect(readerOf({ people: ['山田花子'] })('山田花子')).toEqual(['person 山田花子']);
});
