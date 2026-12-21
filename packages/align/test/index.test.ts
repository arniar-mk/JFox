import { describe, expect, it } from 'vitest';
import * as library from '../src/index';
import {
  ACTIVITY_HOP_MS,
  activityFromPcm,
  align,
  applyAlignment,
  decodeActivity,
  encodeActivity,
  type Interval,
} from '../src/index';
import { createRandom, synthVoice } from './support/synth';

describe('@jfox/align', () => {
  it('exports what the README names', () => {
    const names = [
      'activityFromPcm',
      'createActivityDetector',
      'encodeActivity',
      'decodeActivity',
      'packActivity',
      'unpackActivity',
      'activityFromIntervals',
      'activityToIntervals',
      'activityDensity',
      'activityDurationMs',
      'globalOffset',
      'confidenceFromPsr',
      'alignPiecewise',
      'decideAlignment',
      'countSplits',
      'align',
      'applyAlignment',
      'alignBand',
      'toLocalTime',
      'toReferenceTime',
      'fft',
      'inverseFft',
      'createFftPlan',
    ] as const;
    for (const name of names) expect(typeof library[name]).toBe('function');
    expect(ACTIVITY_HOP_MS).toBe(10);
  });

  it('exports every threshold as a named number', () => {
    const constants = Object.entries(library).filter(([name]) => /^[A-Z][A-Z0-9_]+$/.test(name));
    expect(constants.length).toBeGreaterThan(35);
    for (const [name, value] of constants) {
      if (name === 'ACTIVITY_BAND_HZ') expect(value).toEqual([300, 3000]);
      else expect(typeof value, name).toBe('number');
    }
  });

  it('goes from audio to shifted cues: publisher, package, client', () => {
    // The publisher: the reference audio of JFX-204, its activity map, packed into the package.
    const random = createRandom('JFX-204');
    const phrases: Interval[] = [];
    for (let t = 1500; t < 290_000;) {
      const length = random.int(50, 320) * 10;
      phrases.push([t, t + length]);
      t += length + random.int(40, 900) * 10;
    }
    const durationMs = 300_000;
    const master = synthVoice('JFX-204', 16_000, durationMs, phrases);
    const packed = encodeActivity(activityFromPcm(master, 16_000));
    const cues = phrases.map(([start, end], i) => ({ start, end, text: { zh: `第 ${i + 1} 句` } }));

    // The client: another file of the same film, at another sample rate, 7.3 s of logo in front.
    const leadMs = 7300;
    const film = synthVoice('JFX-204', 22_050, durationMs, phrases);
    const logo = synthVoice('片商一', 22_050, leadMs, [[1500, 5200]]);
    const file = new Float32Array(logo.length + film.length);
    file.set(logo);
    file.set(film, logo.length);

    const reference = decodeActivity(packed);
    expect(reference).not.toBeNull();
    const result = align(reference!, activityFromPcm(file, 22_050));
    expect(result.decision).toEqual({ action: 'apply', reason: 'confident' });
    expect(result.segments).toHaveLength(1);
    expect(Math.abs(result.segments[0]!.offsetMs! - leadMs)).toBeLessThanOrEqual(10);

    const moved = applyAlignment(cues, result.segments).cues;
    expect(moved).toHaveLength(cues.length);
    moved.forEach((cue, i) => {
      expect(Math.abs(cue.start - (cues[i]!.start + leadMs))).toBeLessThanOrEqual(10);
      expect(cue.text).toEqual(cues[i]!.text);
    });
  });
});
