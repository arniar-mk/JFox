#!/usr/bin/env node
// Static check of the probe's own source against the project's hard rules. It fails when code
// appears that could send input to a page, put script or style into a page, attach a protocol
// client, hide automation signals, change a request, or load an address the owner did not enter.
//
// The forbidden names are assembled from pieces so that this file does not contain them either.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const j = (...parts) => parts.join('');

const everywhere = [
  ['synthetic input', j('send', 'Input', 'Event')],
  ['synthetic input', j('Input.', 'dispatch')],
  ['synthetic input', j('insert', 'Text')],
  ['automation signal', j('Automation', 'Controlled')],
  ['automation signal', j('navigator', '.web', 'driver')],
  ['automation signal', j('disable-blink', '-features')],
  ['automation signal', j('enable', 'Blink', 'Features')],
  ['upstream auto-click', j('click', 'Challenge', 'Checkbox')],
  ['automation library', j('play', 'wright')],
  ['automation library', j('puppet', 'eer')],
  ['automation library', j('sele', 'nium')],
];
const inShippedCode = [
  ['script in a page', j('execute', 'JavaScript')],
  ['style in a page', j('insert', 'CSS')],
  ['protocol client', j('.debug', 'ger')],
  ['request-changing hook', j('onBefore', 'Request')],
  ['request-changing hook', j('onBefore', 'SendHeaders')],
  ['request-changing hook', j('onHeaders', 'Received')],
  ['request-changing hook', j('protocol', '.handle')],
  ['request-changing hook', j('protocol', '.intercept')],
  ['session-wide preload', j('register', 'PreloadScript')],
  ['session-wide preload', j('set', 'Preloads')],
];

function files(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('._') || entry.name === 'node_modules' || entry.name === '.DS_Store') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...files(full));
    else if (/\.(?:c?js|mjs|html|css|json)$/.test(entry.name)) found.push(full);
  }
  return found;
}

const problems = [];
function scan(file, list) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    for (const [kind, token] of list) {
      if (line.includes(token)) problems.push(`${path.relative(root, file)}:${index + 1}  ${kind}: ${token}`);
    }
  });
}
function count(file, pattern) {
  return (fs.readFileSync(path.join(root, file), 'utf8').match(pattern) ?? []).length;
}
function expect(condition, message) {
  if (!condition) problems.push(message);
}

const shipped = [...files(path.join(root, 'src')), path.join(root, 'scripts', 'start.mjs')];
const tests = files(path.join(root, 'test'));
for (const file of shipped) scan(file, [...everywhere, ...inShippedCode]);
for (const file of tests) scan(file, everywhere);

// Exactly one preload exists, and it belongs to the probe's own toolbar page.
expect(count('src/app.js', /\bpreload\s*:/g) === 1, 'src/app.js: expected exactly one "preload:" (the toolbar view)');
expect(/const siteView = new WebContentsView\(\{\s*webPreferences: \{\s*partition: SITE_PARTITION,\s*sandbox: true,\s*contextIsolation: true,\s*nodeIntegration: false,\s*\},\s*\}\);/.test(fs.readFileSync(path.join(root, 'src/app.js'), 'utf8')), 'src/app.js: the site view must be created with exactly: partition, sandbox, contextIsolation, nodeIntegration');
// The site view is loaded from two places only: the address the owner entered, and the blank page.
expect(count('src/app.js', /\.loadURL\(/g) === 2, 'src/app.js: expected exactly two loadURL calls');
expect(count('src/app.js', /site\.loadURL\(address\.url\)/g) === 1, 'src/app.js: the owner\'s address load is missing or changed');
expect(count('src/app.js', /site\.loadURL\('about:blank'\)/g) === 1, 'src/app.js: the blank-page load is missing or changed');
expect(count('src/app.js', /\.loadFile\(/g) === 1, 'src/app.js: expected exactly one loadFile call (the toolbar page)');
// Input events are listened to, never held back: the only preventDefault is the toolbar page's
// own navigation lock.
expect(count('src/app.js', /preventDefault/g) === 1, 'src/app.js: expected exactly one preventDefault (the toolbar page never navigates)');
expect(count('src/app.js', /ui\.on\('will-navigate', \(event\) => event\.preventDefault\(\)\)/g) === 1, 'src/app.js: the one preventDefault must be the toolbar page\'s navigation lock');
// The partition must stay in memory.
expect(!/persist:/.test(fs.readFileSync(path.join(root, 'src/app.js'), 'utf8').replace(/\/\/.*$/gm, '')), 'src/app.js: a persistent partition is not allowed');
// The harness may run script in our own toolbar page only, through its one helper.
expect(count('test/e2e/main.js', new RegExp(j('execute', 'JavaScript'), 'g')) === 1, 'test/e2e/main.js: script may run only through the inUi helper (toolbar page)');
expect(count('test/e2e/main.js', new RegExp(`ui\\.${j('execute', 'JavaScript')}\\(expression\\)`, 'g')) === 1, 'test/e2e/main.js: the inUi helper must target the toolbar page');

if (problems.length) {
  console.error('rule check: FAIL');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`rule check: PASS (${shipped.length} shipped files, ${tests.length} test files)`);
