import { createCueIndex, type Cue } from '@jfox/subtitle-core';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../data/api';
import type { Stream } from '../../data/types';
import { EMPTY_USER_STATE, type Progress } from '../../state/userStore';
import {
  activeCues,
  arrangeTracks,
  asksForTime,
  chooseUnit,
  chosenStream,
  clampOffset,
  episodeAfter,
  fileTitle,
  followIndex,
  hoverCue,
  lineStart,
  lineTarget,
  lineUnderWay,
  listLanguages,
  manualOffsetFor,
  manualOffsetOf,
  MODE_OFF,
  modeId,
  NOMINAL_DURATION_MS,
  OFFSET_LIMIT_MS,
  pairingIsPoor,
  pickStream,
  playbackDuration,
  previousLine,
  resolveMode,
  shiftBand,
  shortcutFor,
  shownCue,
  siblingOffset,
  standIns,
  startPosition,
  stepOffset,
  streamsInUse,
  subtitleModes,
  timedTexts,
  troubleOf,
} from './logic';

const cue = (start: number, end: number, text: Cue['text'], flags?: Cue['flags']): Cue => ({
  start,
  end,
  text,
  ...(flags ? { flags } : {}),
});

const CUES: Cue[] = [
  cue(10_000, 13_000, { zh: '好久不见。', ja: 'お久しぶりです。', en: 'It has been a long time.' }),
  cue(14_000, 16_000, { zh: '（听不清）', ja: '（聞き取れません）' }, ['unclear']),
  cue(30_000, 33_000, { ja: '雨、少し弱くなりましたね。' }),
];

describe('subtitles for a player that draws them itself', () => {
  it('moves them onto the stream, the primary language below, and says what is unclear', () => {
    expect(timedTexts(CUES, { primary: 'zh', secondary: 'ja' }, 2400, '(unclear)')).toEqual([
      { startS: 12.4, endS: 15.4, text: 'お久しぶりです。\n好久不见。' },
      { startS: 16.4, endS: 18.4, text: '(unclear)' },
      { startS: 32.4, endS: 35.4, text: '雨、少し弱くなりましたね。' },
    ]);
  });

  it('leaves out what the mode does not show and what falls before the video starts', () => {
    expect(timedTexts(CUES, MODE_OFF, 0, '')).toEqual([]);
    expect(timedTexts(CUES, { primary: 'zh', secondary: null }, -12_000, '?')).toEqual([
      { startS: 0, endS: 1, text: '好久不见。' },
      { startS: 2, endS: 4, text: '?' },
    ]);
  });
});

