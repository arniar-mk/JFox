import { describe, expect, it } from 'vitest';
import { fixtureSummary } from '../../data/fixtures/catalog';
import { aboutLanguages, describeChange, inSentence, rowLead } from './text';
import { setLocale } from '../../i18n';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

describe('inSentence', () => {
  it('sets a Latin name off with spaces and leaves a Chinese or Japanese one alone', () => {
    expect(`新增${inSentence('English')}字幕`).toBe('新增 English 字幕');
    expect(`新增${inSentence('日本語')}字幕`).toBe('新增日本語字幕');
    expect(inSentence('')).toBe('');
  });
});

describe('describeChange', () => {
  it('words each change, with the language set into the phrase', () => {
    expect(describeChange({ change: 'languageAdded', language: 'en' })).toBe('新增 English 字幕');
    expect(describeChange({ change: 'retranslated', language: 'zh' })).toBe('重做了中文翻译');
    expect(describeChange({ change: 'added', language: null })).toBe('新收录');
    expect(describeChange({ change: 'retimed', language: null })).toBe('修正了时间轴');
  });
});

describe('aboutLanguages', () => {
  it('names every language', () => {
    expect(aboutLanguages('subtitles.imported.removed', ['zh', 'ja'])).toBe('已移除中文、日本語字幕');
    expect(aboutLanguages('subtitles.imported.removed', ['zh', 'en'])).toBe('已移除中文、English 字幕');
    expect(aboutLanguages('subtitles.imported.removeOne', ['en'])).toBe('移除 English 字幕');
  });
});

describe('rowLead', () => {
  const film = fixtureSummary('JFX-209');
  const series = fixtureSummary('ani-yoru-no-eki');
  const episode = { season: null, number: 3, label: null };
  const fact = '新增 English 字幕';

  it('leaves a film to TitleRow, and names the episode of a series', () => {
    expect(rowLead(film, null, fact, false)).toBeUndefined();
    expect(rowLead(series, episode, fact, false)).toBe('第 3 集');
  });

  it('puts the fact after the code or the episode where the row has no column for it', () => {
    expect(rowLead(film, null, fact, true)).toBe('JFX-209 · 新增 English 字幕');
    expect(rowLead(series, episode, fact, true)).toBe('第 3 集 · 新增 English 字幕');
    expect(rowLead({ code: null, episodeCount: null }, null, fact, true)).toBe(fact);
  });
});
