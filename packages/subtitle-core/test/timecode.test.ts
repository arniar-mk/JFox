import { describe, expect, it } from 'vitest';
import { formatSrtTime, formatTimecode, formatVttTime, parseTimecode } from '../src/index';

describe('formatTimecode', () => {
  it('formats hours, minutes and seconds', () => {
    expect(formatTimecode(0)).toBe('00:00:00');
    expect(formatTimecode(2_568_400)).toBe('00:42:48');
    expect(formatTimecode(7_080_000)).toBe('01:58:00');
    expect(formatTimecode(360_000_000)).toBe('100:00:00');
  });

  it('truncates instead of rounding', () => {
    expect(formatTimecode(59_999)).toBe('00:00:59');
    expect(formatTimecode(1999, { fraction: 1 })).toBe('00:00:01.9');
  });

  it('drops the hours under one hour when asked', () => {
    expect(formatTimecode(2_568_400, { hours: 'auto' })).toBe('42:48');
    expect(formatTimecode(3_600_000, { hours: 'auto' })).toBe('01:00:00');
  });

  it('writes fractions with either separator', () => {
    expect(formatTimecode(61_234, { fraction: 3 })).toBe('00:01:01.234');
    expect(formatTimecode(61_234, { fraction: 2, fractionSeparator: ',' })).toBe('00:01:01,23');
    expect(formatTimecode(5, { fraction: 3 })).toBe('00:00:00.005');
  });

  it('keeps the sign of negative values and reads garbage as zero', () => {
    expect(formatTimecode(-1500, { fraction: 1 })).toBe('-00:00:01.5');
    expect(formatTimecode(-0.4)).toBe('00:00:00');
    expect(formatTimecode(Number.NaN)).toBe('00:00:00');
    expect(formatTimecode(Infinity)).toBe('00:00:00');
  });
});

describe('formatVttTime and formatSrtTime', () => {
  it('use the separators of their formats', () => {
    expect(formatVttTime(3_723_004)).toBe('01:02:03.004');
    expect(formatSrtTime(3_723_004)).toBe('01:02:03,004');
  });
  it('clamp negative times to zero', () => {
    expect(formatVttTime(-20)).toBe('00:00:00.000');
  });
});

describe('parseTimecode', () => {
  it('reads both separators', () => {
    expect(parseTimecode('01:02:03.004')).toBe(3_723_004);
    expect(parseTimecode('01:02:03,004')).toBe(3_723_004);
  });

  it('accepts missing hours and a missing fraction', () => {
    expect(parseTimecode('02:03.500')).toBe(123_500);
    expect(parseTimecode('00:00:07')).toBe(7000);
    expect(parseTimecode('1:02:03')).toBe(3_723_000);
  });

  it('reads a short fraction as a decimal', () => {
    expect(parseTimecode('00:00:01,5')).toBe(1500);
    expect(parseTimecode('00:00:01.25')).toBe(1250);
  });

  it('ignores surrounding white space', () => {
    expect(parseTimecode('  00:00:01.000\t')).toBe(1000);
  });

  it('rejects what is not a timecode', () => {
    expect(parseTimecode('')).toBeNull();
    expect(parseTimecode('12')).toBeNull();
    expect(parseTimecode('00:61:00.000')).toBeNull();
    expect(parseTimecode('00:00:75')).toBeNull();
    expect(parseTimecode('aa:bb:cc')).toBeNull();
    expect(parseTimecode('00:00:01.0000')).toBeNull();
  });

  it('round-trips with the formatters', () => {
    for (const ms of [0, 1, 999, 1000, 59_999, 3_600_000, 7_079_999]) {
      expect(parseTimecode(formatVttTime(ms))).toBe(ms);
      expect(parseTimecode(formatSrtTime(ms))).toBe(ms);
    }
  });
});