describe('subtitle modes', () => {
  it('offers the five modes of the product for a catalogue title, in order', () => {
    const modes = subtitleModes(['zh', 'en', 'ja'], true);
    expect(modes.map((option) => option.id)).toEqual(['zh+ja', 'zh', 'en', 'ja', 'off']);
    expect(modes.every((option) => option.available)).toBe(true);
  });

  it('keeps a mode the package cannot serve, marked unavailable', () => {
    const modes = subtitleModes(['zh', 'ja'], true);
    expect(modes.find((option) => option.id === 'en')?.available).toBe(false);
    expect(modes.find((option) => option.id === 'zh+ja')?.available).toBe(true);
    expect(subtitleModes(['zh'], true).find((option) => option.id === 'zh+ja')?.available).toBe(false);
  });

  it('adds a language beyond the usual three after them', () => {
    expect(subtitleModes(['zh', 'ko'], true).map((option) => option.id)).toEqual([
      'zh+ja',
      'zh',
      'en',
      'ja',
      'ko',
      'off',
    ]);
  });

  it('offers only what local files hold', () => {
    expect(subtitleModes(['zh', 'ja'], false).map((option) => option.id)).toEqual(['zh+ja', 'zh', 'ja', 'off']);
    expect(subtitleModes(['en'], false).map((option) => option.id)).toEqual(['en', 'off']);
    expect(subtitleModes([], false).map((option) => option.id)).toEqual(['off']);
  });

  it('names a mode', () => {
    expect(modeId({ primary: 'zh', secondary: 'ja' })).toBe('zh+ja');
    expect(modeId({ primary: 'en', secondary: null })).toBe('en');
    expect(modeId(MODE_OFF)).toBe('off');
  });

  it('resolves the preference against what the subtitles have', () => {
    const preferred = { primary: 'zh', secondary: 'ja' };
    expect(resolveMode(preferred, ['zh', 'en', 'ja'])).toEqual(preferred);
    expect(resolveMode(preferred, ['zh', 'en'])).toEqual({ primary: 'zh', secondary: null });
    expect(resolveMode(preferred, ['en'])).toEqual({ primary: 'en', secondary: null });
    expect(resolveMode(preferred, ['ja'])).toEqual({ primary: 'ja', secondary: null });
    expect(resolveMode(preferred, [])).toEqual(MODE_OFF);
    expect(resolveMode(MODE_OFF, ['zh', 'ja'])).toEqual(MODE_OFF);
  });

  it('lists a row in the languages of the mode, or the first two while off', () => {
    expect(listLanguages({ primary: 'zh', secondary: 'ja' }, ['zh', 'en', 'ja'])).toEqual(['zh', 'ja']);
    expect(listLanguages({ primary: 'en', secondary: null }, ['zh', 'en', 'ja'])).toEqual(['en']);
    expect(listLanguages(MODE_OFF, ['zh', 'en', 'ja'])).toEqual(['zh', 'en']);
  });
});

describe('what a cue shows', () => {
  it('shows the primary line and the secondary one', () => {
    expect(shownCue(CUES[0], { primary: 'zh', secondary: 'ja' })).toEqual({
      unclear: false,
      primary: { language: 'zh', text: '好久不见。' },
      secondary: { language: 'ja', text: 'お久しぶりです。' },
    });
    expect(shownCue(CUES[0], { primary: 'en', secondary: null })?.primary?.text).toBe('It has been a long time.');
  });

  it('says a line is unclear instead of showing text for it', () => {
    expect(shownCue(CUES[1], { primary: 'zh', secondary: 'ja' })).toEqual({
      unclear: true,
      primary: null,
      secondary: null,
    });
  });

  it('shows what there is when a language is missing, and nothing when none of the mode is there', () => {
    const shown = shownCue(CUES[2], { primary: 'zh', secondary: 'ja' });
    expect(shown?.primary).toBeNull();
    expect(shown?.secondary?.text).toBe('雨、少し弱くなりましたね。');
    expect(shownCue(CUES[2], { primary: 'zh', secondary: null })).toBeNull();
  });

  it('shows nothing while off or between lines', () => {
    expect(shownCue(CUES[0], MODE_OFF)).toBeNull();
    expect(shownCue(undefined, { primary: 'zh', secondary: null })).toBeNull();
  });
});

