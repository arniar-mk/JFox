// The mock's pages in a real Chromium: hidden Electron windows load them through the
// router and the test checks what the page scripts did. Nothing is typed or clicked;
// gate pages pass because the mock server is told to clear the visitor.
//
// Needs the Electron binary of the desktop workspace (desktop/node_modules/electron).
// Skipped when it is not installed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultWorkDir, PACKAGE_ROOT } from '../../src/index.mjs';
import { startKit } from '../helpers.mjs';

const electronDir = path.resolve(PACKAGE_ROOT, '..', '..', 'node_modules', 'electron');
const pathFile = path.join(electronDir, 'path.txt');
const binary = fs.existsSync(pathFile) ? path.join(electronDir, 'dist', fs.readFileSync(pathFile, 'utf8').trim()) : null;
const skip = binary && fs.existsSync(binary) ? false : 'the Electron binary of the desktop workspace is not installed';

describe('the mock\'s pages in Chromium (Electron, hidden windows, no input)', { skip }, () => {
  let kit, results, output = '';
  const userData = path.join(defaultWorkDir(), `chromium-${process.pid}`);

  before(async () => {
    kit = await startKit();
    fs.mkdirSync(userData, { recursive: true });
    const config = { proxyUrl: kit.mock.proxyUrl, caCertPath: kit.mock.caCertPath, controlUrl: kit.mock.controlUrl, controlToken: kit.mock.controlToken, userData };
    const env = { ...process.env, MOCK_CHROMIUM_CONFIG: JSON.stringify(config) };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(binary, [fileURLToPath(new URL('./chromium-app.mjs', import.meta.url))], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    await new Promise((resolve) => child.once('exit', resolve));
    clearTimeout(timer);
    const line = output.split('\n').find((text) => text.startsWith('MOCK_CHROMIUM_RESULT '));
    results = line ? JSON.parse(line.slice('MOCK_CHROMIUM_RESULT '.length)) : { error: `no result from Electron:\n${output.slice(-2000)}` };
  });
  after(async () => {
    await kit.mock.close();
    fs.rmSync(userData, { recursive: true, force: true });
  });

  test('the run finished', () => {
    assert.equal(results.error, undefined, results.error);
  });

  test('every session reported the router as its proxy for a mock address before its first page load', (t) => {
    t.diagnostic('proxy waits (resolveProxy attempts, ms): ' + (results.proxyWaits ?? []).map((wait) => wait.attempts + '/' + wait.ms).join(' '));
    // One fresh session per scenario (ten); popups share their opener's.
    assert.equal(results.proxyWaits?.length, 10, JSON.stringify(results.proxyWaits));
    for (const wait of results.proxyWaits) assert.ok(wait.attempts >= 1 && wait.ms < 10_000, JSON.stringify(wait));
  });

  test('case 2: the script-built list is in the DOM', () => {
    assert.deepEqual([results.scripted.items, results.scripted.built, results.scripted.content], [5, 'yes', true]);
  });

  test('cases 1 and 7: covers load in a page of the site; the browser sends the site as Referer', () => {
    assert.deepEqual(results.covers, { count: 5, loaded: 5 });
    assert.equal(results.coverRequests.length, 5);
    for (const request of results.coverRequests) assert.deepEqual(request, { status: 200, referer: 'https://site.jfox-mock.test/' });
  });

  test('case 13: an unrestricted browser gets the 503, runs the script, reloads and passes', () => {
    assert.equal(results.interstitialA.first.items, 0);
    assert.equal(results.interstitialA.first.title, 'Please wait');
    assert.equal(results.interstitialA.after.items, 5);
    assert.match(results.interstitialA.after.cookie, /mock_pass_a=1/);
    assert.deepEqual(results.interstitialA.requests, [503, 200], 'a second document request is how the mock shows that the page was left to run');
  });

  test('case 14: the 200 page replaces its location and passes', () => {
    assert.equal(results.interstitialB.first.items, 0);
    assert.deepEqual(results.interstitialB.requests, ['14-interstitial-b', '14-interstitial-b-passed']);
  });

  test('case 16: the passive script sets its cookie without a second document request', () => {
    assert.equal(results.passive.items, 5);
    assert.match(results.passive.cookie, /mock_passive=/);
    assert.equal(results.passive.api, 200);
    assert.equal(results.passive.documentRequests, 1);
  });

  test('case 9: the challenge page waits, and passes by itself once the mock server has cleared the visitor', () => {
    const { first, stillThere, cleared, after, statuses, clearanceCookie } = results.challenge;
    assert.deepEqual([first.title, first.items], ['Just a moment...', 0]);
    assert.deepEqual([stillThere.title, stillThere.items], ['Just a moment...', 0], 'polling alone does not pass it');
    assert.equal(cleared, 1);
    assert.deepEqual([after.items, after.content], [5, true]);
    assert.deepEqual(statuses, [403, 200]);
    assert.deepEqual(clearanceCookie, [{ httpOnly: true, secure: true }]);
  });

  test('case 10: the age gate is visible, then gone after the mock server cleared the visitor', () => {
    const { first, visible, after } = results.ageGate;
    assert.deepEqual([first.gate, first.content, visible], [true, false, true]);
    assert.deepEqual([after.gate, after.content, after.items], [false, true, 5]);
    assert.match(after.cookie, /age_ok=1/);
  });

  test('case 11: the popup on the login host opens, signs in after the mock server\'s clearance and closes', () => {
    assert.deepEqual(results.login, { popupUrl: 'https://login.jfox-mock.test/authorize?state=…', popupClosed: true, account: 'mock-tester', me: true });
  });

  test('no gate page received a press, a key or a form event during the whole run', () => {
    assert.equal(results.gateEvents.operated, 0, JSON.stringify(results.gateEvents.total));
    assert.equal(results.gateEvents.total.untrusted, 0);
    assert.equal(results.undeclaredBeforeEscapes, 0);
  });

  test('case 15: the widget frame is requested by an unrestricted page', () => {
    assert.ok(results.widget.requests >= 1);
  });

  test('case 6: without a policy the attempts reach the undeclared host, and the mock records each one', () => {
    const { items, paths, serviceWorkerScript, sameOriginAttachment, contacts } = results.escapes;
    assert.equal(items, 5);
    for (const expected of ['/frame', '/script.js', '/ws', '/popup', '/attachment.bin', '/sw-beacon']) assert.ok(paths.includes(expected), `${expected} in ${paths}`);
    assert.deepEqual(serviceWorkerScript, ['script']);
    assert.equal(sameOriginAttachment, 1);
    assert.ok(contacts >= 6);
  });

  test('Chromium reached nothing but the mock: every other target was refused by the router', () => {
    for (const target of results.refusedByRouter) assert.doesNotMatch(target, /jfox-mock\.test/, target);
  });
});
