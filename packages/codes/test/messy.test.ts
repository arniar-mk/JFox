import { describe, expect, it } from 'vitest';
import { parseCode, variantKey, type IgnoredPart, type ParsedCode } from '../src/index';

/*
 * File names and page titles as they are met. Every code, site and name
 * here is invented.
 */

const parsed = (input: string): ParsedCode => {
  const result = parseCode(input);
  if (!result) throw new Error(`nothing read from "${input}"`);
  return result;
};
const reasons = (result: ParsedCode): string[] => result.ignored.map((part) => `${part.reason}:${part.text}`);

/** `[input, key, variant key]` */
type Case = readonly [input: string, key: string, variant?: string];

const check = (cases: readonly Case[]): void => {
  for (const [input, key, variant = ''] of cases) {
    const result = parseCode(input);
    expect(result?.key, input).toBe(key);
    expect(variantKey(result!.variant), input).toBe(variant);
  }
};

describe('brackets', () => {
  it('reads a code inside any kind of bracket', () => {
    check([
      ['[JFX-204]', 'JFX-204'],
      ['(JFX-204)', 'JFX-204'],
      ['{JFX-204}', 'JFX-204'],
      ['【JFX-204】', 'JFX-204'],
      ['「JFX-204」', 'JFX-204'],
      ['《JFX-204》', 'JFX-204'],
      ['［ＪＦＸ－２０４］', 'JFX-204'],
      ['[JFX-204] 雨夜的车站', 'JFX-204'],
      ['雨夜的车站 [JFX-204]', 'JFX-204'],
      ['雨夜的车站(jfx204)', 'JFX-204'],
    ]);
  });

  it('sets aside a group at the start that names no code', () => {
    const result = parsed('[字幕组] JFX-204.mp4');
    expect(result.key).toBe('JFX-204');
    expect(reasons(result)).toEqual(['tag:字幕组', 'extension:.mp4']);
    expect(result.confidence).toBe(0.99);
  });

  it('reads markers in brackets wherever they stand', () => {
    check([
      ['[中文字幕] JFX-204', 'JFX-204', 'sub'],
      ['【中文字幕】JFX-204 雨夜的车站', 'JFX-204', 'sub'],
      ['JFX-204 [4K]', 'JFX-204', 'uhd'],
      ['JFX-204[4K][中字]', 'JFX-204', 'sub+uhd'],
      ['[4K] [VR] JFXVR-012', 'JFXVR-012', 'uhd+vr'],
      ['(中文字幕) JFX-204 (CD2)', 'JFX-204', 'sub+cd2'],
    ]);
  });

  it('prefers the code after a bracketed group to one inside it', () => {
    const result = parsed('[ABC-123] JFX-204 雨夜的车站');
    expect(result.key).toBe('JFX-204');
    expect(result.notes).toContain('competing-code');
    expect(result.confidence).toBeLessThan(0.9);
    expect(reasons(result)).toEqual(['other-code:ABC-123', 'text:雨夜的车站']);
  });

  it('does not let a tag that looks like a code win over a real one', () => {
    for (const input of ['[abc123] JFX-204', '[group99] JFX-204.mkv', '(abc 123) JFX-204', '[abc123]jfx-204']) {
      expect(parseCode(input)?.key, input).toBe('JFX-204');
    }
  });

  it('survives brackets that do not close or nest', () => {
    check([
      ['[JFX-204', 'JFX-204'],
      ['JFX-204]', 'JFX-204'],
      [']]JFX-204[[', 'JFX-204'],
      ['[[JFX-204]] [', 'JFX-204'],
      ['[] JFX-204 []', 'JFX-204'],
      ['[(【JFX-204-C】)]', 'JFX-204', 'sub'],
    ]);
  });
});

