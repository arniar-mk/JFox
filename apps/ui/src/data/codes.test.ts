import { describe, expect, it } from 'vitest';
import { canonicalCode, codeLabels, findCodes, sameCode, setAside } from './codes';

describe('catalogue codes (@jfox/codes)', () => {
  it('collects the labels of a catalogue', () => {
    expect(codeLabels(['JFX-204', 'jfx-188', null, 'KTR-101', 'not a code'])).toEqual(['JFX', 'KTR']);
  });

  it('writes every spelling of a code the canonical way', () => {
    for (const typed of ['jfx204', 'JFX-00204', 'JFX_204', 'ＪＦＸ－２０４', '[字幕组]JFX-204-C.mp4']) {
      expect(canonicalCode(typed, ['JFX']), typed).toBe('JFX-204');
    }
    expect(canonicalCode('JFX-83')).toBe('JFX-083');
    expect(canonicalCode('雨夜的访客')).toBeNull();
    expect(canonicalCode('118jfx00204')).toBeNull();
  });

  it('tells whether two spellings are one work', () => {
    expect(sameCode('JFX-204', 'jfx00204')).toBe(true);
    expect(sameCode('JFX-204', 'JFX-205')).toBe(false);
    expect(sameCode(null, 'JFX-204')).toBe(false);
  });

  it('finds codes in running text with the variant glued to each', () => {
    expect(findCodes('JFX-204-C 和 jfx188 还有 JFX-209-UC', ['JFX'])).toEqual([
      { key: 'JFX-204', start: 0, end: 9, variant: 'sub' },
      { key: 'JFX-188', start: 12, end: 18, variant: '' },
      { key: 'JFX-209', start: 22, end: 32, variant: 'uncut+sub' },
    ]);
    // A marker after a space is a word of the request.
    expect(findCodes('JFX-204 中文字幕', ['JFX'])).toEqual([{ key: 'JFX-204', start: 0, end: 7, variant: '' }]);
    expect(findCodes('2024 年以后、剧情向', ['JFX'])).toEqual([]);
  });

  it('sets aside what surrounds a code, and nothing in a request without one', () => {
    expect(setAside('[xxx]JFX-204-C', ['JFX'])).toEqual([[1, 4]]);
    expect(setAside('www.films.test@JFX-204 1080p.mp4', ['JFX']).length).toBeGreaterThanOrEqual(3);
    expect(setAside('2024 年以后、剧情向', ['JFX'])).toEqual([]);
  });
});
