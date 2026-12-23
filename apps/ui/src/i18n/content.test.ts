import { foldName, genreConcept, genreRows } from '@jfox/names';
import { Converter } from 'opencc-js';
import { afterEach, describe, expect, it } from 'vitest';
import { setNames } from '../data/names';
import {
  editionLabel,
  followLabel,
  hasJapaneseKana,
  isJapaneseTitle,
  isLikelyChineseText,
  localizeContentText,
  qualityLabel,
  shelfTitle,
  toSimplified,
} from './content';
import { setLocale } from './index';

const LOCALES = ['zh-CN', 'en', 'es'] as const;

/** What a label is in Chinese, English and Spanish. */
const inEach = (label: () => string) =>
  LOCALES.map((locale) => {
    setLocale(locale);
    return label();
  });

afterEach(() => {
  setNames([]);
  setLocale('zh-CN');
});

describe('toSimplified', () => {
  it('converts Traditional Chinese to Simplified Chinese offline', () => {
    expect(toSimplified('整整3年來一直愛慕的巨乳女老師，絲襪美腿、制服誘惑')).toBe(
      '整整3年来一直爱慕的巨乳女老师，丝袜美腿、制服诱惑',
    );
  });

  it('writes no character that is not read as the one it stands for', () => {
    // The character sets of Japan, Taiwan and China: where their pairs of bytes start and end.
    const sets = [
      ['shift_jis', 0x8840, 0xfcfc],
      ['big5', 0xa440, 0xf9fe],
      ['gb2312', 0xb0a1, 0xf7fe],
    ] as const;
    const others: string[] = [];
    for (const [encoding, first, last] of sets) {
      const decoder = new TextDecoder(encoding);
      for (let pair = first; pair <= last; pair += 1) {
        const character = decoder.decode(new Uint8Array([pair >> 8, pair & 0xff]));
        if ((pair & 0xff) < (first & 0xff) || !/^\p{Script=Han}$/u.test(character)) continue;
        const simplified = toSimplified(character);
        if (foldName('series', simplified) !== foldName('series', character)) others.push(character + simplified);
      }
    }
    expect(others).toEqual([]);
  });
});

describe('editionLabel and qualityLabel', () => {
  it('localizes editions across zh-CN, en, and es', () => {
    expect(editionLabel('中字', 'zh-CN')).toBe('中字');
    expect(editionLabel('中字', 'en')).toBe('CN Sub');
    expect(editionLabel('中字', 'es')).toBe('Sub CN');
    expect(editionLabel('无码流出', 'en')).toBe('Uncensored Leak');
    expect(editionLabel('无码流出', 'es')).toBe('Sin censura (filtrado)');
    expect(editionLabel('英字', 'es')).toBe('Sub EN');
  });

  it('localizes 原画 quality and leaves numeric resolutions alone', () => {
    expect(qualityLabel('原画', 'zh-CN')).toBe('原画');
    expect(qualityLabel('原画', 'en')).toBe('Source');
    expect(qualityLabel('原画', 'es')).toBe('Original');
    expect(qualityLabel('1080p', 'es')).toBe('1080p');
  });
});

describe('shelfTitle', () => {
  it('localizes canonical feed shelves', () => {
    expect(inEach(() => shelfTitle('feed:chinese', '中文字幕'))).toEqual([
      '中文字幕',
      'Chinese subtitles',
      'Subtítulos chinos',
    ]);
    expect(inEach(() => shelfTitle('feed:uncensored', '无码精选'))[1]).toBe('Uncensored picks');
    // A shelf of one category has the name of its genre.
    expect(inEach(() => shelfTitle('category:uniform', '制服誘惑'))).toEqual(['制服诱惑', 'Uniform', 'Uniforme']);
  });
});

