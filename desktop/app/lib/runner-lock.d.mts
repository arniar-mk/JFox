// Types of runner-lock.mjs (plain JavaScript shared with scripts/runner-lock.mjs).

export declare const RUNNER_LOCK_VERSION: 1;
export declare const RUNNER_CLOSURE_ROOTS: readonly string[];

export interface RunnerLock {
  version: 1;
  algorithm: 'sha256';
  count: number;
  bytes: number;
  /** Path relative to the backend root (forward slashes) -> SHA-256 in hex. */
  files: Record<string, string>;
}

export interface RunnerLockVerdict {
  ok: boolean;
  checked: number;
  modified: string[];
  missing: string[];
  unexpected: string[];
}

export declare function runnerClosureFiles(backendRoot: string): string[];
export declare function computeRunnerLock(backendRoot: string): RunnerLock;
/** Throws an Error with code RUNNER_LOCK_MISSING or RUNNER_LOCK_INVALID. */
export declare function readRunnerLock(lockPath: string): RunnerLock;
export declare function verifyRunnerLock(backendRoot: string, lock: RunnerLock): RunnerLockVerdict;
