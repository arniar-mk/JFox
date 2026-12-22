// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The app lock (spec M8 R19-R23): the passcode, wrong-passcode throttling and the locked
// state. The rules are those of the UI's createLockMock and the Api contract:
//
//   - a passcode is 4 to 8 digits; a set passcode locks the app at start;
//   - after 5 wrong passcodes in a row nothing is checked for 30 s, then 60 s, 5 min and
//     15 min after each further wrong one; a right one resets the count; the wait is in
//     jfox.sqlite, so it survives a restart;
//   - `app-lock` is emitted on lock, unlock, passcode change and when a wait starts;
//   - the computer and every paired phone are locked and unlocked for themselves: a phone
//     that unlocks in one room leaves the computer locked in the other. The passcode and
//     the count of wrong ones are one for all.
//
// The passcode is stored as `scrypt$32768$8$1$<salt>$<key>` (base64url, 16-byte salt,
// 32-byte key). scrypt runs asynchronously on libuv's thread pool: the main process also
// serves media and must not block on it. Node's default maxmem (32 MiB) refuses N=32768
// with r=8, hence 64 MiB.
//
// This module does not import 'electron'.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Store } from './store.js';
import type { AppLockStatus } from './types.js';

export const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024, keyLength: 32, saltLength: 16 });
export const FREE_TRIES = 5;
export const WAITS_MS = Object.freeze([30_000, 60_000, 5 * 60_000, 15 * 60_000]);

/** How long nothing is checked after `failures` wrong passcodes in a row, ms. */
export function waitAfter(failures: number): number {
  if (failures < FREE_TRIES) return 0;
  return WAITS_MS[Math.min(failures - FREE_TRIES, WAITS_MS.length - 1)] ?? 0;
}

const derive = (passcode: string, salt: Buffer, N: number, r: number, p: number) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(passcode, salt, SCRYPT.keyLength, { N, r, p, maxmem: SCRYPT.maxmem }, (error, key) => (error ? reject(error) : resolve(key))),
  );

/** A new stored form of a passcode. */
export async function hashPasscode(passcode: string): Promise<string> {
  const salt = randomBytes(SCRYPT.saltLength);
  const key = await derive(passcode, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

/** Whether `passcode` is the one `stored` was made from. A malformed stored form matches nothing. */
export async function verifyPasscode(passcode: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  if (expected.length !== SCRYPT.keyLength) return false;
  const actual = await derive(passcode, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return timingSafeEqual(actual, expected);
}

export class LockError extends Error {
  constructor(
    readonly code: 'invalid' | 'throttled',
    readonly retryAfterMs = 0,
  ) {
    super(code);
    this.name = 'LockError';
  }
}

export const VALID_PASSCODE = /^\d{4,8}$/;

export class LockStore {
  /** In memory: a set passcode locks the app at every start. */
  private lockedNow: boolean;
  /** The phones unlocked since the start; every other one is locked while a passcode is set. */
  private readonly unlocked = new Set<string>();
  /** Checks run one at a time, so that a count of wrong passcodes is never lost. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly changed: () => void,
  ) {
    this.lockedNow = this.row().hash !== null;
  }

  private row(): { hash: string | null; length: number; failures: number; waitUntil: number } {
    const row = this.store.get('SELECT passcode_hash, length, failures, wait_until FROM app_lock WHERE id = 1');
    return {
      hash: typeof row?.passcode_hash === 'string' ? row.passcode_hash : null,
      length: Number(row?.length ?? 0),
      failures: Number(row?.failures ?? 0),
      waitUntil: Number(row?.wait_until ?? 0),
    };
  }

  private waitLeft(): number {
    return Math.max(0, this.row().waitUntil - this.now());
  }

  /** J4 asks this on every request. `device`: a phone's id, or null for the computer. */
  locked(device: string | null = null): boolean {
    return (device === null ? this.lockedNow : !this.unlocked.has(device)) && this.row().hash !== null;
  }

  status(device: string | null = null): AppLockStatus {
    const row = this.row();
    const enabled = row.hash !== null;
    return { enabled, locked: this.locked(device), length: enabled ? row.length : 0, biometrics: false, retryAfterMs: enabled ? this.waitLeft() : 0 };
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Checks a passcode against the one in force and counts the result. */
  private async check(passcode: string): Promise<boolean> {
    const row = this.row();
    const right = row.hash !== null && (await verifyPasscode(passcode, row.hash));
    if (right) {
      this.store.run('UPDATE app_lock SET failures = 0, wait_until = 0 WHERE id = 1');
      return true;
    }
    const failures = row.failures + 1;
    const wait = waitAfter(failures);
    this.store.run('UPDATE app_lock SET failures = ?, wait_until = ? WHERE id = 1', failures, wait > 0 ? this.now() + wait : row.waitUntil);
    if (this.waitLeft() > 0) this.changed();
    return false;
  }

  private throttled(): LockError {
    return new LockError('throttled', this.waitLeft());
  }

  /** R20. */
  verify(passcode: string): Promise<boolean> {
    return this.serial(async () => {
      if (this.waitLeft() > 0) throw this.throttled();
      return this.check(passcode);
    });
  }

  /** R21. `passcode` null removes it. */
  setPasscode(passcode: string | null, current: string | undefined): Promise<AppLockStatus> {
    return this.serial(async () => {
      if (this.row().hash !== null) {
        if (this.waitLeft() > 0) throw this.throttled();
        if (!(await this.check(current ?? ''))) throw new LockError('invalid');
      }
      if (passcode !== null && !VALID_PASSCODE.test(passcode)) throw new LockError('invalid');
      const hash = passcode === null ? null : await hashPasscode(passcode);
      this.store.run('UPDATE app_lock SET passcode_hash = ?, length = ?, failures = 0, wait_until = 0 WHERE id = 1', hash, passcode?.length ?? 0);
      this.lockedNow = false;
      // Phones have to know the new passcode.
      this.unlocked.clear();
      this.changed();
      return this.status();
    });
  }

  /** R22: resolves either way; nothing is checked during a wait. */
  unlock(passcode: string, device: string | null = null): Promise<AppLockStatus> {
    return this.serial(async () => {
      if (this.row().hash === null || this.waitLeft() > 0 || !(await this.check(passcode))) return this.status(device);
      if (device === null) this.lockedNow = false;
      else this.unlocked.add(device);
      this.changed();
      return this.status(device);
    });
  }

  /** R23. */
  lock(device: string | null = null): AppLockStatus {
    if (this.row().hash === null) return this.status(device);
    if (device === null) this.lockedNow = true;
    else this.unlocked.delete(device);
    this.changed();
    return this.status(device);
  }
}
