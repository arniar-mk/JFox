#!/usr/bin/env node
// Vendoring pipeline for the upstream Web backend.
//
//   node scripts/vendor-upstream.mjs [--source <clone>]   write backend/ and UPSTREAM.lock.json
//   node scripts/vendor-upstream.mjs --verify             recompute every hash, change nothing
//   node scripts/vendor-upstream.mjs --diff [P5]          print the patches as unified diffs
//
// Upstream is read only through `git show <commit>:<path>` against the bare copy in
// desktop/.upstream (created on first run from --source or JFOX_UPSTREAM_SOURCE).
// Inputs: scripts/upstream/manifest.mjs (file list) and scripts/upstream/patches.mjs (P1-P10).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countLines, desktopRoot, formatNumber, rel, sha256, walk, writeIfChanged } from './lib/fsx.mjs';
import { commitInfo, ensureBareCopy, showBlob } from './lib/upstream-git.mjs';
import { FILES, JFOX_FILES, NOT_CARRIED_OVER, UPSTREAM, localPath } from './upstream/manifest.mjs';
import { PATCHES, patchById, patchFile } from './upstream/patches.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};
const quiet = flag('--quiet');
const log = (...values) => {
  if (!quiet) console.log(...values);
};

const LOCK_PATH = join(desktopRoot, 'UPSTREAM.lock.json');
const STATUS_LEGEND = {
  unmodified: 'byte-identical to upstream at the pinned commit (sha256 equals upstreamSha256)',
  patched: 'upstream plus the named patch from scripts/upstream/patches.mjs',
  stub: 'written by JFox under upstream\'s path and export names; the upstream file is not carried over (upstreamSha256 is recorded so a pin bump shows when the replaced file changed)',
};

// ---------------------------------------------------------------- line diff

/** Lines with their terminators, so byte counts add up exactly. */
const splitLines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * Line diff of two texts: common prefix and suffix are trimmed, the middle is solved
 * with a plain LCS table. Patches are local, so the middle stays small.
 */
function lineDiff(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const width = y.length + 1;
  const table = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  /** @type {Array<{type:' '|'-'|'+', line:string, a:number, b:number}>} */
  const operations = [];
  for (let k = 0; k < head; k++) operations.push({ type: ' ', line: a[k], a: k + 1, b: k + 1 });
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      operations.push({ type: ' ', line: x[i], a: head + i + 1, b: head + j + 1 });
      i++;
      j++;
    } else if (i < x.length && (j === y.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      operations.push({ type: '-', line: x[i], a: head + i + 1, b: head + j + 1 });
      i++;
    } else {
      operations.push({ type: '+', line: y[j], a: head + i + 1, b: head + j + 1 });
      j++;
    }
  }
  for (let k = 0; k < tail; k++) {
    operations.push({ type: ' ', line: a[a.length - tail + k], a: a.length - tail + k + 1, b: b.length - tail + k + 1 });
  }
  return operations;
}

function diffStats(operations) {
  const stats = { linesRemoved: 0, linesAdded: 0, bytesRemoved: 0, bytesAdded: 0 };
  for (const operation of operations) {
    if (operation.type === '-') {
      stats.linesRemoved++;
      stats.bytesRemoved += Buffer.byteLength(operation.line);
    } else if (operation.type === '+') {
      stats.linesAdded++;
      stats.bytesAdded += Buffer.byteLength(operation.line);
    }
  }
  return stats;
}

function printUnifiedDiff(patch, operations, context = 2, maxWidth = 220) {
  const clip = (line) => {
    const text = line.replace(/\n$/, '');
    return text.length > maxWidth ? text.slice(0, maxWidth) + ' ... [' + formatNumber(text.length) + ' chars]' : text;
  };
  console.log('--- a/' + patch.file);
  console.log('+++ b/' + localPath({ upstream: patch.file }));
  const changed = operations.map((operation, index) => (operation.type === ' ' ? -1 : index)).filter((index) => index >= 0);
  let cursor = 0;
  while (cursor < changed.length) {
    let last = cursor;
    while (last + 1 < changed.length && changed[last + 1] - changed[last] <= context * 2 + 1) last++;
    const from = Math.max(0, changed[cursor] - context);
    const to = Math.min(operations.length - 1, changed[last] + context);
    const slice = operations.slice(from, to + 1);
    const removed = slice.filter((operation) => operation.type !== '+').length;
    const added = slice.filter((operation) => operation.type !== '-').length;
    console.log('@@ -' + slice[0].a + ',' + removed + ' +' + slice[0].b + ',' + added + ' @@');
    for (const operation of slice) console.log(operation.type + clip(operation.line));
    cursor = last + 1;
  }
}

