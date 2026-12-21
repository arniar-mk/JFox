// Compiles the consumer fixture: JFox code can import the vendored packages by name, and
// code that tries to send input to a page, or to run a page script other than the
// read-only probes, does not type-check. Needs `pnpm build:backend`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

test('the consumer fixture type-checks (package links, P1, P5, P7, no input surface on a page, no page script but the read-only probes)', () => {
  const project = fileURLToPath(new URL('./fixtures/consumer/tsconfig.json', import.meta.url));
  const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', project, '--pretty', 'false'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