describe('the offset', () => {
  it('steps by half a second from wherever it is', () => {
    expect(stepOffset(2400, 1)).toBe(2900);
    expect(stepOffset(2400, -1)).toBe(1900);
    expect(stepOffset(0, -1)).toBe(-500);
  });

  it('stops at the limit', () => {
    expect(stepOffset(OFFSET_LIMIT_MS, 1)).toBe(OFFSET_LIMIT_MS);
    expect(stepOffset(-OFFSET_LIMIT_MS, -1)).toBe(-OFFSET_LIMIT_MS);
    expect(clampOffset(Number.NaN)).toBe(0);
  });

  it('remembers nothing once the total is the automatic value again', () => {
    expect(manualOffsetFor(2900, 2400)).toBe(2900);
    expect(manualOffsetFor(2400, 2400)).toBeNull();
    expect(manualOffsetFor(0, 0)).toBeNull();
    expect(manualOffsetFor(-500, 0)).toBe(-500);
  });

  it('set for one quality counts for the others of the source and edition, and for nothing else', () => {
    const stream = (id: string, sourceId: string, edition?: string, automaticMs = 0): Stream => ({
      id,
      sourceId,
      sourceName: sourceId,
      quality: id,
      ...(edition ? { edition } : {}),
      alignment: { state: 'estimated', offsetMs: automaticMs, confidence: 1 },
      durationMs: null,
      playback: null,
    });
    const streams = [stream('1080', 'a'), stream('720', 'a'), stream('zh', 'a', '中字'), stream('other', 'b')];
    const [first, second, zh, other] = streams as [Stream, Stream, Stream, Stream];
    const kept: Record<string, number> = { 720: 1000 };
    const setFor = (id: string) => kept[id] ?? null;
    const manual = () => streams.map((one) => manualOffsetOf(one, streams, setFor));
    expect(manual()).toEqual([1000, 1000, null, null]);

    // Its own goes before another's, and leaves that alone.
    kept['1080'] = 2500;
    expect(manual()).toEqual([2500, 1000, null, null]);
    expect([siblingOffset(first, streams, setFor), siblingOffset(second, streams, setFor)]).toEqual([1000, 2500]);
    expect([siblingOffset(zh, streams, setFor), siblingOffset(other, streams, setFor)]).toEqual([null, null]);

    // The automatic value beside one set by hand: kept as this stream's own, and not called manual.
    kept['1080'] = 0;
    expect(manual()).toEqual([null, 1000, null, null]);
  });

  it('moves the band onto the stream and cuts it to the stream', () => {
    const band = [
      [0, 1000],
      [5000, 9000],
    ] as const;
    expect(shiftBand(band, 0, 10_000)).toBe(band);
    expect(shiftBand(band, 2400, 10_000)).toEqual([
      [2400, 3400],
      [7400, 10_000],
    ]);
    expect(shiftBand(band, -2000, 10_000)).toEqual([[3000, 7000]]);
    expect(shiftBand(band, 0, 6000)).toEqual([
      [0, 1000],
      [5000, 6000],
    ]);
    expect(shiftBand(band, 0, 0)).toEqual([]);
  });
});

