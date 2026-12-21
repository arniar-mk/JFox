// Appended by the in-app harness (app/src/harness.ts) after the last test file. Top-level
// tests of one process run in order, so when this one runs every suite before it is done.
import { test } from 'node:test';

test('in-app harness: every suite has finished', () => {
  globalThis.__jfoxAppHarness.finished();
});