describe('followLabel', () => {
  it('shows one name of somebody, the one in the language of the interface', () => {
    setNames([
      { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
      { kind: 'series', names: ['係列一', 'Series One'] },
    ]);
    for (const name of ['山田花子', 'Hanako Yamada', '山田はな', 'HANAKO YAMADA'])
      expect(inEach(() => followLabel('person', name))).toEqual(['山田花子', 'Hanako Yamada', 'Hanako Yamada']);
    // The name found is in Simplified characters for a reader of Chinese.
    expect(inEach(() => followLabel('series', 'Series One'))).toEqual(['系列一', 'Series One', 'Series One']);
    // A name says nothing about what else is called that.
    expect(inEach(() => followLabel('studio', 'Hanako Yamada'))[0]).toBe('Hanako Yamada');
  });

  it('shows a name nobody knows another for as it is, in Simplified characters', () => {
    expect(inEach(() => followLabel('person', '佐藤麗羅'))).toEqual(['佐藤丽罗', '佐藤麗羅', '佐藤麗羅']);
    expect(inEach(() => followLabel('person', 'さとう麗羅'))[0]).toBe('さとう麗羅');
  });

  it('never shows somebody under the name of somebody else', () => {
    expect(inEach(() => followLabel('person', '山田憐'))[0]).toBe('山田憐');
    expect(inEach(() => followLabel('director', '山田裏'))[0]).toBe('山田裏');
    expect(inEach(() => followLabel('series', '裏系列'))[0]).toBe('里系列');
  });

  it('shows a genre by one word, whichever a source has for it', () => {
    for (const name of ['制服誘惑', '制服诱惑', 'uniform', 'Uniforme'])
      expect(inEach(() => followLabel('genre', name))).toEqual(['制服诱惑', 'Uniform', 'Uniforme']);
    for (const name of ['百合', '女同', 'Girls Love', 'Lesbian'])
      expect(inEach(() => followLabel('genre', name))).toEqual(['女同', 'Lesbian', 'Lésbico']);
    expect(inEach(() => followLabel('genre', '絲襪美腿'))).toEqual([
      '丝袜美腿',
      'Stockings & Legs',
      'Medias y piernas',
    ]);
    expect(inEach(() => followLabel('genre', '中出ｼ'))[0]).toBe('中出');
    expect(inEach(() => followLabel('genre', '人妻･主婦'))[1]).toBe('Married Woman');
    expect(inEach(() => followLabel('genre', '未知自訂分類'))).toEqual([
      '未知自订分类',
      '未知自訂分類',
      '未知自訂分類',
    ]);
  });

  it('knows a genre in the characters of Hong Kong and Taiwan', () => {
    for (const to of ['t', 'hk', 'tw', 'twp'] as const) {
      const convert = Converter({ from: 'cn', to });
      for (const { 'zh-CN': label } of genreRows) {
        // As a phrase, where the words may differ too, and character by character.
        for (const written of [convert(label), [...label].map((character) => convert(character)).join('')])
          expect(genreConcept(written), `${label} in ${to}: ${written}`).toBe(genreConcept(label));
      }
    }
  });

  it('shows a genre the table does not know by the names the sources have for it', () => {
    setNames([{ kind: 'genre', names: ['自訂分類', 'Custom'] }]);
    expect(inEach(() => followLabel('genre', 'Custom'))).toEqual(['自订分类', 'Custom', 'Custom']);
    expect(inEach(() => followLabel('genre', '自訂分類'))).toEqual(['自订分类', 'Custom', 'Custom']);
  });
});

describe('localizeContentText', () => {
  it('converts Traditional Chinese only in zh-CN mode and keeps Japanese kana intact', () => {
    expect(localizeContentText('制服誘惑', 'zh-CN')).toBe('制服诱惑');
    expect(localizeContentText('ドスケベ講師', 'zh-CN')).toBe('ドスケベ講師');
    expect(localizeContentText('MFYD-221 奇蹟的美體人妻・相澤麗羅', 'zh-CN')).toBe('MFYD-221 奇迹的美体人妻・相泽丽罗');
    expect(localizeContentText('制服誘惑', 'en')).toBe('制服誘惑');
  });

  it('distinguishes real Japanese kana from middots and trailing actress suffixes', () => {
    expect(hasJapaneseKana('MFYD-221 奇蹟的美體人妻・相澤麗羅')).toBe(false);
    expect(hasJapaneseKana('ドスケベ講師')).toBe(true);
    expect(
      isJapaneseTitle('MIDA-903 丈夫直接出租：身高173cm，身材高挑、容貌姣好、四肢修长的名人妻子NTR渡边穗乃香 - 渡部ほの'),
    ).toBe(false);
    expect(isJapaneseTitle('MIDA-903 夫が直接レンタルした高身長人妻')).toBe(true);
    expect(isLikelyChineseText('MIDA-903 丈夫直接出租：身高173cm，身材高挑、容貌姣好、四肢修长的名人妻子NTR')).toBe(true);
    expect(isLikelyChineseText('SSIS-001 密室')).toBe(false);
  });
});
