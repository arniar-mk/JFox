import { describe, expect, it } from 'vitest';
import {
  editionLabel,
  followLabel,
  genreLabel,
  hasJapaneseKana,
  isJapaneseTitle,
  isLikelyChineseText,
  localizeContentText,
  qualityLabel,
  shelfTitle,
  toSimplified,
} from './content';

describe('toSimplified', () => {
  it('converts Traditional Chinese to Simplified Chinese offline', () => {
    expect(toSimplified('整整3年來一直愛慕的巨乳女老師，絲襪美腿、制服誘惑')).toBe(
      '整整3年来一直爱慕的巨乳女老师，丝袜美腿、制服诱惑',
    );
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

describe('shelfTitle and genreLabel', () => {
  it('localizes canonical feed shelves', () => {
    expect(shelfTitle('feed:chinese', '中文字幕', 'zh-CN')).toBe('中文字幕');
    expect(shelfTitle('feed:chinese', '中文字幕', 'en')).toBe('Chinese subtitles');
    expect(shelfTitle('feed:chinese', '中文字幕', 'es')).toBe('Subtítulos chinos');
    expect(shelfTitle('feed:uncensored', '无码精选', 'en')).toBe('Uncensored picks');
  });

  it('localizes Traditional, Simplified, and English genre tags', () => {
    expect(genreLabel('絲襪美腿', 'zh-CN')).toBe('丝袜美腿');
    expect(genreLabel('絲襪美腿', 'en')).toBe('Stockings & Legs');
    expect(genreLabel('絲襪美腿', 'es')).toBe('Medias y piernas');
    expect(genreLabel('Big Tits', 'zh-CN')).toBe('巨乳');
    expect(genreLabel('Big Tits', 'es')).toBe('Pechos grandes');
    expect(genreLabel('Solowork', 'zh-CN')).toBe('单体作品');
    expect(genreLabel('Solowork', 'es')).toBe('En solitario');
    expect(genreLabel('未知自定分类', 'en')).toBe('未知自定分类');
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

  it('normalizes NFKC half-width katakana genres and localizes follow labels', () => {
    expect(genreLabel('中出ｼ', 'zh-CN')).toBe('中出');
    expect(genreLabel('人妻･主婦', 'en')).toBe('Married Woman');
    expect(followLabel('genre', '制服誘惑', 'es')).toBe('Uniforme');
    expect(followLabel('person', '相澤麗羅', 'zh-CN')).toBe('相泽丽罗');
  });
});