describe('stepping through lines', () => {
  const index = createCueIndex(CUES);

  it('goes to the next line from anywhere', () => {
    expect(lineTarget(index, 0, 0, 1)).toBe(10_000);
    expect(lineTarget(index, 10_000, 0, 1)).toBe(14_000);
    expect(lineTarget(index, 20_000, 0, 1)).toBe(30_000);
    expect(lineTarget(index, 31_000, 0, 1)).toBeNull();
  });

  it('restarts the line, or goes to the one before when it has only just begun', () => {
    expect(lineTarget(index, 15_500, 0, -1)).toBe(14_000);
    expect(lineTarget(index, 14_400, 0, -1)).toBe(14_000);
    expect(lineTarget(index, 14_400, 0, -1, true)).toBe(10_000);
    // In a gap, the last line spoken is the one under way.
    expect(lineTarget(index, 20_000, 0, -1)).toBe(14_000);
    expect(lineTarget(index, 5000, 0, -1)).toBeNull();
    expect(lineTarget(index, 5000, 0, -1, true)).toBeNull();
    // Nothing before the first line: it starts again, unless the playhead is already there.
    expect(lineTarget(index, 11_000, 0, -1, true)).toBe(10_000);
    expect(lineTarget(index, 10_000, 0, -1)).toBeNull();
  });

  it('walks back one line per press while paused, whatever the speed of the clock', () => {
    // Each press lands on a line's start; the next press goes to the line before, never further.
    const lines = createCueIndex([
      cue(508_000, 510_000, { zh: '一' }),
      cue(688_000, 690_500, { zh: '二' }),
      cue(690_000, 692_000, { zh: '三' }),
      cue(693_000, 695_000, { zh: '四' }),
      cue(698_000, 700_000, { zh: '五' }),
    ]);
    const visited: number[] = [];
    let position = 698_000;
    for (let press = 0; press < 4; press++) {
      position = lineTarget(lines, position, 0, -1)!;
      visited.push(position);
    }
    expect(visited).toEqual([693_000, 690_000, 688_000, 508_000]);
    expect(previousLine(lines, 694_000)).toBe(3);
    expect(previousLine(lines, 693_050)).toBe(2);
    expect(previousLine(lines, 694_000, true)).toBe(2);
  });

  it('knows the line under way, spoken or just spoken', () => {
    expect(lineUnderWay(index, 0)).toBe(-1);
    expect(lineUnderWay(index, 10_000)).toBe(0);
    expect(lineUnderWay(index, 13_500)).toBe(0);
    expect(lineUnderWay(index, 29_999)).toBe(1);
    expect(lineUnderWay(index, 90_000)).toBe(2);
    expect(lineUnderWay(createCueIndex([]), 1000)).toBe(-1);
  });

  it('works on the stream timeline when the subtitles are shifted', () => {
    expect(lineTarget(index, 0, 2400, 1)).toBe(12_400);
    expect(lineTarget(index, 12_400, 2400, 1)).toBe(16_400);
    expect(lineTarget(index, 0, -20_000, 1)).toBe(10_000);
    // A line that would begin before the stream does is played from the stream's start.
    expect(lineTarget(index, 1000, -12_000, -1)).toBe(0);
  });

  it('shows every line spoken at once, in the order they began', () => {
    // A user's SRT: a long line, a short one inside it (a second speaker), then a gap.
    const overlapping = createCueIndex([
      cue(1000, 3500, { zh: '甲' }),
      cue(3400, 3450, { zh: '乙' }),
      cue(5000, 6000, { zh: '丙' }),
    ]);
    expect(activeCues(overlapping, 3420)).toEqual([0, 1]);
    expect(activeCues(overlapping, 3460)).toEqual([0]);
    expect(activeCues(overlapping, 4000)).toEqual([]);
    expect(activeCues(overlapping, 5000)).toEqual([2]);
    expect(activeCues(overlapping, Number.NaN)).toEqual([]);
  });

  it('finds the line an address names to a tenth of a second', () => {
    const lines = createCueIndex([
      cue(2_566_868, 2_572_619, { zh: '好久不见。' }),
      cue(2_575_667, 2_581_000, { zh: '甲' }),
    ]);
    expect(lineStart(lines, 2_566_900)).toBe(2_566_868);
    expect(lineStart(lines, 2_566_800)).toBe(2_566_868);
    expect(lineStart(lines, 2_575_700)).toBe(2_575_667);
    // Nothing starts that near: the time as given.
    expect(lineStart(lines, 2_570_000)).toBe(2_570_000);
    expect(lineStart(createCueIndex([]), 1000)).toBe(1000);
  });

  it('follows the line being spoken, else the last one spoken', () => {
    expect(followIndex(index, 5000)).toBe(-1);
    expect(followIndex(index, 11_000)).toBe(0);
    expect(followIndex(index, 20_000)).toBe(1);
    expect(followIndex(index, 99_000)).toBe(2);
  });

  it('finds the line under the pointer within a few pixels', () => {
    // 100 s over 1000 px: a pixel is 100 ms, three pixels reach 300 ms.
    expect(hoverCue(index, 11_000, 0, 100_000, 1000)).toBe(CUES[0]);
    expect(hoverCue(index, 9800, 0, 100_000, 1000)).toBe(CUES[0]);
    expect(hoverCue(index, 9000, 0, 100_000, 1000)).toBeUndefined();
    expect(hoverCue(index, 13_400, 2400, 100_000, 1000)).toBe(CUES[0]);
    expect(hoverCue(index, 11_000, 0, 0, 0)).toBe(CUES[0]);
  });
});

