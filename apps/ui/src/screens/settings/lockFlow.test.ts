import { describe, expect, it } from 'vitest';
import {
  afterWait,
  chooseLength,
  enterPasscode,
  refuseLockFlow,
  startLockFlow,
  stepLength,
  verifiedLockFlow,
  type LockFlow,
  type LockRequest,
} from './lockFlow';

/**
 * Enters one passcode after another and returns where the flow stands and the
 * last request. A `verify` request is answered with `verified`.
 */
function enterAll(flow: LockFlow, entries: readonly string[], verified: 'ok' | 'wrong' = 'ok') {
  let request: LockRequest | null = null;
  for (const digits of entries) {
    ({ flow, request } = enterPasscode(flow, digits));
    if (request?.type === 'verify') flow = verifiedLockFlow(flow, verified);
  }
  return { flow, request };
}

describe('setting a passcode', () => {
  it('asks twice and sends it once both entries agree', () => {
    const start = startLockFlow('set', 0);
    expect(start.step).toBe('new');
    const first = enterPasscode(start, '2580');
    expect(first.request).toBeNull();
    expect(first.flow.step).toBe('repeat');
    const second = enterPasscode(first.flow, '2580');
    expect(second.request).toEqual({ type: 'set', passcode: '2580' });
  });

  it('starts over when the two entries differ, and sends nothing', () => {
    const { flow, request } = enterAll(startLockFlow('set', 0), ['2580', '2581']);
    expect(request).toBeNull();
    expect(flow.step).toBe('new');
    expect(flow.error).toBe('mismatch');
    expect(flow.next).toBe('');
    // The next attempt clears the message.
    expect(enterPasscode(flow, '1357').flow.error).toBeNull();
  });

  it('takes six digits when asked to, and only while the passcode is being chosen', () => {
    const six = chooseLength(startLockFlow('set', 0), 6);
    expect(stepLength(six)).toBe(6);
    expect(enterPasscode(six, '2580')).toEqual({ flow: six, request: null });
    const repeat = enterPasscode(six, '123456').flow;
    expect(chooseLength(repeat, 4)).toBe(repeat);
    expect(enterPasscode(repeat, '123456').request).toEqual({ type: 'set', passcode: '123456' });
  });

  it('ignores an entry that is not all digits or not complete', () => {
    const start = startLockFlow('set', 0);
    expect(enterPasscode(start, '25a0')).toEqual({ flow: start, request: null });
    expect(enterPasscode(start, '258')).toEqual({ flow: start, request: null });
  });
});

describe('changing the passcode', () => {
  it('checks the current one first, at its own length, before asking for anything else', () => {
    const start = startLockFlow('change', 6);
    expect(start.step).toBe('current');
    expect(stepLength(start)).toBe(6);
    const { flow, request } = enterPasscode(start, '123456');
    expect(request).toEqual({ type: 'verify', passcode: '123456' });
    // Nothing moves on until the answer is in.
    expect(flow.step).toBe('current');
  });

  it('says at once that the current passcode is wrong, and asks for it again', () => {
    const { flow } = enterAll(startLockFlow('change', 4), ['0000'], 'wrong');
    expect(flow).toMatchObject({ step: 'current', current: '', error: 'wrong' });
    expect(enterPasscode(flow, '2580').request).toEqual({ type: 'verify', passcode: '2580' });
  });

  it('asks for the current passcode again when the check did not go through', () => {
    const { flow } = enterPasscode(startLockFlow('change', 4), '2580');
    expect(verifiedLockFlow(flow, 'failed')).toMatchObject({ step: 'current', current: '', error: 'failed' });
  });

  it('then takes the new one twice and sends it with the current one', () => {
    const { flow, request } = enterAll(startLockFlow('change', 6), ['123456', '2580', '2580']);
    expect(request).toEqual({ type: 'set', passcode: '2580', current: '123456' });
    expect(flow.error).toBeNull();
  });

  it('keeps the current passcode when the new entries differ', () => {
    const { flow } = enterAll(startLockFlow('change', 4), ['1111', '2580', '2581']);
    expect(flow.step).toBe('new');
    expect(flow.current).toBe('1111');
    expect(enterAll(flow, ['2580', '2580']).request).toEqual({ type: 'set', passcode: '2580', current: '1111' });
  });

  it('goes back to the current passcode when the backend refuses it after all', () => {
    const { flow } = enterAll(startLockFlow('change', 4), ['2580', '1357', '1357']);
    const refused = refuseLockFlow(flow, 'invalid');
    expect(refused).toMatchObject({ step: 'current', current: '', next: '', error: 'wrong' });
  });

  it('ignores an answer that arrives after the flow has moved on', () => {
    const { flow } = enterAll(startLockFlow('change', 4), ['2580']);
    expect(flow.step).toBe('new');
    expect(verifiedLockFlow(flow, 'wrong')).toBe(flow);
  });
});

describe('turning the lock off', () => {
  it('sends the removal as soon as the current passcode is in', () => {
    const { request } = enterPasscode(startLockFlow('remove', 4), '2580');
    expect(request).toEqual({ type: 'set', passcode: null, current: '2580' });
  });

  it('asks again after a wrong passcode', () => {
    const { flow } = enterPasscode(startLockFlow('remove', 4), '0000');
    const refused = refuseLockFlow(flow, 'invalid');
    expect(refused).toMatchObject({ step: 'current', current: '', error: 'wrong' });
    expect(enterPasscode(refused, '2580').request).toEqual({ type: 'set', passcode: null, current: '2580' });
  });

  it('asks for four digits when the length of the passcode is not known', () => {
    expect(stepLength(startLockFlow('remove', 0))).toBe(4);
  });
});

describe('a request that fails', () => {
  it('is not blamed on the passcode when the backend could not be reached', () => {
    const { flow } = enterPasscode(startLockFlow('remove', 4), '2580');
    expect(refuseLockFlow(flow, 'other').error).toBe('failed');
  });

  it('cannot be a wrong current passcode when there was none', () => {
    const { flow } = enterAll(startLockFlow('set', 0), ['2580', '2580']);
    expect(refuseLockFlow(flow, 'invalid')).toMatchObject({ step: 'new', next: '', error: 'failed' });
  });
});

describe('a wait after too many wrong passcodes', () => {
  it('asks for the current passcode again when the check was not made, with nothing said against it', () => {
    const { flow } = enterPasscode(startLockFlow('change', 4), '2580');
    expect(verifiedLockFlow(flow, 'throttled')).toMatchObject({ step: 'current', current: '', error: null });
  });

  it('starts a change over when the new passcode was not taken, and forgets every digit', () => {
    const { flow } = enterAll(startLockFlow('change', 4), ['2580', '1357', '1357']);
    expect(refuseLockFlow(flow, 'throttled')).toMatchObject({ step: 'current', current: '', next: '', error: null });
  });

  it('asks again to turn the lock off', () => {
    const { flow } = enterPasscode(startLockFlow('remove', 6), '123456');
    const refused = refuseLockFlow(flow, 'throttled');
    expect(refused).toMatchObject({ step: 'current', current: '', error: null });
    expect(stepLength(refused)).toBe(6);
  });

  it('lets go of what was said before it once it is over', () => {
    const { flow } = enterAll(startLockFlow('change', 4), ['0000'], 'wrong');
    expect(flow.error).toBe('wrong');
    expect(afterWait(flow)).toMatchObject({ step: 'current', error: null });
    const clean = startLockFlow('change', 4);
    expect(afterWait(clean)).toBe(clean);
  });
});
