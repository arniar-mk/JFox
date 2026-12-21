import { describe, expect, it } from 'vitest';
import { isLocalClient, readPreviews } from './preview';
import { href, lineTimeFromQuery, parseHash, streamFromQuery } from './routes';

describe('readPreviews', () => {
  it('keeps known switches with valid values only', () => {
    expect(readPreviews('?kinds=all&sources=demo&latency=hold&phone=nope&other=1')).toEqual({
      kinds: 'all',
      sources: 'demo',
      latency: 'hold',
    });
    expect(readPreviews('?latency=800')).toEqual({ latency: '800' });
    expect(readPreviews('?latency=soon')).toEqual({});
    expect(readPreviews('')).toEqual({});
    expect(readPreviews('?backend=m8&sources=verify')).toEqual({ backend: 'm8', sources: 'verify' });
    expect(readPreviews('?backend=m9&sources=unsupported')).toEqual({ sources: 'unsupported' });
  });
});

describe('isLocalClient', () => {
  it('is the computer in the shell, from a file or on loopback, never by width', () => {
    expect(isLocalClient({ protocol: 'https:', hostname: '192.168.1.23' }, true)).toBe(true);
    expect(isLocalClient({ protocol: 'file:', hostname: '' }, false)).toBe(true);
    expect(isLocalClient({ protocol: 'http:', hostname: 'localhost' }, false)).toBe(true);
    expect(isLocalClient({ protocol: 'http:', hostname: '127.0.0.1' }, false)).toBe(true);
    expect(isLocalClient({ protocol: 'http:', hostname: '[::1]' }, false)).toBe(true);
    expect(isLocalClient({ protocol: 'http:', hostname: '192.168.1.23' }, false)).toBe(false);
  });
});

describe('player links', () => {
  it('carry a line in subtitle time and a stream', () => {
    const link = href.play('JFX-117', { lineMs: 99_120, stream: 'video-b:1080', episode: null });
    expect(link).toBe('#/play/JFX-117?line=99.1&stream=video-b%3A1080');
    const { query } = parseHash(link);
    expect(lineTimeFromQuery(query)).toBe(99_100);
    expect(streamFromQuery(query)).toBe('video-b:1080');
    expect(streamFromQuery({})).toBeNull();
  });
});
