import { describe, expect, it } from 'vitest';
import { addFiles, fileId, NOTHING_STAGED, readTrack, setTrackLanguage, trackLanguage } from './localFiles';

const file = (name: string, content: string | Uint8Array = 'x') => new File([content as BlobPart], name);

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,500',
  '请进，外面雨很大。',
  '',
  '2',
  '00:00:04,200 --> 00:00:06,800',
  '好久不见。',
  '',
].join('\n');

describe('staging files', () => {
  it('takes one video and up to two subtitle files', () => {
    const video = file('film.mp4');
    const zh = file('film.zh.srt');
    const ja = file('film.ja.vtt');
    const { staged, refused } = addFiles(NOTHING_STAGED, [zh, video, ja]);
    expect(staged.video).toBe(video);
    expect(staged.subtitles).toEqual([zh, ja]);
    expect(refused).toEqual([]);
  });

  it('adds to what is there: a new video replaces the old, a third subtitle file pushes the oldest out', () => {
    const first = addFiles(NOTHING_STAGED, [file('a.mp4'), file('a.zh.srt'), file('a.ja.srt')]).staged;
    const other = file('b.mkv');
    const en = file('a.en.srt');
    const { staged } = addFiles(first, [other, en]);
    expect(staged.video).toBe(other);
    expect(staged.subtitles.map((kept) => kept.name)).toEqual(['a.ja.srt', 'a.en.srt']);
  });

  it('does not take the same file twice', () => {
    const zh = file('a.zh.srt');
    const first = addFiles(NOTHING_STAGED, [zh]).staged;
    expect(addFiles(first, [zh]).staged.subtitles).toEqual([zh]);
  });

  it('names what it refused', () => {
    const { staged, refused } = addFiles(NOTHING_STAGED, [file('notes.txt'), file('a.mp4'), file('b.mp4')]);
    expect(staged.video?.name).toBe('a.mp4');
    expect(refused).toEqual(['b.mp4', 'notes.txt']);
  });

  it('keeps what is staged when nothing usable comes', () => {
    const first = addFiles(NOTHING_STAGED, [file('a.mp4'), file('a.zh.srt')]).staged;
    const { staged } = addFiles(first, [file('cover.jpg')]);
    expect(staged.video).toBe(first.video);
    expect(staged.subtitles).toEqual(first.subtitles);
  });
});

describe('reading a subtitle file', () => {
  it('reads the lines and guesses the language', async () => {
    const track = await readTrack(file('film.srt', SRT));
    expect(track?.cues.map((cue) => cue.text)).toEqual(['请进，外面雨很大。', '好久不见。']);
    expect(track?.guessed).toBe('zh');
  });

  it('reads a file that is not UTF-8', async () => {
    // "好久不见。" in GB18030.
    const bytes = new Uint8Array([
      ...new TextEncoder().encode('1\n00:00:01,000 --> 00:00:03,000\n'),
      0xba,
      0xc3,
      0xbe,
      0xc3,
      0xb2,
      0xbb,
      0xbc,
      0xfb,
      0xa1,
      0xa3,
      ...new TextEncoder().encode('\n'),
    ]);
    const track = await readTrack(file('film.gb.srt', bytes));
    expect(track?.cues[0]?.text).toBe('好久不见。');
  });

  it('answers null for a file that holds no subtitles', async () => {
    expect(await readTrack(file('fake.srt', 'just some text\nand more\n'))).toBeNull();
    expect(await readTrack(file('empty.vtt', 'WEBVTT\n\n'))).toBeNull();
  });

  it('reads a file once', () => {
    const one = file('film.srt', SRT);
    expect(readTrack(one)).toBe(readTrack(one));
  });
});

describe('the language of a file', () => {
  it("is the user's word, else the guess, else Chinese", () => {
    const one = file('film.srt', SRT);
    expect(trackLanguage(one, null)).toBe('zh');
    expect(trackLanguage(one, { cues: [], guessed: 'ja' })).toBe('ja');
    setTrackLanguage(one, 'en');
    expect(trackLanguage(one, { cues: [], guessed: 'ja' })).toBe('en');
  });

  it('gives each file object a number of its own', () => {
    const a = file('same.mp4');
    const b = file('same.mp4');
    expect(fileId(a)).toBe(fileId(a));
    expect(fileId(a)).not.toBe(fileId(b));
  });
});