describe('what is played', () => {
  const stream = (id: string, durationMs: number | null = null): Stream => ({
    id,
    sourceId: id,
    sourceName: id,
    quality: '1080p',
    alignment: { state: 'unknown', offsetMs: 0, confidence: null },
    durationMs,
    playback: null,
  });
  const streams = [stream('a'), stream('b'), stream('c')];

  it('picks the first wanted stream on offer, else the best', () => {
    expect(pickStream(streams, ['x', 'b', 'c'])?.id).toBe('b');
    expect(pickStream(streams, [null, undefined, 'zzz'])?.id).toBe('a');
    expect(pickStream(streams)?.id).toBe('a');
    expect(pickStream([], ['a'])).toBeNull();
  });

  it('knows the viewer’s choice: the address’s, else the one kept, on offer at the moment or not', () => {
    expect(chosenStream(streams, 'b', 'c')).toBe('b');
    expect(chosenStream(streams, 'gone', 'c')).toBe('c');
    expect(chosenStream(streams, null, 'gone')).toBe('gone');
    expect(chosenStream(streams, null, null)).toBeNull();
  });

  it('plays what the player has put in the place of the viewer’s stream, and does not keep it', () => {
    const inUse = (chosen: string | null, standIn: string | null) => {
      const { own, stream: playing, kept } = streamsInUse(streams, chosen, standIn);
      return [own.id, playing.id, kept];
    };
    expect(inUse('b', null)).toEqual(['b', 'b', 'b']);
    expect(inUse('b', 'c')).toEqual(['b', 'c', 'b']);
    // Never chosen: the best is kept, whatever stood in for it.
    expect(inUse(null, 'c')).toEqual(['a', 'c', 'a']);
    // The chosen one is not on offer: the best plays, the choice stays.
    expect(inUse('gone', null)).toEqual(['a', 'a', 'gone']);
  });

  const episode = (id: string) => ({
    id,
    season: null,
    number: Number(id.slice(-1)),
    label: null,
    name: null,
    releaseDate: null,
    runtimeMinutes: 24,
    subtitles: null,
  });
  const series = { id: 'series', episodeCount: 3, episodes: [episode('ep-1'), episode('ep-2'), episode('ep-3')] };
  const film = { id: 'film', episodeCount: null, episodes: [] };
  const progress = (episodeId: string, completed: boolean): Progress => ({
    titleId: 'series',
    episodeId,
    kind: 'animation',
    positionMs: 600_000,
    durationMs: 1_440_000,
    completed,
    streamId: null,
    updatedAt: 0,
  });

  it('plays a film as itself, whatever episode the address names', () => {
    expect(chooseUnit(film, null, EMPTY_USER_STATE)).toEqual({ kind: 'film' });
    expect(chooseUnit(film, 'ep-9', EMPTY_USER_STATE)).toEqual({ kind: 'film' });
  });

  it('plays the episode named, and knows when there is none such', () => {
    expect(chooseUnit(series, 'ep-2', EMPTY_USER_STATE)).toEqual({ kind: 'episode', episode: series.episodes[1] });
    expect(chooseUnit(series, 'ep-9', EMPTY_USER_STATE)).toEqual({ kind: 'missing' });
    expect(chooseUnit({ ...series, episodes: [] }, null, EMPTY_USER_STATE)).toEqual({ kind: 'missing' });
  });

  it('without an episode: the one last played, the one after a finished one, else the first', () => {
    expect(chooseUnit(series, null, EMPTY_USER_STATE)).toEqual({ kind: 'episode', episode: series.episodes[0] });
    const midway = { history: ['series#ep-2'], progress: { 'series#ep-2': progress('ep-2', false) } };
    expect(chooseUnit(series, null, midway)).toEqual({ kind: 'episode', episode: series.episodes[1] });
    const finished = { history: ['series#ep-2'], progress: { 'series#ep-2': progress('ep-2', true) } };
    expect(chooseUnit(series, null, finished)).toEqual({ kind: 'episode', episode: series.episodes[2] });
    const last = { history: ['series#ep-3'], progress: { 'series#ep-3': progress('ep-3', true) } };
    expect(chooseUnit(series, null, last)).toEqual({ kind: 'episode', episode: series.episodes[2] });
  });

  it('knows the episode after this one', () => {
    expect(episodeAfter(series, 'ep-1')?.id).toBe('ep-2');
    expect(episodeAfter(series, 'ep-3')).toBeNull();
    expect(episodeAfter(series, null)).toBeNull();
    expect(episodeAfter(film, null)).toBeNull();
  });

  const at = (startMs: number | null, lineMs: number | null = null) => ({ startMs, lineMs });

  it('starts where the link says, else where the viewer stopped', () => {
    expect(startPosition(at(2_568_400), 0, progress('ep-2', false))).toBe(2_568_400);
    expect(startPosition(at(null), 0, progress('ep-2', false))).toBe(600_000);
    expect(startPosition(at(null), 0, progress('ep-2', true))).toBe(0);
    expect(startPosition(at(null), 0, { ...progress('ep-2', false), positionMs: 5000 })).toBe(0);
    expect(startPosition(at(null), 0, null)).toBe(0);
  });

  it('moves a line named in subtitle time onto the stream by its offset', () => {
    expect(startPosition(at(null, 2_566_000), 2400, null)).toBe(2_568_400);
    expect(startPosition(at(null, 2_566_000), -1000, null)).toBe(2_565_000);
    // The line wins over a time, and a line before the stream's start plays from the start.
    expect(startPosition(at(10_000, 2_566_000), 0, null)).toBe(2_566_000);
    expect(startPosition(at(null, 500), -2000, null)).toBe(0);
  });

  it('starts from the beginning when the address says from=start, and plays', () => {
    const fromStart = { startMs: null, lineMs: null, fromStart: true };
    expect(startPosition(fromStart, 0, progress('ep-2', false))).toBe(0);
    expect(startPosition(fromStart, 2400, progress('ep-2', false), true)).toBe(0);
    expect(asksForTime(fromStart)).toBe(false);
    // A moment named beside it still wins: that link opens there.
    expect(startPosition({ ...fromStart, startMs: 90_000 }, 0, null)).toBe(90_000);
  });

  it('forgets where the viewer stopped when positions are not remembered', () => {
    expect(startPosition(at(null), 0, progress('ep-2', false), false)).toBe(0);
    expect(startPosition(at(90_000), 0, progress('ep-2', false), false)).toBe(90_000);
  });

  it('knows when the address names a time', () => {
    expect(asksForTime(at(null))).toBe(false);
    expect(asksForTime(at(0))).toBe(true);
    expect(asksForTime(at(null, 1000))).toBe(true);
  });

  it('takes the length from the stream, then the subtitles, then the catalogue', () => {
    expect(playbackDuration(stream('a', 7_082_400), 7_080_000, 118)).toBe(7_082_400);
    expect(playbackDuration(stream('a'), 7_080_000, 118)).toBe(7_080_000);
    expect(playbackDuration(stream('a'), null, 118)).toBe(7_080_000);
    expect(playbackDuration(null, null, null)).toBe(NOMINAL_DURATION_MS);
  });
});

