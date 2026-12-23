import { MAX_FILE_BYTES } from '@jfox/subtitle-core';
import { describe, expect, it } from 'vitest';
import { fixtureSummary } from '../../data/fixtures/catalog';
import { MockApi } from '../../data/mockApi';
import {
  arrangeChoices,
  canImportInto,
  codeFromFilename,
  draftBand,
  draftDuration,
  firstLines,
  languageChoices,
  readDraft,
  replacesImport,
  runtimeFit,
  subtitleFiles,
  summarizeProblems,
  unitTakesImport,
  type ImportDraft,
} from './importDraft';
import { SAMPLE_FILENAME, SAMPLE_PROBLEMS, buildSampleSrt } from './sample';

const SRT = `1
00:00:01,000 --> 00:00:03,000
请进，外面雨很大。

2
00:00:04,000 --> 00:00:06,500
好久不见。
`;

const draftOf = (filename: string, content: string): ImportDraft => {
  const draft = readDraft(filename, content);
  if (typeof draft === 'string') throw new Error(draft);
  return draft;
};

describe('subtitleFiles', () => {
  it('takes every .srt and .vtt, in the order given', () => {
    const files = ['b.zh.srt', 'notes.txt', 'a.JA.VTT', 'c.srt', 'a.ass'].map((name) => ({ name }));
    expect(subtitleFiles(files).map(({ name }) => name)).toEqual(['b.zh.srt', 'a.JA.VTT', 'c.srt']);
  });
});

describe('codeFromFilename', () => {
  it('finds a catalogue code however the file is named', () => {
    expect(codeFromFilename('JFX-240.zh.srt')).toBe('JFX-240');
    expect(codeFromFilename('jfx240_chs.srt')).toBe('JFX-240');
    expect(codeFromFilename('[字幕] jfx 240 海边旅馆.vtt')).toBe('JFX-240');
    expect(codeFromFilename(SAMPLE_FILENAME)).toBe('JFX-240');
  });

  it('finds none in a name without one', () => {
    expect(codeFromFilename('海边旅馆.srt')).toBeNull();
    expect(codeFromFilename('subtitles.srt')).toBeNull();
    expect(codeFromFilename('episode 12.srt')).toBeNull();
    expect(codeFromFilename('2024.srt')).toBeNull();
  });
});

describe('readDraft', () => {
  it('reads a clean file: cues, language, length', () => {
    const draft = draftOf('海边旅馆.srt', SRT);
    expect(draft.format).toBe('srt');
    expect(draft.cues).toHaveLength(2);
    expect(draft.language).toBe('zh');
    expect(draft.lastEndMs).toBe(6500);
    expect(draft.problems).toEqual({ skipped: 0, repaired: 0 });
    expect(draft.codeHint).toBeNull();
    expect(draft.content).toBe(SRT);
  });

  it('guesses Japanese from kana and reads WebVTT by its header', () => {
    const draft = draftOf('a.txt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nお久しぶりです。\n');
    expect(draft.format).toBe('vtt');
    expect(draft.language).toBe('ja');
  });

  it('says what is not subtitles, or has not one usable cue', () => {
    expect(readDraft('notes.txt', '今天下雨了。')).toBe('unreadable');
    expect(readDraft('empty.srt', '')).toBe('unreadable');
    expect(readDraft('broken.srt', '1\n00:00:05,000 --> 00:00:02,000\n倒着的\n')).toBe('unreadable');
  });

  it('says what is too large for the library', () => {
    const cue = `\n${SRT}`;
    const most = Math.floor(MAX_FILE_BYTES / new Blob([cue]).size);
    expect(draftOf('long.srt', cue.repeat(most)).cues).toHaveLength(most * 2);
    expect(readDraft('long.srt', cue.repeat(most + 1))).toBe('tooLarge');
  });

  it('shows how the file starts, a line a cue', () => {
    expect(firstLines(draftOf('a.srt', SRT))).toEqual(['请进，外面雨很大。', '好久不见。']);
    const two = '1\n00:00:01,000 --> 00:00:03,000\n请进，\n外面雨很大。\n';
    expect(firstLines(draftOf('a.srt', two))).toEqual(['请进， 外面雨很大。']);
  });

  it('reads the sample: a film of cues with the problems it was given', () => {
    const draft = draftOf(SAMPLE_FILENAME, buildSampleSrt());
    expect(draft.cues.length).toBeGreaterThan(200);
    expect(draft.problems).toEqual(SAMPLE_PROBLEMS);
    expect(draft.diagnostics.map((d) => d.code).sort()).toEqual([
      'bad-timecode',
      'empty-cue',
      'missing-separator',
      'negative-duration',
      'orphan-text',
    ]);
    expect(draft.language).toBe('zh');
    expect(draft.codeHint).toBe('JFX-240');
    // It fits the fixture film it is named after (110 minutes).
    expect(runtimeFit(draft.lastEndMs, 110)).toBeNull();
  });
});

