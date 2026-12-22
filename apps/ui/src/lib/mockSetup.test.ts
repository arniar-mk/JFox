import { describe, expect, it } from 'vitest';
import { M8_CAPABILITIES, mockOptions, type MockSetup } from './mockSetup';
import { readPreviews } from './preview';

const setup: MockSetup = { client: 'computer', storage: null, previewPasscode: '2580' };
const options = (search: string) => mockOptions(readPreviews(search), setup);

describe('mockOptions', () => {
  it('runs the demo as it is without a switch', () => {
    expect(options('')).toMatchObject({ sources: 'demo', capabilities: undefined, chart: undefined, hold: false });
    expect(options('').challenge).toBeUndefined();
  });

  it('?backend=m8: every capability off and no chart, the sources left as they are', () => {
    expect(options('?backend=m8')).toMatchObject({ capabilities: M8_CAPABILITIES, chart: false, sources: 'demo' });
    expect(Object.values(M8_CAPABILITIES)).toEqual([false, false, false, false, false]);
  });

  it('?sync=none: a library of imports only, everything else as the demo has it', () => {
    expect(options('?sync=none')).toMatchObject({ capabilities: { subtitleSync: false }, library: undefined });
    expect(options('?backend=m8&sync=none').capabilities).toBe(M8_CAPABILITIES);
  });

  it('?sources=verify starts with the sites asking for their check; ?sources=unsupported with one source left behind', () => {
    expect(options('?sources=verify')).toMatchObject({ sources: 'demo', challenge: true });
    expect(options('?backend=m8&sources=unsupported')).toMatchObject({ sources: 'unsupported', chart: false });
    expect(options('?sources=error').sources).toBe('error');
  });

  it('?sources=none and fresh are a new installation; ?seed=empty alone keeps the sources', () => {
    expect(options('?sources=none').sources).toBe('none');
    expect(options('?sources=fresh').sources).toBe('none');
    expect(options('?seed=empty').sources).toBe('demo');
    expect(options('?seed=empty&sources=none').sources).toBe('none');
  });

  it('?sources=off: the demo’s sources, all switched off; ?sources=removed: every source removed again', () => {
    expect(options('?sources=off').sources).toBe('off');
    expect(options('?backend=m8&sources=removed').sources).toBe('removed');
  });

  it('passes the other switches through', () => {
    expect(options('?lock=1')).toMatchObject({ appLock: { passcode: '2580', locked: true } });
    expect(options('?lock=open')).toMatchObject({ appLock: { passcode: '2580', locked: false } });
    expect(options('?latency=hold')).toMatchObject({ hold: true, latencyMs: undefined });
    expect(options('?latency=800')).toMatchObject({ hold: false, latencyMs: 800 });
    expect(options('?kinds=all').kinds).toEqual(['live-action', 'animation']);
    expect(options('?names=several').names).toBe(true);
    expect(options('').names).toBeUndefined();
    expect(options('?sync=failed').library).toBe('failing');
    expect(options('?phone=pending').phone).toBe('pending');
    expect(options('?client=phone').client).toBe('phone');
    expect(mockOptions({}, { ...setup, client: 'phone', appVersion: '1.2.0' })).toMatchObject({
      client: 'phone',
      appVersion: '1.2.0',
    });
  });
});
