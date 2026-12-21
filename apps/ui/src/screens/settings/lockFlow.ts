/*
 * The steps of setting, changing and turning off the app lock, as a pure
 * state machine. The passcode itself belongs to the backend (`Api`): the
 * digits are held here only between the first key and the last request.
 *
 *   set      new → repeat → set
 *   change   current → verify → new → repeat → set
 *   remove   current → set (null)
 *
 * A change checks the current passcode (`Api.verifyAppLock`) as soon as it is
 * in, so a wrong one is said at once rather than after two more entries.
 *
 * Wrong passcodes are throttled by the backend: after too many, it checks
 * nothing for a while (`throttled`). The flow then asks for the same entry
 * again, and the wait itself is what the dialog shows (lockWait.ts).
 */

export type LockFlowKind = 'set' | 'change' | 'remove';
export type LockFlowStep = 'current' | 'new' | 'repeat';
/** `mismatch`: the two entries differ. `wrong`: the current passcode was refused. `failed`: the request did not go through. */
export type LockFlowError = 'mismatch' | 'wrong' | 'failed';

/** Passcode lengths offered for a new passcode. The `Api` takes 4 to 8 digits. */
export const PASSCODE_LENGTHS = [4, 6] as const;
export type PasscodeLength = (typeof PASSCODE_LENGTHS)[number];

export interface LockFlow {
  readonly kind: LockFlowKind;
  readonly step: LockFlowStep;
  /** Digits of the passcode in force (`AppLockStatus.length`); 0 when none is set. */
  readonly currentLength: number;
  /** Digits of the passcode being chosen. */
  readonly newLength: PasscodeLength;
  readonly current: string;
  readonly next: string;
  readonly error: LockFlowError | null;
}

/**
 * What to ask the backend. `verify`: `Api.verifyAppLock(passcode)`, then
 * `verifiedLockFlow`. `set`: `Api.setAppLock(passcode, current)`, then done,
 * or `refuseLockFlow`.
 */
export type LockRequest =
  | { readonly type: 'verify'; readonly passcode: string }
  | { readonly type: 'set'; readonly passcode: string | null; readonly current?: string };

const firstStep = (kind: LockFlowKind): LockFlowStep => (kind === 'set' ? 'new' : 'current');

export function startLockFlow(kind: LockFlowKind, currentLength: number): LockFlow {
  return { kind, step: firstStep(kind), currentLength, newLength: 4, current: '', next: '', error: null };
}

/** How many digits the step in view asks for. */
export function stepLength(flow: LockFlow): number {
  // A passcode set elsewhere may have any length from 4 to 8; without a known one, ask for 4.
  return flow.step === 'current' ? flow.currentLength || 4 : flow.newLength;
}

/** Picks 4 or 6 digits for the new passcode. Only while it is being chosen. */
export function chooseLength(flow: LockFlow, length: PasscodeLength): LockFlow {
  if (flow.step !== 'new' || flow.newLength === length) return flow;
  return { ...flow, newLength: length, error: null };
}

/**
 * A complete entry in the step in view. Returns the flow to show next and
 * the request to send, if this entry calls for one.
 */
export function enterPasscode(flow: LockFlow, digits: string): { flow: LockFlow; request: LockRequest | null } {
  if (digits.length !== stepLength(flow) || /\D/.test(digits)) return { flow, request: null };

  if (flow.step === 'current') {
    const held = { ...flow, current: digits, error: null };
    return flow.kind === 'remove'
      ? { flow: held, request: { type: 'set', passcode: null, current: digits } }
      : { flow: held, request: { type: 'verify', passcode: digits } };
  }

  if (flow.step === 'new') {
    return { flow: { ...flow, step: 'repeat', next: digits, error: null }, request: null };
  }

  if (digits !== flow.next) {
    return { flow: { ...flow, step: 'new', next: '', error: 'mismatch' }, request: null };
  }
  const request: LockRequest =
    flow.kind === 'change'
      ? { type: 'set', passcode: digits, current: flow.current }
      : { type: 'set', passcode: digits };
  return { flow: { ...flow, error: null }, request };
}

/**
 * The answer to a `verify` request: `ok` goes on to the new passcode; a
 * wrong passcode, or a check that did not go through, asks for it again.
 * `throttled`: nothing was checked (a wait is in force); it asks again with
 * nothing said against the passcode.
 */
export function verifiedLockFlow(flow: LockFlow, outcome: 'ok' | 'wrong' | 'failed' | 'throttled'): LockFlow {
  if (flow.step !== 'current') return flow;
  if (outcome === 'ok') return { ...flow, step: 'new', error: null };
  return { ...flow, current: '', error: outcome === 'throttled' ? null : outcome };
}

/**
 * A `set` request was refused. `invalid` from the backend means the current
 * passcode was wrong (the new one is always 4 or 6 digits, which it accepts);
 * `throttled`, that nothing was checked because a wait is in force; anything
 * else is a failure to reach it. Every time the flow starts over.
 */
export function refuseLockFlow(flow: LockFlow, reason: 'invalid' | 'throttled' | 'other'): LockFlow {
  const error: LockFlowError | null =
    reason === 'throttled' ? null : reason === 'invalid' && flow.kind !== 'set' ? 'wrong' : 'failed';
  return { ...flow, step: firstStep(flow.kind), current: '', next: '', error };
}

/**
 * A wait is over. What was said before it (当前密码不对) is about an entry
 * from before the wait: the step in view is asked for afresh.
 */
export function afterWait(flow: LockFlow): LockFlow {
  return flow.error === null ? flow : { ...flow, error: null };
}