describe('summarizeProblems', () => {
  it('tells dropped cues from repairs', () => {
    const at = { severity: 'warning', line: 1, message: '' } as const;
    expect(
      summarizeProblems([
        { ...at, code: 'bad-timecode' },
        { ...at, code: 'zero-duration' },
        { ...at, code: 'out-of-order' },
        { ...at, code: 'missing-header' },
        { ...at, code: 'orphan-text' },
      ]),
    ).toEqual({ skipped: 2, repaired: 3 });
  });
});

describe('the draft against a film', () => {
  const draft = draftOf('a.srt', SRT);

  it('draws its band against the film when it is longer than the file', () => {
    expect(draftDuration(draft, null)).toBe(6500);
    expect(draftDuration(draft, 2)).toBe(120_000);
    expect(draftDuration({ lastEndMs: 200_000 }, 2)).toBe(200_000);
    // Two lines a second apart are one stretch of conversation.
    expect(draftBand(draft, 120_000)).toEqual([[1000, 6500]]);
  });

  it('notices a file that runs past the film or stops in its first half', () => {
    expect(runtimeFit(110 * 60_000, 110)).toBeNull();
    expect(runtimeFit(111 * 60_000, 110)).toBeNull();
    expect(runtimeFit(125 * 60_000, 110)).toEqual({ kind: 'longer', minutes: 15 });
    expect(runtimeFit(40 * 60_000, 110)).toEqual({ kind: 'shorter' });
    expect(runtimeFit(40 * 60_000, null)).toBeNull();
  });
});

describe('languageChoices', () => {
  it('offers the three, and a fourth when the file is in another', () => {
    expect(languageChoices('ja')).toEqual(['zh', 'ja', 'en']);
    expect(languageChoices('ko')).toEqual(['zh', 'ja', 'en', 'ko']);
  });
});

describe('which titles take a local file', () => {
  const inLibrary = fixtureSummary('JFX-204');
  const missing = fixtureSummary('JFX-240');
  const series = fixtureSummary('ani-yoru-no-eki');
  // A series with subtitles for every episode.
  const complete = { ...series, coverage: { total: 3, withSubtitles: 3, available: [true, true, true] } };

  it('only those the library has nothing for', () => {
    expect(canImportInto(missing)).toBe(true);
    expect(canImportInto(inLibrary)).toBe(false);
    expect(canImportInto(series)).toBe(true);
    expect(canImportInto(complete)).toBe(false);
  });

  it('lets an earlier import be replaced', async () => {
    const api = new MockApi();
    await api.importSubtitles({ target: { titleId: 'JFX-240' }, filename: 'a.srt', content: SRT, language: 'zh' });
    const [imported] = await api.getTitles(['JFX-240']);
    expect(imported!.subtitles).not.toBeNull();
    expect(canImportInto(imported!)).toBe(true);
    expect(replacesImport(imported!.subtitles, 'zh')).toBe(true);
    expect(replacesImport(imported!.subtitles, 'ja')).toBe(false);
    expect(replacesImport(null, 'zh')).toBe(false);
    expect(replacesImport(inLibrary.subtitles, 'zh')).toBe(false);
    // Where the subtitles came from decides, not their revision.
    const firstRevision = { ...inLibrary.subtitles!, revision: 0 };
    expect(replacesImport(firstRevision, 'zh')).toBe(false);
    expect(unitTakesImport(inLibrary.subtitles)).toBe(false);
    expect(unitTakesImport(null)).toBe(true);
  });

  it('lists what can take a file while browsing, everything in a search, the chosen title first', () => {
    const found = [inLibrary, fixtureSummary('JFX-188'), missing, fixtureSummary('JFX-251')];
    expect(arrangeChoices(found, null, true).map((t) => t.id)).toEqual(['JFX-240', 'JFX-251']);
    expect(arrangeChoices(found, fixtureSummary('JFX-251'), true).map((t) => t.id)).toEqual(['JFX-251', 'JFX-240']);
    // A search keeps the order it came in, and shows what the library already covers.
    expect(arrangeChoices(found, null, false).map((t) => t.id)).toEqual(['JFX-204', 'JFX-188', 'JFX-240', 'JFX-251']);
    expect(arrangeChoices(found, missing, false)[0]!.id).toBe('JFX-240');
    const many = Array.from({ length: 20 }, (_, i) => ({ ...missing, id: `X-${i}` }));
    expect(arrangeChoices(many, null, true)).toHaveLength(6);
    expect(arrangeChoices(many, null, false)).toHaveLength(20);
  });
});