describe('site prefixes', () => {
  it('sets aside a host name in front of @', () => {
    const result = parsed('films.test@JFX-204.mp4');
    expect(result.key).toBe('JFX-204');
    expect(reasons(result)).toEqual(['site:films.test', 'extension:.mp4']);
    expect(result.span).toEqual({ start: 11, end: 18 });
    expect(result.confidence).toBe(0.99);
  });

  it('sets aside host names however they are attached', () => {
    check([
      ['films.test@JFX-204', 'JFX-204'],
      ['films.test-JFX-204', 'JFX-204'],
      ['films.test_JFX-204', 'JFX-204'],
      ['films.test JFX-204', 'JFX-204'],
      ['[films.test]JFX-204', 'JFX-204'],
      ['www.films.test JFX-204', 'JFX-204'],
      ['WWW.FILMS.TEST@jfx-204', 'JFX-204'],
      ['JFX-204@films.test', 'JFX-204'],
      ['JFX-204 - films.example.mp4', 'JFX-204'],
      ['https://films.test/watch/JFX-204', 'JFX-204'],
    ]);
  });

  it('does not take a site whose name looks like a code for the code', () => {
    for (const input of [
      'abc123.com@JFX-204.mp4',
      'abc123.test@jfx-204-C',
      'www.abc123.com JFX-204',
      'hd800.net@JFX-204',
    ]) {
      const result = parsed(input);
      expect(result.key, input).toBe('JFX-204');
      expect(result.notes, input).not.toContain('competing-code');
      expect(result.ignored[0]?.reason, input).toBe('site');
    }
  });

  it('finds www in front of a host wherever it is attached', () => {
    expect(reasons(parsed('JFX-204-www.films.test.mp4'))).toEqual(['site:www.films.test', 'extension:.mp4']);
    expect(reasons(parsed('JFX-204_www.films.top'))).toEqual(['site:www.films.top']);
    expect(reasons(parsed('www.films.test-JFX-204'))).toEqual(['site:www.films.test']);
  });

  it('takes a word-like ending for a host only with more to go on', () => {
    expect(reasons(parsed('films.top@JFX-204'))).toEqual(['site:films.top']);
    expect(reasons(parsed('www.films.live JFX-204'))).toEqual(['site:www.films.live']);
    expect(reasons(parsed('JFX-204.Live.at.Home'))).toEqual(['text:Live.at.Home']);
    expect(parseCode('JFX.204.top', { minConfidence: 0 })?.key).toBe('JFX-204');
    expect(parseCode('JFX.204.1080p.mkv')?.key).toBe('JFX-204');
  });

  it('sets aside an uploader in front of @', () => {
    const result = parsed('uploader@JFX-204.mp4');
    expect(result.key).toBe('JFX-204');
    expect(reasons(result)).toEqual(['site:uploader', 'extension:.mp4']);
    expect(parseCode('abc123@JFX-204')?.key).toBe('JFX-204');
    expect(parseCode('上传者@jfx204')?.key).toBe('JFX-204');
  });

  it('sets aside several of them in a row', () => {
    const result = parsed('新片@abc001@(片商一)(JFX-204)雨夜的车站.mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.notes).not.toContain('competing-code');
    expect(reasons(result)).toEqual(['site:新片', 'site:abc001', 'text:片商一', 'text:雨夜的车站', 'extension:.mp4']);
    expect(parseCode('abc123@jfx204@xyz')?.key).toBe('JFX-204');
    expect(parseCode('abc123@def456@jfx204')?.key).toBe('JFX-204');
  });

  it('keeps a code that stands in front of @', () => {
    expect(parseCode('JFX-204@uploader')?.key).toBe('JFX-204');
    expect(parseCode('JFX-204@abc')?.key).toBe('JFX-204');
    const two = parsed('JFX-204@KTR-101');
    expect(two.key).toBe('JFX-204');
    expect(two.notes).toContain('competing-code');
  });

  it('keeps a hyphenated code that only looks like a host', () => {
    expect(parseCode('JFX-204.com')?.key).toBe('JFX-204');
  });
});

describe('resolution and other technical suffixes', () => {
  it('ignores them and says which', () => {
    const result = parsed('JFX-204_1080P_x264_AAC.mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.variant.uhd).toBe(false);
    expect(reasons(result)).toEqual(['resolution:1080P', 'codec:x264', 'codec:AAC', 'extension:.mp4']);
    expect(result.confidence).toBe(0.99);
  });

  it('ignores resolutions, frame rates, codecs and sizes in every position', () => {
    check([
      ['JFX-204-1080p', 'JFX-204'],
      ['JFX-204.720p.mkv', 'JFX-204'],
      ['JFX-204 480P', 'JFX-204'],
      ['JFX-204-FHD', 'JFX-204'],
      ['JFX-204_HD', 'JFX-204'],
      ['JFX-204hd', 'JFX-204'],
      ['JFX-204fhd.mp4', 'JFX-204'],
      ['JFX-204 1920x1080 60fps', 'JFX-204'],
      ['JFX-204.H265.HEVC.10bit', 'JFX-204'],
      ['JFX-204 h.264 aac2.0', 'JFX-204'],
      ['JFX-204 [WEB-DL] [1.5GB]', 'JFX-204'],
      ['1080p JFX-204', 'JFX-204'],
      ['[FHD]JFX-204', 'JFX-204'],
      ['JFX-204 高清', 'JFX-204'],
      ['jfx204-720p-x265', 'JFX-204'],
      ['JFX-204 6000kbps 29.97fps', 'JFX-204'],
    ]);
  });

  it('keeps 4K apart from the resolutions it ignores', () => {
    check([
      ['JFX-204-4K', 'JFX-204', 'uhd'],
      ['JFX-204 2160p', 'JFX-204', 'uhd'],
      ['JFX-204.UHD.mkv', 'JFX-204', 'uhd'],
      ['JFX-204 4k 60fps', 'JFX-204', 'uhd'],
      ['JFX-204 1080p', 'JFX-204', ''],
    ]);
  });

  it('does not read a resolution as a part number', () => {
    check([
      ['JFX-204-1080p', 'JFX-204'],
      ['JFX-204-1080p-2', 'JFX-204', 'cd2'],
      ['JFX-204-2-1080p', 'JFX-204', 'cd2'],
      ['JFX-204-720', 'JFX-204'],
      ['JFX-204-4', 'JFX-204', 'cd4'],
    ]);
  });

  it('ignores dates and download counters', () => {
    expect(reasons(parsed('2026-12-13 JFX-204 (1).mp4'))).toEqual(['date:2026-12-13', 'copy:(1)', 'extension:.mp4']);
    expect(reasons(parsed('JFX-204 (2)'))).toEqual(['copy:(2)']);
    expect(parsed('JFX-204 (2)').variant.part).toBeNull();
    expect(parsed('JFX-204①').variant.part).toBeNull();
    expect(parseCode('JFX-204 2026.12.13')?.key).toBe('JFX-204');
  });
});

describe('underscores, lower case, spaces', () => {
  it('reads the usual lower-case and underscore forms', () => {
    check([
      ['jfx_204', 'JFX-204'],
      ['jfx_204_c', 'JFX-204', 'sub'],
      ['jfx-204_cd1', 'JFX-204', 'cd1'],
      ['jfx204', 'JFX-204'],
      ['jfx204.mp4', 'JFX-204'],
      ['jfx-204-uc.mkv', 'JFX-204', 'uncut+sub'],
      ['jfx_204_4k_hevc', 'JFX-204', 'uhd'],
      ['films.test@jfx_204_1080p.mp4', 'JFX-204'],
      ['jfx 204 1080p.mp4', 'JFX-204'],
      ['  jfx-204  ', 'JFX-204'],
      ['\tJFX-204\n', 'JFX-204'],
    ]);
  });

  it('takes a dot for a separator in a name written with dots throughout', () => {
    const result = parsed('JFX.204.1080p.x264-GROUP.mkv');
    expect(result.key).toBe('JFX-204');
    expect(result.confidence).toBe(0.65);
    expect(reasons(result)).toEqual(['resolution:1080p', 'codec:x264', 'text:GROUP', 'extension:.mkv']);
    expect(parseCode('雨夜.jfx.204.720p.HEVC.mkv')?.key).toBe('JFX-204');
    expect(parseCode('The.Night.Station.1080p.mkv')).toBeNull();
    expect(parseCode('Vol.12.Part.2.1080p.mkv')).toBeNull();
    // One dot between a word and a number in ordinary text is not enough.
    expect(parseCode('see jfx.204 for more')).toBeNull();
    expect(parseCode('jfx.204 雨夜的车站.mkv')).toBeNull();
  });

  it('forgives a separator typed twice', () => {
    check([
      ['JFX--204', 'JFX-204'],
      ['jfx__204', 'JFX-204'],
      ['JFX-_204', 'JFX-204'],
      ['JFX -- 204', 'JFX-204'],
    ]);
    expect(parseCode('JFX---204')).toBeNull();
  });

  it('reads a code glued to a date or a counter in front of it', () => {
    check([
      ['20261213JFX-204.mp4', 'JFX-204'],
      ['20261213_101500jfx204c.mp4', 'JFX-204', 'sub'],
      ['000001JFX-204', 'JFX-204'],
    ]);
    expect(parseCode('0001JFX-204')?.key).toBe('0001JFX-204');
  });

  it('does not join a label and a number that only stand near each other', () => {
    expect(parseCode('jfx   204')).toBeNull();
    expect(parseCode('jfx\n\n\n204')).toBeNull();
    expect(parseCode('jfx / 204')).toBeNull();
    expect(parseCode('jfx: 204')).toBeNull();
  });
});

describe('trailing letters', () => {
  it('reads C as subtitled and says it may be a third part', () => {
    for (const input of ['JFX-204C', 'JFX-204-C', 'JFX-204_C', 'jfx204c', 'JFX-204.C.mp4', 'ＪＦＸ－２０４Ｃ']) {
      const result = parsed(input);
      expect(result.key, input).toBe('JFX-204');
      expect(variantKey(result.variant), input).toBe('sub');
      expect(result.notes, input).toContain('ambiguous-c');
    }
    expect(parsed('JFX-204-C 中文字幕').notes).not.toContain('ambiguous-c');
  });

  it('reads the other suffix letters', () => {
    check([
      ['JFX-204A', 'JFX-204', 'cd1'],
      ['JFX-204B', 'JFX-204', 'cd2'],
      ['JFX-204-D', 'JFX-204', 'cd4'],
      ['jfx204h', 'JFX-204', 'cd8'],
      ['JFX-204U', 'JFX-204', 'uncut'],
      ['JFX-204-UC', 'JFX-204', 'uncut+sub'],
      ['JFX-204uc', 'JFX-204', 'uncut+sub'],
      ['JFX-204ch', 'JFX-204', 'sub'],
      ['JFX-204-CH', 'JFX-204', 'sub'],
      ['JFX-204-A-C', 'JFX-204', 'sub+cd1'],
      ['JFX-204-C-B', 'JFX-204', 'sub+cd2'],
      ['JFX-204-U-4K-A', 'JFX-204', 'uncut+uhd+cd1'],
    ]);
  });

  it('keeps an unknown letter out of the code and reports it', () => {
    const result = parsed('JFX-204R.mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.variant.part).toBeNull();
    expect(reasons(result)).toEqual(['suffix:R', 'extension:.mp4']);
    expect(result.notes).toEqual(['unknown-suffix']);
    expect(result.confidence).toBeLessThan(0.8);
  });

  it('reads a suffix letter after a space only when nothing else follows', () => {
    check([
      ['JFX-204 A', 'JFX-204', 'cd1'],
      ['JFX-204 B.mp4', 'JFX-204', 'cd2'],
      ['JFX-204 B [1080p].mkv', 'JFX-204', 'cd2'],
      ['JFX-204 C', 'JFX-204', 'sub'],
      ['JFX-204 A Night Station', 'JFX-204'],
      ['JFX-204 A 雨夜的车站.mp4', 'JFX-204'],
      ['JFX-204 - C', 'JFX-204'],
      ['JFX-204-Arrival', 'JFX-204'],
      ['JFX-204 Ab', 'JFX-204'],
    ]);
  });
});

describe('paths and extensions', () => {
  it('reads the file name and reports the folders above it', () => {
    const input = '/Volumes/disk/films/JFX-204-C.mp4';
    const result = parsed(input);
    expect(result.key).toBe('JFX-204');
    expect(result.variant.subtitled).toBe(true);
    expect(result.ignored).toEqual<IgnoredPart[]>([
      { text: '/Volumes/disk/films/', reason: 'path', start: 0, end: 20 },
      { text: '.mp4', reason: 'extension', start: 29, end: 33 },
    ]);
    expect(input.slice(result.span.start, result.span.end)).toBe('JFX-204');
    expect(result.confidence).toBe(0.99);
  });

  it('finds the code in a folder when the file is named for something else', () => {
    check([
      ['/films/JFX-204/cd2.mp4', 'JFX-204', 'cd2'],
      ['/films/JFX-204/video.mp4', 'JFX-204'],
      ['C:\\films\\KTR-101\\1080p\\part1.mkv', 'KTR-101', 'cd1'],
      ['/films/JFX-204 雨夜的车站/A.mp4', 'JFX-204'],
      ['~/films/jfx204/中文字幕.srt', 'JFX-204', 'sub'],
      ['\\\\nas\\share\\JFX-204\\JFX-204-B.mp4', 'JFX-204', 'cd2'],
      ['file:///films/JFX-204/movie.mkv', 'JFX-204'],
    ]);
  });

  it('prefers the file name to a folder with another code', () => {
    const result = parsed('/films/ABC-123/JFX-204.mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.notes).toContain('competing-code');
    expect(reasons(result)).toEqual(['path:/films/ABC-123/', 'extension:.mp4']);
  });

  it('reads a suffix on a folder that carries the same code', () => {
    const result = parsed('/films/JFX-204-C/JFX-204.mp4');
    expect(variantKey(result.variant)).toBe('sub');
    expect(reasons(result)).toEqual(['path:/films/', 'other-code:JFX-204', 'extension:.mp4']);
  });

  it('does not read markers from folders above the code', () => {
    check([
      ['/films/4K/JFX-204.mp4', 'JFX-204'],
      ['/data/sub/leak/JFX-204.mp4', 'JFX-204'],
      ['/vr/JFX-204/JFX-204.mp4', 'JFX-204'],
    ]);
  });

  it('does not look further up than three folders', () => {
    expect(parseCode('/JFX-204/a/b/c.mp4')?.key).toBe('JFX-204');
    expect(parseCode('/JFX-204/a/b/c/d.mp4')).toBeNull();
  });

  it('treats a slash in a title as text, not as a folder', () => {
    const result = parsed('JFX-204 雨夜/车站');
    expect(result.key).toBe('JFX-204');
    expect(reasons(result)).toEqual(['text:雨夜/车站']);
  });

  it('strips known extensions, two at most', () => {
    check([
      ['JFX-204.mp4', 'JFX-204'],
      ['JFX-204.MKV', 'JFX-204'],
      ['JFX-204.ts', 'JFX-204'],
      ['JFX-204.srt', 'JFX-204'],
      ['JFX-204.mp4.part', 'JFX-204'],
      ['JFX-204.mkv.!qB', 'JFX-204'],
      ['JFX-204.chs.srt', 'JFX-204', 'sub'],
      ['JFX-204.part2.mp4', 'JFX-204', 'cd2'],
      ['JFX-204.mp4 ', 'JFX-204'],
    ]);
    expect(reasons(parsed('JFX-204.mp4.part'))).toEqual(['extension:.mp4.part']);
    expect(reasons(parsed('JFX-204.unknownext'))).toEqual(['text:unknownext']);
  });
});

describe('what was ignored', () => {
  it('returns the title of a page as text', () => {
    const input = 'JFX-204 雨夜的车站 中文字幕 - 片商一';
    const result = parsed(input);
    expect(result.key).toBe('JFX-204');
    expect(result.variant.subtitled).toBe(true);
    expect(result.ignored).toEqual<IgnoredPart[]>([
      { text: '雨夜的车站', reason: 'text', start: 8, end: 13 },
      { text: '片商一', reason: 'text', start: 21, end: 24 },
    ]);
  });

  it('cuts the text at brackets', () => {
    expect(reasons(parsed('[JFX-204][演员甲]雨夜的车站[1080p]'))).toEqual([
      'text:演员甲',
      'text:雨夜的车站',
      'resolution:1080p',
    ]);
    expect(reasons(parsed('JFX-204 (片商一) 雨夜的车站 {演员甲、演员乙}'))).toEqual([
      'text:片商一',
      'text:雨夜的车站',
      'text:演员甲、演员乙',
    ]);
  });

  it('lists everything in text order, with offsets into the text as given', () => {
    const input = '[字幕组] films.test@ＪＦＸ－２０４Ｃ 雨夜的车站 1080p x264 (1).mkv';
    const result = parsed(input);
    expect(reasons(result)).toEqual([
      'tag:字幕组',
      'site:films.test',
      'text:雨夜的车站',
      'resolution:1080p',
      'codec:x264',
      'copy:(1)',
      'extension:.mkv',
    ]);
    for (const part of result.ignored) expect(input.slice(part.start, part.end)).toBe(part.text);
    const starts = result.ignored.map((part) => part.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('never lists a piece twice or the code itself', () => {
    const inputs = [
      '[字幕组] films.test@JFX-204-C 雨夜的车站 1080p.mkv',
      '/films/JFX-204-C/JFX-204 4K [中字].mp4',
      'abc123.com@jfx00204 (118jfx00204) KTR-101 leak',
      'JFX-204xyz ABC-123 [x] (y) {z}',
    ];
    for (const input of inputs) {
      const result = parsed(input);
      const pieces = [...result.ignored, ...result.evidence, result.span].sort((a, b) => a.start - b.start);
      // Two flags may rest on one piece of text (-UC), so equal ranges are allowed; overlaps are not.
      for (let i = 1; i < pieces.length; i++) {
        const [previous, piece] = [pieces[i - 1]!, pieces[i]!];
        const same = previous.start === piece.start && previous.end === piece.end;
        expect(same || piece.start >= previous.end, `${input}: ${JSON.stringify([previous, piece])}`).toBe(true);
      }
    }
  });

  it('reports another code and leaves an unlikely one as text', () => {
    expect(reasons(parsed('JFX-204 KTR-101'))).toEqual(['other-code:KTR-101']);
    expect(reasons(parsed('JFX-204 night 100'))).toEqual(['text:night 100']);
    expect(parsed('JFX-204 night 100').notes).not.toContain('competing-code');
  });

  it('picks the first of two equally likely codes and says there were two', () => {
    const result = parsed('JFX-204 KTR-101.mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.notes).toContain('competing-code');
    expect(result.confidence).toBeLessThan(0.9);
    expect(parsed('JFX-204 jfx204 JFX_204').notes).not.toContain('competing-code');
  });
});

describe('whole names', () => {
  it('reads names with everything at once', () => {
    check([
      ['[字幕组] films.test@JFX-204-C 雨夜的车站 [1080p][x264].mkv', 'JFX-204', 'sub'],
      ['films.test@jfx00204_4k_60fps.mp4', 'JFX-204', 'uhd'],
      ['【中文字幕】【4K】ＪＦＸ－２０４　雨夜的车站　CD1.mp4', 'JFX-204', 'sub+uhd+cd1'],
      ['KTR-101 leak 4K [films.test].mkv', 'KTR-101', 'leaked+uhd'],
      ['KTR-101-U_cd2_1080p.mp4', 'KTR-101', 'uncut+cd2'],
      ['ktr101 uncensored leaked hevc.mkv', 'KTR-101', 'leaked'],
      ['JFXVR-012-A 8K 180 sbs.mp4', 'JFXVR-012', 'uhd+vr+cd1'],
      ['abc-123 remastered 4K.mkv', 'ABC-123', 'uhd+re'],
      ['[films.test] ABC-123 再販 中字.mp4', 'ABC-123', 'sub+re'],
      ['/films/KTR-101 (2026)/KTR-101.cd2.chs.mkv', 'KTR-101', 'sub+cd2'],
    ]);
  });
});