// ---------------------------------------------------------------- compute

function pluginCompatibility() {
  const pubspec = showBlob(UPSTREAM.commit, UPSTREAM.pluginCompatSource).toString('utf8');
  // Same expression as upstream's clients/web/scripts/shared-assets.mjs pluginAppVersion().
  const match = /^version:\s*(\d+\.\d+\.\d+)(?:[-+][0-9A-Za-z.-]+)?\s*$/m.exec(pubspec);
  if (!match) throw new Error(UPSTREAM.pluginCompatSource + ' at the pinned commit declares no three-part version');
  if (match[1] !== UPSTREAM.pluginCompatVersion) {
    throw new Error(
      'Plugin compatibility version mismatch: manifest.mjs pins ' + UPSTREAM.pluginCompatVersion + ' but ' + UPSTREAM.pluginCompatSource + ' at ' + UPSTREAM.commit.slice(0, 7) + ' says ' + match[1],
    );
  }
  const runtime = showBlob(UPSTREAM.commit, 'assets/runtime/park_runtime.js').toString('utf8');
  const api = /const API_VERSION = (\d+);/.exec(runtime);
  if (!api || Number(api[1]) !== UPSTREAM.pluginApiVersion) {
    throw new Error('Plugin API version mismatch: manifest.mjs pins ' + UPSTREAM.pluginApiVersion + ', park_runtime.js says ' + (api?.[1] ?? 'nothing'));
  }
  return {
    appVersion: match[1],
    apiVersion: Number(api[1]),
    source: UPSTREAM.pluginCompatSource + ' ("' + match[0].trim() + '") and assets/runtime/park_runtime.js (API_VERSION)',
    note: 'Pass appVersion explicitly as the second argument of new SourceHost(...); its built-in default is older.',
  };
}

/** Everything the lock records, derived from the bare copy, the manifest, the patches and the JFox-written files. */
function compute() {
  const seen = new Set();
  const problems = [];
  const entries = FILES.map((file) => {
    const path = localPath(file);
    if (seen.has(path)) throw new Error('listed twice in manifest.mjs: ' + path);
    seen.add(path);
    const upstream = showBlob(UPSTREAM.commit, file.upstream);
    const entry = { path, upstream: file.upstream, status: file.status, upstreamBytes: upstream, upstreamSha256: sha256(upstream) };
    if (file.status === 'unmodified') {
      entry.expected = upstream;
    } else if (file.status === 'patched') {
      const patch = patchById(file.patch);
      if (patch.file !== file.upstream) throw new Error(file.patch + ' targets ' + patch.file + ', manifest lists it for ' + file.upstream);
      entry.patch = patch.id;
      entry.expected = Buffer.from(patchFile(patch, upstream.toString('utf8'), sha256), 'utf8');
      if (entry.expected.equals(upstream)) throw new Error(patch.id + ' changes nothing in ' + file.upstream);
      entry.operations = lineDiff(upstream.toString('utf8'), entry.expected.toString('utf8'));
    } else if (file.status === 'stub') {
      entry.note = file.note;
      const absolute = join(desktopRoot, path);
      if (!existsSync(absolute)) {
        problems.push('missing JFox-written file: ' + path);
      } else {
        entry.local = readFileSync(absolute);
        if (entry.local.equals(upstream)) problems.push('stub is byte-identical to the upstream file it must replace: ' + path);
      }
    } else {
      throw new Error('unknown status "' + file.status + '" for ' + file.upstream);
    }
    return entry;
  });
  for (const patch of PATCHES) {
    if (!entries.some((entry) => entry.patch === patch.id)) throw new Error(patch.id + ' is not referenced by manifest.mjs');
  }
  const jfoxFiles = JFOX_FILES.map((file) => {
    if (seen.has(file.local)) throw new Error('listed twice in manifest.mjs: ' + file.local);
    seen.add(file.local);
    const absolute = join(desktopRoot, file.local);
    if (!existsSync(absolute)) {
      problems.push('missing JFox-written file: ' + file.local);
      return { path: file.local, note: file.note };
    }
    return { path: file.local, note: file.note, local: readFileSync(absolute) };
  });
  return { entries, jfoxFiles, problems };
}