describe('local files', () => {
  it('tells when two subtitle files do not go together', () => {
    expect(pairingIsPoor(null)).toBe(false);
    expect(pairingIsPoor({ paired: 300, primaryOnly: 12, secondaryOnly: 9 })).toBe(false);
    expect(pairingIsPoor({ paired: 40, primaryOnly: 280, secondaryOnly: 275 })).toBe(true);
    expect(pairingIsPoor({ paired: 0, primaryOnly: 0, secondaryOnly: 0 })).toBe(false);
  });

  it('lets the track in the language the viewer reads set the timeline', () => {
    const zh = { language: 'zh' };
    const ja = { language: 'ja' };
    expect(arrangeTracks([ja, zh], 'zh')).toEqual({ primary: zh, secondary: ja });
    expect(arrangeTracks([ja, zh], 'en')).toEqual({ primary: ja, secondary: zh });
    expect(arrangeTracks([ja], 'zh')).toEqual({ primary: ja, secondary: null });
    expect(arrangeTracks([], 'zh')).toEqual({ primary: null, secondary: null });
  });

  it('drops a second track in the same language', () => {
    const first = { language: 'zh', name: 'a' };
    const second = { language: 'zh', name: 'b' };
    expect(arrangeTracks([first, second], 'zh')).toEqual({ primary: first, secondary: null });
  });

  it('titles a file by its name without the extension', () => {
    expect(fileTitle('night visitor.1080p.mkv')).toBe('night visitor.1080p');
    expect(fileTitle('  clip.mp4 ')).toBe('clip');
    expect(fileTitle('.hidden')).toBe('.hidden');
    expect(fileTitle('plain')).toBe('plain');
  });
});

