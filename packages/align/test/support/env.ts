/*
 * The few things the tests need from the platform. The package compiles
 * without DOM or Node types, so they are read off `globalThis` here.
 */

interface Platform {
  readonly performance?: { now(): number };
  readonly console?: { log(...values: unknown[]): void };
  readonly process?: { readonly env?: Readonly<Record<string, string | undefined>> };
}

const platform = globalThis as Platform;

/** Milliseconds from a monotonic clock. */
export function now(): number {
  return platform.performance ? platform.performance.now() : Date.now();
}

const requested = platform.process?.env?.ALIGN_REPORT;
/** `ALIGN_REPORT=1 pnpm exec vitest run packages/align/test/report.test.ts --disableConsoleIntercept` runs the long trials and prints the README tables. */
export const REPORT = requested === '1' || requested === 'speed';
/** `ALIGN_REPORT=speed` prints the timings only. */
export const REPORT_SPEED_ONLY = requested === 'speed';

export function print(...values: unknown[]): void {
  platform.console?.log(...values);
}

/** FNV-1a over bytes, as eight hex digits: a fingerprint for golden tests. */
export function fingerprint(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Whether two arrays hold the same numbers. `toEqual` on a typed array of a million entries takes seconds. */
export function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