function buildLock({ entries, jfoxFiles }) {
  const info = commitInfo(UPSTREAM.commit);
  const totals = {};
  for (const status of Object.keys(STATUS_LEGEND)) totals[status] = { files: 0, upstreamLines: 0, upstreamBytes: 0 };
  for (const entry of entries) {
    totals[entry.status].files++;
    totals[entry.status].upstreamLines += countLines(entry.upstreamBytes);
    totals[entry.status].upstreamBytes += entry.upstreamBytes.length;
  }
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return {
    schema: 1,
    generatedBy: 'scripts/vendor-upstream.mjs (do not edit by hand; run `pnpm vendor`)',
    upstream: { name: UPSTREAM.name, repository: UPSTREAM.repository, commit: info.hash, commitDate: info.date, license: UPSTREAM.license },
    pluginCompatibility: pluginCompatibility(),
    statuses: STATUS_LEGEND,
    totals,
    patches: PATCHES.map((patch) => {
      const entry = entries.find((item) => item.patch === patch.id);
      return { id: patch.id, title: patch.title, path: entry.path, upstream: patch.file, ...diffStats(entry.operations) };
    }),
    files: entries
      .map((entry) => ({
        path: entry.path,
        upstream: entry.upstream,
        status: entry.status,
        ...(entry.patch ? { patch: entry.patch } : {}),
        upstreamSha256: entry.upstreamSha256,
        sha256: entry.status === 'stub' ? (entry.local ? sha256(entry.local) : null) : sha256(entry.expected),
      }))
      .sort(byPath),
    jfoxFiles: jfoxFiles.map((file) => ({ path: file.path, sha256: file.local ? sha256(file.local) : null })).sort(byPath),
    notCarriedOver: NOT_CARRIED_OVER.map((item) => ({ upstream: item.upstream, reason: item.reason })),
  };
}

const serialize = (lock) => JSON.stringify(lock, null, 2) + '\n';

// ---------------------------------------------------------------- NOTICE

const NOTICE_PATH = join(desktopRoot, 'NOTICE');

