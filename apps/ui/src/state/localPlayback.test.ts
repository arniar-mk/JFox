import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fileFingerprint,
  getLocalSession,
  localPackageId,
  setLocalSession,
  sortLocalFiles,
  subscribeLocalSession,
  type LocalSession,
} from './localPlayback';

describe('fileFingerprint', () => {
  const file = { name: '雨夜的访客 JFX-204.mp4', size: 1_482_330_112, durationMs: 7_080_420 };

  it('is the same for the same file and differs when name, size or length differ', () => {
    const key = fileFingerprint(file);
    expect(fileFingerprint({ ...file })).toBe(key);
    expect(fileFingerprint({ ...file, name: '雨夜的访客 JFX-204 (1).mp4' })).not.toBe(key);
    expect(fileFingerprint({ ...file, size: file.size + 1 })).not.toBe(key);
    expect(fileFingerprint({ ...file, durationMs: file.durationMs + 60_000 })).not.toBe(key);
  });

  it('does not depend on fractions of a second, on spaces around the name or on how it is composed', () => {
    const key = fileFingerprint(file);
    // The element reports the length a little differently from one load to the next.
    expect(fileFingerprint({ ...file, durationMs: 7_080_180 })).toBe(key);
    expect(fileFingerprint({ ...file, name: ` ${file.name} ` })).toBe(key);
    expect(fileFingerprint({ ...file, name: 'é.mp4' })).toBe(fileFingerprint({ ...file, name: 'é.mp4' }));
  });

  it('keeps nothing readable of the name', () => {
    const key = fileFingerprint(file);
    expect(key).toMatch(/^[0-9a-z]+-[0-9a-z]+-[0-9a-z]+$/);
    expect(key).not.toContain('JFX');
    expect(key).not.toContain('204');
  });

  it('copes with what is not known yet', () => {
    expect(fileFingerprint({ name: '', size: 0, durationMs: 0 })).toMatch(/^[0-9a-z]+-0-0$/);
    expect(fileFingerprint({ name: 'a.mp4', size: -5, durationMs: -5 })).toMatch(/-0-0$/);
  });

  it('names the package of a local file', () => {
    expect(localPackageId('abc-1-2')).toBe('local:abc-1-2');
  });
});

describe('sortLocalFiles', () => {
  const named = (...names: string[]) => names.map((name) => ({ name }));

  it('takes one video and up to two subtitle files, and names the rest', () => {
    const sorted = sortLocalFiles(named('a.MP4', 'a.zh.srt', 'a.ja.VTT', 'a.en.srt', 'b.mkv', 'notes.txt'));
    expect(sorted.video).toEqual({ name: 'a.MP4' });
    expect(sorted.subtitles).toEqual(named('a.zh.srt', 'a.ja.VTT'));
    expect(sorted.rejected).toEqual(['b.mkv', 'a.en.srt', 'notes.txt']);
  });

  it('is content with subtitles alone, or with nothing', () => {
    expect(sortLocalFiles(named('a.srt'))).toEqual({ video: null, subtitles: named('a.srt'), rejected: [] });
    expect(sortLocalFiles([])).toEqual({ video: null, subtitles: [], rejected: [] });
  });
});

describe('the local session', () => {
  afterEach(() => setLocalSession(null));

  it('hands over what was chosen and says when it changes', () => {
    const listener = vi.fn();
    const stop = subscribeLocalSession(listener);
    expect(getLocalSession()).toBeNull();

    const chosen = { video: { name: 'a.mp4' }, subtitles: [] } as unknown as LocalSession;
    setLocalSession(chosen);
    expect(getLocalSession()).toBe(chosen);
    expect(listener).toHaveBeenCalledTimes(1);
    setLocalSession(chosen);
    expect(listener).toHaveBeenCalledTimes(1);

    setLocalSession(null);
    expect(getLocalSession()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setLocalSession(chosen);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
