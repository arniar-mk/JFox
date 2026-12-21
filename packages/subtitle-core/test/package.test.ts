import { describe, expect, it } from 'vitest';
import { checkPackage, deriveBand, hasFlag, isSubtitlePackage, type Cue, type SubtitlePackage } from '../src/index';

const cues: Cue[] = [
  { start: 1000, end: 3000, text: { zh: '好久不见。', ja: 'お久しぶりです。' } },
  { start: 3400, end: 5000, text: { zh: '（听不清）' }, flags: ['unclear'] },
];
const valid: SubtitlePackage = {
  schema: 1,
  id: 'JFX-204',
  unit: { titleId: 'JFX-204', episodeId: null },
  revision: 3,
  kind: 'live-action',
  durationMs: 7_080_000,
  languages: ['zh', 'ja'],
  cues,
  band: deriveBand(cues),
};

describe('checkPackage', () => {
  it('accepts a valid package, with or without alignment', () => {
    expect(checkPackage(valid)).toEqual([]);
    expect(
      isSubtitlePackage({
        ...valid,
        alignment: { method: 'speech-map', offsets: [{ streamKey: 'b-1080', offsetMs: 2400 }] },
      }),
    ).toBe(true);
    expect(isSubtitlePackage({ ...valid, kind: 'animation', cues: [], band: [] })).toBe(true);
  });

  it('rejects values that are not objects', () => {
    expect(checkPackage(null)).toEqual([{ path: '', message: 'not an object' }]);
    expect(isSubtitlePackage([])).toBe(false);
    expect(isSubtitlePackage('{}')).toBe(false);
  });

  it('points at every broken field', () => {
    const paths = (input: unknown) => checkPackage(input).map((i) => i.path);
    expect(paths({ ...valid, schema: 2 })).toEqual(['schema']);
    expect(paths({ ...valid, id: '' })).toEqual(['id']);
    expect(paths({ ...valid, revision: 1.5 })).toEqual(['revision']);
    expect(paths({ ...valid, kind: 'documentary' })).toEqual(['kind']);
    expect(paths({ ...valid, durationMs: 0 })).toEqual(['durationMs']);
    expect(paths({ ...valid, languages: ['zh', 3] })).toEqual(['languages']);
    expect(paths({ ...valid, alignment: 'auto' })).toEqual(['alignment']);
    expect(paths({})).toEqual(['schema', 'id', 'unit', 'revision', 'kind', 'durationMs', 'languages', 'cues', 'band']);
  });

  it('checks cues', () => {
    const paths = (bad: unknown[]) => checkPackage({ ...valid, cues: bad }).map((i) => i.path);
    expect(paths([{ start: 5, end: 5, text: {} }])).toEqual(['cues[0].end']);
    expect(paths([{ start: -1, end: 5, text: {} }])).toEqual(['cues[0].start']);
    expect(
      paths([
        { start: 10, end: 20, text: {} },
        { start: 5, end: 8, text: {} },
      ]),
    ).toEqual(['cues[1].start']);
    expect(paths([{ start: 0, end: 1, text: { zh: 3 } }])).toEqual(['cues[0].text']);
    expect(paths([{ start: 0, end: 1, text: {}, flags: 'unclear' }])).toEqual(['cues[0].flags']);
    expect(paths([null])).toEqual(['cues[0]']);
  });

  it('checks the band', () => {
    const paths = (bad: unknown[]) => checkPackage({ ...valid, band: bad }).map((i) => i.path);
    expect(
      paths([
        [0, 10],
        [5, 20],
      ]),
    ).toEqual(['band[1]']);
    expect(paths([[10, 10]])).toEqual(['band[0]']);
    expect(paths([[0, 10, 20]])).toEqual(['band[0]']);
    expect(
      paths([
        [0, 10],
        [10, 20],
      ]),
    ).toEqual([]);
  });
});

describe('hasFlag', () => {
  it('reads cue flags', () => {
    expect(hasFlag(cues[1]!, 'unclear')).toBe(true);
    expect(hasFlag(cues[0]!, 'unclear')).toBe(false);
  });
});

describe('review regressions: package validation', () => {
  const paths = (input: unknown) => checkPackage(input).map((i) => i.path);

  it('says which title and episode a package belongs to', () => {
    expect(paths({ ...valid, unit: undefined })).toEqual(['unit']);
    expect(paths({ ...valid, unit: { titleId: '', episodeId: null } })).toEqual(['unit.titleId']);
    expect(paths({ ...valid, unit: { titleId: 'ani-1', episodeId: 3 } })).toEqual(['unit.episodeId']);
    expect(paths({ ...valid, unit: { titleId: 'ani-1' } })).toEqual(['unit.episodeId']);
    expect(paths({ ...valid, unit: { titleId: 'ani-1', episodeId: 'ep-03', episodeNumber: 3 } })).toEqual([]);
    expect(paths({ ...valid, unit: { titleId: 'ani-1', episodeId: 'sp-1', episodeNumber: null } })).toEqual([]);
    expect(paths({ ...valid, unit: { titleId: 'ani-1', episodeId: 'ep-03', episodeNumber: 'three' } })).toEqual([
      'unit.episodeNumber',
    ]);
  });

  it('rejects cues and band intervals that run past the duration', () => {
    const short = { ...valid, durationMs: 4000 };
    expect(paths(short)).toEqual(['cues[1].end', 'band[0]']);
    expect(paths({ ...valid, durationMs: 1, cues: [], band: [[0, 2]] })).toEqual(['band[0]']);
    expect(paths({ ...valid, durationMs: 5000 })).toEqual([]);
  });

  it('rejects cue text in a language the package does not list', () => {
    expect(paths({ ...valid, languages: ['zh'] })).toEqual(['cues[0].text.ja']);
    expect(paths({ ...valid, languages: [] })).toEqual(['cues[0].text.zh', 'cues[0].text.ja', 'cues[1].text.zh']);
  });

  it('accepts an optional speaker on a cue and rejects a wrong type', () => {
    const cue = { start: 0, end: 1000, text: { zh: '好久不见。' } };
    expect(paths({ ...valid, cues: [{ ...cue, speaker: '店长' }] })).toEqual([]);
    expect(paths({ ...valid, cues: [{ ...cue, speaker: 7 }] })).toEqual(['cues[0].speaker']);
  });
});