/** NOTICE is generated from the same data as the lock, so the two cannot disagree. */
function renderNotice(lock, state) {
  const notes = new Map(state.entries.filter((entry) => entry.note).map((entry) => [entry.path, entry.note]));
  const lines = [];
  const add = (...text) => lines.push(...text);
  add(
    'JFox desktop',
    'Copyright (C) 2026 the JFox contributors',
    '',
    'This program is free software: you can redistribute it and/or modify it under the',
    'terms of the GNU Affero General Public License, version 3 only, as published by the',
    'Free Software Foundation (SPDX: AGPL-3.0-only). It is distributed WITHOUT ANY WARRANTY.',
    'The licence text is in the file LICENSE.',
    '',
    '================================================================================',
    'Source code taken from another project',
    '================================================================================',
    '',
    lock.upstream.name,
    '  Repository  ' + lock.upstream.repository,
    '  Commit      ' + lock.upstream.commit + ' (' + lock.upstream.commitDate + ')',
    '  Licence     ' + lock.upstream.license + ' (its LICENSE file is reproduced unchanged as ./LICENSE)',
    '  Copyright   the ' + lock.upstream.name + ' contributors',
    '',
    'JFox hosts that project\'s Web backend. Its files live under backend/, in the layout of',
    'the upstream directory clients/web. Three kinds of file are listed below:',
    '',
    '  unmodified  ' + lock.totals.unmodified.files + ' files, byte-identical to the upstream commit above.',
    '  patched     ' + lock.totals.patched.files + ' files, modified by the JFox project in December 2026. Each of them',
    '              ends with a comment that says so and names the patch; the patches are',
    '              defined in scripts/upstream/patches.mjs.',
    '  stub        ' + lock.totals.stub.files + ' files written by the JFox project that take the place of an upstream',
    '              file of the same path. They keep that file\'s export names so that the',
    '              unmodified files can import them. Where a stub repeats upstream type',
    '              declarations, or (challenge.ts, confirmation.ts) one small error-mapping',
    '              function, that text is upstream\'s and is used under the same licence.',
    '',
    'The modifications (patches)',
    '',
  );
  for (const patch of lock.patches) {
    add('  ' + patch.id + '  ' + patch.path, '      ' + patch.title + ' (' + patch.linesRemoved + ' lines removed, ' + patch.linesAdded + ' added)');
  }
  add(
    '',
    'What was removed on purpose: upstream code that automated human verification or hid',
    'the browser (synthetic clicks and typing, waiting out challenge pages, age-gate filling,',
    'the screenshot-and-input relay, the stealth script and launch arguments, client-hint',
    'rewriting) is not part of JFox. scripts/lint-policy.mjs keeps it out.',
    '',
    'Files (path here  <-  path in the upstream repository)',
    '',
  );
  for (const status of ['unmodified', 'patched', 'stub']) {
    add('  ' + status);
    for (const file of lock.files.filter((item) => item.status === status)) {
      add('    ' + file.path + '  <-  ' + file.upstream + (file.patch ? '  [' + file.patch + ']' : ''));
      if (status === 'stub' && notes.get(file.path)) add('        ' + notes.get(file.path));
    }
    add('');
  }
  add('  written by JFox, no upstream counterpart');
  for (const file of lock.jfoxFiles) {
    add('    ' + file.path);
    const note = JFOX_FILES.find((item) => item.local === file.path)?.note;
    if (note) add('        ' + note);
  }
  add(
    '',
    'Upstream files that are deliberately not included',
    '',
  );
  for (const item of lock.notCarriedOver) add('  ' + item.upstream, '      ' + item.reason);
  add(
    '',
    'The complete record, with a SHA-256 for every file, is UPSTREAM.lock.json.',
    '`pnpm vendor:verify` recomputes it against the upstream commit.',
    '',
    '================================================================================',
    'Third-party packages',
    '================================================================================',
    '',
    'Installed from the npm registry at the exact versions in package.json and',
    'pnpm-lock.yaml; each package carries its own licence text.',
    '',
    '  Runtime: fastify (MIT), tough-cookie (BSD-3-Clause), quickjs-emscripten with',
    '  quickjs-emscripten-core and the @jitl/quickjs-* packages (MIT), and their dependencies.',
    '  Desktop shell (app/package.json): hls.js 1.7.5 (Apache-2.0); its hls.min.js and',
    '  hls.worker.js are served to the UI\'s player in every build (and to the debug page of',
    '  development builds), and a release build ships the two files with the package\'s',
    '  LICENSE in app.asar at jfox/vendor/hls/.',
    '  The repository\'s own @jfox/codes, @jfox/names and @jfox/subtitle-core (packages/) are',
    '  bundled for the backend into app/shared/ (pnpm build:shared) with desktop\'s esbuild;',
    '  @jfox/names holds character pairs from OpenCC (Apache-2.0) by way of opencc-js (MIT).',
    '  Build and development: electron (MIT), typescript (Apache-2.0), esbuild (MIT),',
    '  core-js-pure (MIT), linkedom (ISC), fast-text-encoding (Apache-2.0), @types/node (MIT).',
    '',
    'backend/assets/runtime/polyfills.js is a build product (not kept in the repository). It',
    'bundles code from core-js-pure, linkedom and linkedom\'s dependencies. A distributed',
    'build must ship the licence texts of every bundled and packaged dependency; collecting',
    'them is part of packaging (milestone M11).',
    '',
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------- tree checks

const GENERATED = new Set(['backend/assets/runtime/polyfills.js']);

/** Files under backend/ that are neither listed nor build output. */
function unknownFiles(known) {
  const backend = join(desktopRoot, 'backend');
  return walk(backend, (name) => name === 'node_modules' || name === 'dist')
    .map(rel)
    .filter((path) => !known.has(path) && !GENERATED.has(path) && !path.endsWith('.tsbuildinfo'));
}

function carriedOverByMistake() {
  return NOT_CARRIED_OVER.map((item) => localPath({ upstream: item.upstream })).filter((path) => existsSync(join(desktopRoot, path)));
}

function printPatchTable(lock) {
  log('');
  log('Patches (lines and bytes, removed / added):');
  let lines = 0;
  let bytes = 0;
  for (const patch of lock.patches) {
    lines += patch.linesRemoved + patch.linesAdded;
    bytes += patch.bytesRemoved + patch.bytesAdded;
    log(
      '  ' + patch.id + '  -' + String(patch.linesRemoved).padStart(3) + ' +' + String(patch.linesAdded).padStart(2) + ' lines   -' +
        formatNumber(patch.bytesRemoved).padStart(6) + ' +' + formatNumber(patch.bytesAdded).padStart(5) + ' bytes   ' + patch.path,
    );
    log('      ' + patch.title);
  }
  log('  total: ' + formatNumber(lines) + ' changed lines, ' + formatNumber(bytes) + ' changed bytes in ' + lock.patches.length + ' patches');
  log('');
  log('Files by status (sizes are those of the upstream files at the pin):');
  for (const [status, total] of Object.entries(lock.totals)) {
    log('  ' + status.padEnd(10) + String(total.files).padStart(3) + ' files  ' + formatNumber(total.upstreamLines).padStart(7) + ' lines  ' + formatNumber(total.upstreamBytes).padStart(9) + ' bytes');
  }
  log('  JFox-only  ' + String(lock.jfoxFiles.length).padStart(3) + ' files');
}

// ---------------------------------------------------------------- commands

function commandDiff() {
  ensureBareCopy(option('--source') ?? process.env.JFOX_UPSTREAM_SOURCE);
  const only = option('--diff');
  for (const patch of PATCHES) {
    if (only && patch.id !== only) continue;
    const upstream = showBlob(UPSTREAM.commit, patch.file).toString('utf8');
    const operations = lineDiff(upstream, patchFile(patch, upstream, sha256));
    console.log('# ' + patch.id + ': ' + patch.title);
    console.log('# ' + patch.why);
    printUnifiedDiff(patch, operations);
    console.log('');
  }
}

function commandWrite() {
  ensureBareCopy(option('--source') ?? process.env.JFOX_UPSTREAM_SOURCE);
  const state = compute();
  let written = 0;
  for (const entry of state.entries) {
    if (entry.status === 'stub') continue;
    if (writeIfChanged(join(desktopRoot, entry.path), entry.expected)) written++;
  }
  if (state.problems.length) {
    // Upstream-derived files are in place; the lock is only written once the JFox-written files exist too.
    for (const problem of state.problems) console.error('ERROR ' + problem);
    console.error(written + ' vendored file(s) written; UPSTREAM.lock.json NOT written');
    process.exit(1);
  }
  const mistakes = carriedOverByMistake();
  const known = new Set([...state.entries.map((entry) => entry.path), ...state.jfoxFiles.map((file) => file.path)]);
  const unknown = unknownFiles(known);
  if (mistakes.length || unknown.length) {
    for (const path of mistakes) console.error('ERROR upstream file that must not be carried over is present: ' + path);
    for (const path of unknown) console.error('ERROR file under backend/ is not listed in scripts/upstream/manifest.mjs: ' + path);
    process.exit(1);
  }
  const lock = buildLock(state);
  const lockChanged = writeIfChanged(LOCK_PATH, serialize(lock));
  writeIfChanged(NOTICE_PATH, renderNotice(lock, state));
  log('Upstream ' + UPSTREAM.name + ' at ' + lock.upstream.commit + ' (' + lock.upstream.commitDate + ')');
  log('Plugin compatibility: app version ' + lock.pluginCompatibility.appVersion + ', plugin API ' + lock.pluginCompatibility.apiVersion);
  log(written + ' vendored file(s) written, ' + (state.entries.filter((entry) => entry.status !== 'stub').length - written) + ' already current; lock ' + (lockChanged ? 'updated' : 'unchanged'));
  printPatchTable(lock);
}

function commandVerify() {
  ensureBareCopy(option('--source') ?? process.env.JFOX_UPSTREAM_SOURCE);
  const errors = [];
  if (!existsSync(LOCK_PATH)) {
    console.error('ERROR UPSTREAM.lock.json is missing; run `pnpm vendor`');
    process.exit(1);
  }
  const recorded = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
  if (recorded.upstream?.commit !== UPSTREAM.commit) errors.push('lock pins ' + recorded.upstream?.commit + ', manifest.mjs pins ' + UPSTREAM.commit);

  const state = compute();
  errors.push(...state.problems);
  const recordedByPath = new Map((recorded.files ?? []).map((file) => [file.path, file]));
  let checked = 0;
  for (const entry of state.entries) {
    const absolute = join(desktopRoot, entry.path);
    const lockEntry = recordedByPath.get(entry.path);
    if (!lockEntry) {
      errors.push('not in the lock: ' + entry.path);
      continue;
    }
    recordedByPath.delete(entry.path);
    // 1. the upstream bytes at the pin still hash to what the lock says
    if (lockEntry.upstreamSha256 !== entry.upstreamSha256) errors.push('upstream hash differs from the lock: ' + entry.upstream);
    if (lockEntry.status !== entry.status) errors.push('status differs from the lock (' + lockEntry.status + ' vs ' + entry.status + '): ' + entry.path);
    if (!existsSync(absolute)) {
      errors.push('missing: ' + entry.path);
      continue;
    }
    // 2. the file on disk hashes to what the lock says
    const actual = sha256(readFileSync(absolute));
    if (actual !== lockEntry.sha256) errors.push('file on disk differs from the lock: ' + entry.path);
    // 3. and to what its status promises
    if (entry.status === 'unmodified' && actual !== entry.upstreamSha256) errors.push('not byte-identical to upstream: ' + entry.path);
    if (entry.status === 'patched' && actual !== sha256(entry.expected)) errors.push('not equal to upstream plus ' + entry.patch + ': ' + entry.path);
    if (entry.status === 'stub' && actual === entry.upstreamSha256) errors.push('stub equals the upstream file it replaces: ' + entry.path);
    checked++;
  }
  for (const path of recordedByPath.keys()) errors.push('in the lock but not in manifest.mjs: ' + path);

  const recordedJfox = new Map((recorded.jfoxFiles ?? []).map((file) => [file.path, file]));
  for (const file of state.jfoxFiles) {
    const lockEntry = recordedJfox.get(file.path);
    recordedJfox.delete(file.path);
    if (!lockEntry) errors.push('not in the lock: ' + file.path);
    else if (file.local && sha256(file.local) !== lockEntry.sha256) errors.push('file on disk differs from the lock: ' + file.path);
    checked++;
  }
  for (const path of recordedJfox.keys()) errors.push('in the lock but not in manifest.mjs: ' + path);

  for (const path of carriedOverByMistake()) errors.push('upstream file that must not be carried over is present: ' + path);
  const known = new Set([...state.entries.map((entry) => entry.path), ...state.jfoxFiles.map((file) => file.path)]);
  for (const path of unknownFiles(known)) errors.push('file under backend/ is not listed in scripts/upstream/manifest.mjs: ' + path);

  // 4. the lock as a whole is exactly what this script would write now
  const fresh = state.problems.length ? undefined : buildLock(state);
  if (fresh && serialize(fresh) !== readFileSync(LOCK_PATH, 'utf8')) {
    errors.push('UPSTREAM.lock.json is stale (a JFox-written file, the manifest or a patch changed); run `pnpm vendor` and review the difference');
  }

  if (fresh && (!existsSync(NOTICE_PATH) || readFileSync(NOTICE_PATH, 'utf8') !== renderNotice(fresh, state))) {
    errors.push('NOTICE is missing or stale; run `pnpm vendor`');
  }

  log('Upstream ' + UPSTREAM.name + ' at ' + UPSTREAM.commit);
  log('Plugin compatibility: app version ' + recorded.pluginCompatibility?.appVersion + ', plugin API ' + recorded.pluginCompatibility?.apiVersion);
  log(checked + ' files hashed against the bare copy and the lock');
  if (fresh) printPatchTable(fresh);
  if (errors.length) {
    console.error('');
    for (const error of [...new Set(errors)]) console.error('FAIL ' + error);
    console.error('vendor:verify FAILED (' + new Set(errors).size + ' problem(s))');
    process.exit(1);
  }
  log('');
  log('vendor:verify PASS');
}

try {
  if (flag('--diff')) commandDiff();
  else if (flag('--verify')) commandVerify();
  else commandWrite();
} catch (error) {
  console.error('ERROR ' + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