describe('keys', () => {
  it('maps the keys of the player', () => {
    expect(shortcutFor({ key: ' ' })).toBe('toggle');
    expect(shortcutFor({ key: 'ArrowLeft' })).toBe('back');
    expect(shortcutFor({ key: 'ArrowRight' })).toBe('forward');
    expect(shortcutFor({ key: 'ArrowUp' })).toBe('volumeUp');
    expect(shortcutFor({ key: 'ArrowDown' })).toBe('volumeDown');
    expect(shortcutFor({ key: '[' })).toBe('offsetEarlier');
    expect(shortcutFor({ key: ']' })).toBe('offsetLater');
    expect(shortcutFor({ key: 'f' })).toBe('fullscreen');
    expect(shortcutFor({ key: 'M' })).toBe('mute');
    expect(shortcutFor({ key: 'Escape' })).toBe('escape');
    expect(shortcutFor({ key: 'a' })).toBeNull();
  });

  it('leaves chords to the system', () => {
    expect(shortcutFor({ key: 'f', metaKey: true })).toBeNull();
    expect(shortcutFor({ key: 'ArrowLeft', altKey: true })).toBeNull();
    expect(shortcutFor({ key: ' ', ctrlKey: true })).toBeNull();
  });
});

describe('a stream that fails', () => {
  const stream = (id: string, played = true): Stream => ({
    id,
    sourceId: id[0]!,
    sourceName: id[0]!,
    quality: id,
    alignment: { state: 'unknown', offsetMs: 0, confidence: null },
    durationMs: null,
    playback: played ? { url: `/play/${id}`, mimeType: 'video/mp4' } : null,
  });
  const streams = ['a1', 'a2', 'b1', 'b2', 'c1'].map((id) => stream(id));
  const [a1, a2, b1] = streams as [Stream, Stream, Stream];
  const ids = (sources: Stream[][]) => sources.map((source) => source.map(({ id }) => id));

  it('may be followed by another source’s, else by another of its own source', () => {
    expect(ids(standIns(streams, a1, a1, () => false))).toEqual([['b1', 'b2'], ['c1'], ['a2']]);
  });

  it('is followed by the viewer’s own first when it stood in for that', () => {
    expect(ids(standIns(streams, b1, a2, () => false))).toEqual([['a2', 'a1'], ['c1'], ['b2']]);
    expect(ids(standIns(streams, a2, a1, () => false))).toEqual([['a1'], ['b1', 'b2'], ['c1']]);
  });

  it('is not followed by one that has failed, or that has nothing to play', () => {
    expect(ids(standIns(streams, b1, a1, (id) => id === 'a1' || id === 'c1'))).toEqual([['a2'], ['b2']]);
    expect(ids(standIns([a1, stream('b1', false)], a1, a1, () => false))).toEqual([]);
  });

  it('is of a wrong format only when it arrives and has never shown anything', () => {
    const gone = new ApiError('unavailable', 'HTTP_502 -');
    expect(troubleOf('unsupported', null, false)).toBe('unsupported');
    expect(troubleOf('unsupported', null, true)).toBe('network');
    expect(troubleOf('unsupported', gone, false)).toBe('network');
    expect(troubleOf('decode', null, true)).toBe('decode');
    expect(troubleOf('decode', gone, true)).toBe('network');
    expect(troubleOf('aborted', null, false)).toBe('network');
  });

  it('wants the site’s check when its address says so, whatever the element made of it', () => {
    const check = new ApiError('needs-verification', 'VERIFICATION_REQUIRED r1');
    expect(troubleOf('unsupported', check, false)).toBe('verify');
    expect(troubleOf('network', check, true)).toBe('verify');
  });
});
