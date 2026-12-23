// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The UI's conformance suite (apps/ui/src/data/conformance/suite.ts) in the `http` world:
// HttpApi against the backend with the mock source. Run by run.mjs, which bundles the suite
// into .tmp/conformance/node.mjs first. The cases run in order on one backend and share
// its state; assertions are node:assert/strict's.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { desktopRoot, startTestBackend } from '../jfox/harness.mjs';
import { httpWorld } from './world.mjs';

const bundle = join(desktopRoot, '.tmp', 'conformance', 'node.mjs');
if (!existsSync(bundle)) throw new Error('the suite is not bundled: run app/test/conformance/run.mjs (pnpm test:conformance)');
const { HttpApi, conformanceCases } = await import(pathToFileURL(bundle).href);

const check = {
  ok: (value, message) => assert.ok(value, message),
  equal: (actual, expected, message) => assert.deepStrictEqual(actual, expected, message),
};

let backend;
let world;

before(async () => {
  backend = await startTestBackend();
  // Sources tell that two names are one person's by the page they have for both. The mock site
  // has no such pages, so the backend is told of one here, and the suite that it was (`names`).
  backend.backend.jfox.entities.recordTaxonomyBatch(
    ['試験 花子', 'Hanako Shiken'].map((label) => ({ kind: 'person', label, source: 'jfoxmock', category: '/actresses/hanako' })),
  );
  world = { ...httpWorld(backend, HttpApi), names: true };
});

after(async () => {
  world?.close();
  await backend?.stop();
});

for (const conformanceCase of conformanceCases()) {
  test(`${conformanceCase.id} ${conformanceCase.name}`, () => conformanceCase.run(world, check));
}
