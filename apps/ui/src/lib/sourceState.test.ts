import { describe, expect, it } from 'vitest';
import type { Source } from '../data/types';
import { plays, sameSources, sourceGap, sourceSet, wayToPlay } from './sourceState';

const source = (id: string, more: Partial<Source> = {}): Source => ({
  id,
  name: id,
  role: 'video',
  enabled: true,
  health: 'ok',
  checkedAt: null,
  provides: ['streams'],
  address: null,
  version: '1.0.0',
  problem: null,
  ...more,
});

const video = source('video');
const off = source('off', { enabled: false });
const meta = source('meta', { role: 'metadata', provides: ['cast'] });
const unsupported = source('browser', { health: 'error', problem: 'unsupported' });
const waiting = source('waiting', { health: 'needs-verification' });

describe('which sources are on', () => {
  it('tells a list of other sources, and not of one that was checked or is not known yet', () => {
    const now = sourceSet([video, off, meta]);
    expect(sameSources(now, sourceSet([{ ...video, health: 'error' }, meta]))).toBe(true);
    expect(sameSources(now, sourceSet([video, { ...off, enabled: true }, meta]))).toBe(false);
    expect(sameSources(now, sourceSet([]))).toBe(false);
    expect([sameSources(null, now), sameSources(now, null)]).toEqual([true, true]);
  });
});

describe('which sources play', () => {
  it('is a video source that is on and that this build can load', () => {
    expect(plays(video)).toBe(true);
    expect(plays(waiting)).toBe(true);
    expect(plays(off)).toBe(false);
    expect(plays(meta)).toBe(false);
    expect(plays(unsupported)).toBe(false);
  });
});

describe('the way to something to play', () => {
  it('is to add a first source, or to see to the ones there are', () => {
    expect(wayToPlay([])).toBe('add');
    expect(wayToPlay([off])).toBe('manage');
    expect(wayToPlay([meta])).toBe('manage');
    expect(wayToPlay([unsupported, off])).toBe('manage');
    expect(wayToPlay([meta, video])).toBeNull();
  });
});

describe('what the sources say about an empty screen', () => {
  it('tells none installed from none on, and names a site that asks for its check', () => {
    expect(sourceGap([])).toBe('none');
    expect(sourceGap([off, { ...meta, enabled: false }])).toBe('off');
    expect(sourceGap([off, waiting])).toBe('verify');
    expect(sourceGap([{ ...waiting, enabled: false }, video])).toBeNull();
    expect(sourceGap([meta])).toBeNull();
  });
});
