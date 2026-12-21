// The policy lint flags every forbidden form. Samples are assembled from pieces at run
// time and written to a temporary directory, so this file itself stays clean.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { installedAutomation, scan } from '../scripts/lint-policy.mjs';

const directory = mkdtempSync(join(tmpdir(), 'jfox-lint-'));
after(() => rmSync(directory, { recursive: true, force: true }));

const j = (...pieces) => pieces.join('');
const library = j('play', 'wright');
let counter = 0;
function write(content, name = 'sample' + ++counter + '.ts') {
  const file = join(directory, name);
  writeFileSync(file, content);
  return file;
}
function rulesFor(content, name) {
  return scan([write(content, name)]).findings.map((finding) => finding.rule);
}

const cases = [
  ['automation-import', j('import { chromium } from ', "'", library, "';")],
  ['automation-import', j('import type { Page } from "', library, '";')],
  ['automation-import', j('const core = await import(', "'", library, '-core', "');")],
  ['automation-import', j('const p = require(', "'", library, "/test');")],
  ['automation-import', j('export * from ', "'", 'pup', 'peteer', "';")],
  ['synthetic-input', j('contents.send', 'Input', 'Event({ type: 1 });')],
  ['cdp-input', j("debug.sendCommand('Input", '.dispatch', "MouseEvent', {});")],
  ['insert-text', j('contents.insert', 'Text(value);')],
  ['automation-flag', j("app.commandLine.appendSwitch('disable-features', 'Automation", 'Controlled', "');")],
  ['webdriver-spoof', j('const flag = navigator', '.webdriver;')],
  ['challenge-click', j('await click', 'Challenge', 'Checkbox(page);')],
  ['cdp-dispatch', j("send('dispatch", 'Key', "Event');")],
  ['page-pointer-keyboard', j('await page.mou', 'se.cl', 'ick(1, 2);')],
  ['page-pointer-keyboard', j('await page.key', 'board.press("Enter");')],
  ['headless-brand', j('value.replace(/Headless', 'Chrome/g, "Chromium");')],
  ['blink-features', j("'--disable-blink", "-features=X'")],
  ['stealth-script', j('const script = STEALTH', '_INIT_SCRIPT;')],
  // Review of 2026-12-14: the DevTools protocol beyond its dispatch methods.
  ['cdp-input', j("debug.sendCommand('Inp", "ut.synthesizeTapGesture', { x: 1, y: 2 });")],
  ['cdp-input', j("send('Inp", "ut.emulateTouchFromMouseEvent', {});")],
  ['cdp-input', j("send('Inp", "ut.imeSetComposition', { text: 'a' });")],
  ['cdp-debugger', j('contents.debu', 'gger.attach("1.3");')],
  ['cdp-debugger', j('const protocol = win.webContents.debu', 'gger;')],
  ['cdp-init-script', j("debug.sendCommand('Page.addScriptTo", "EvaluateOnNewDocument', { source });")],
  ['cdp-init-script', j('await context.add', 'InitScript(() => {});')],
  ['identity-override', j("send('Emulation.setUserAgent", "Override', { userAgent, userAgent", "Metadata: brands });")],
  ['identity-override', j("send('Emulation.setAutomation", "Override', { enabled: false });")],
  ['navigator-spoof', j("Object.define", "Property(navi", "gator, 'plugins', { get: () => [1, 2, 3] });")],
  ['navigator-spoof', j("Object.define", "Property(Navi", "gator.prototype, 'languages', { get: () => ['ja'] });")],
  // Input through the page's own DOM, from a page script or a string run in a page.
  ['dom-click', j('contents.executeJavaScript("document.querySelector(\'#age-yes\').cli', 'ck()");')],
  ['dom-click', j('button.cli', 'ck();')],
  ['dom-click', j('await locator.dblcli', 'ck();')],
  ['dom-submit', j("document.getElementById('gate').request", 'Submit();')],
  ['dom-submit', j('document.forms[0].sub', 'mit();')],
  ['dom-synthetic-event', j("el.dispatch", "Event(new Mouse", "Event('click', { bubbles: true }));")],
  ['dom-synthetic-event', j("const key = new Keyboard", "Event('keydown', { key: 'Enter' });")],
  ['dom-synthetic-event', j("const event = document.create", "Event('MouseEvents');")],
  ['dom-synthetic-event', j('event.initMouse', 'Event("click", true, true);')],
  ['dom-synthetic-event', j("field.dispatch", "Event(new Ev", "ent('input', { bubbles: true }));")],
  ['dom-dispatch', j('target.dispatch', 'Event(prepared);')],
  ['dom-edit-command', j("document.exec", "Command('insertHTML', false, 'x');")],
  ['dom-edit-command', j("field.setRange", "Text('2000-01-01');")],
  ['page-driver-action', j("await page.select", "Option('#age', '21');")],
  ['page-driver-action', j('await handle.setInput', 'Files(file);')],
  ['page-driver-action', j('await locator.ta', 'p();')],
  ['user-gesture', j('await contents.executeJava', 'Script(code, true);')],
  ['user-gesture', j("send('Runtime.evaluate', { expression, user", 'Gesture: true });')],
  ['computed-import', j("const lib = await imp", "ort(['play', 'wright'].join(''));")],
  ['computed-import', j("const lib = requ", "ire('pup' + 'peteer');")],
  ['probe-forgery', j('page.evaluate((() => 1) as unknown as ReadOnly', 'Probe<void, number>);')],
  ['probe-forgery', j('page.evaluate(<ReadOnly', 'Probe<void, number>>(fn));')],
  // Focus-and-type, where it is page script: in a string, or in the arguments of a call that runs code in a page.
  ['page-script-input', j("await contents.executeJavaScript(\"const a = document.querySelector('#birth'); a.fo", "cus(); a.val", "ue = '2000-01-01';\");")],
  ['page-script-input', j('await page.evaluate(() => {\n  const box = document.querySelector("#adult");\n  box.chec', 'ked = true;\n});')],
  ['page-script-input', j('await contents.executeJavaScript(`\n  const name = document.querySelector("#name");\n  name.val', 'ue = "x";\n`);')],
  ['page-script-input', j("await page.$eval('#birth', (field) => {\n  field.val", "ue = '2000-01-01';\n});")],
];

for (const [rule, line] of cases) {
  test('flags ' + rule + ': ' + line.slice(0, 40).replace(/\s+/g, ' '), () => {
    assert.ok(rulesFor('const before = 1;\n' + line + '\n').includes(rule));
  });
}

test('flags an automation library in package.json dependencies', () => {
  const content = JSON.stringify({ name: 'x', dependencies: { [library]: '1.0.0' } }, null, 2);
  assert.ok(rulesFor(content, 'package.json').includes('automation-dependency'));
});

test("the review's scratch file: every line that automates a page is flagged", () => {
  const scratch = [
    j('await contents.executeJavaScript("document.querySelector(\'#age-yes\').cli', 'ck()");'),
    j("el.dispatch", "Event(new Mouse", "Event('click'));"),
    j('contents.debu', 'gger.attach();'),
    j("await contents.debu", "gger.sendCommand('Page.addScriptTo", "EvaluateOnNewDocument', { source: \"Object.define", "Property(navi", "gator, 'plugins', { get: () => [1] })\" });"),
    j("const lib = await imp", "ort(['play', 'wright'].join(''));"),
  ];
  const findings = scan([write(scratch.join('\n') + '\n')]).findings;
  assert.deepEqual([...new Set(findings.map((finding) => finding.line))].sort((a, b) => a - b), [1, 2, 3, 4, 5]);
});

test('page-script-input reports the line of the write inside a multi-line call', () => {
  const content = j('const before = 1;\nawait page.evaluate(() => {\n  const field = document.querySelector("#name");\n  field.val', 'ue = "x";\n});\n');
  const findings = scan([write(content)]).findings.filter((finding) => finding.rule === 'page-script-input');
  assert.deepEqual(findings.map((finding) => finding.line), [4]);
});

test('ordinary main-process and page code is not flagged', () => {
  const content = [
    j('window.fo', 'cus();'),
    j('input.val', 'ue = shell.mock.repositoryUrl;'),
    j('radio.chec', 'ked = radio.value === state.mode;'),
    j('const same = a.val', 'ue == b.value;'),
    "const title = await page.evaluate(() => document.title);",
    "const ready = await contents.executeJavaScript('document.readyState');",
    j('const attached = view.debu', 'gger.isAttached();'),
    'const module = await import(pathToFileURL(file).href);',
    "const list = new Array(4).fill(0);",
    "reply.type('text/html').send(body);",
  ].join('\n');
  assert.deepEqual(scan([write(content + '\n')]).findings, []);
});

test('an automation package installed in any node_modules folder is flagged', () => {
  const root = mkdtempSync(join(directory, 'install-'));
  const place = (...parts) => {
    mkdirSync(join(root, ...parts), { recursive: true });
    writeFileSync(join(root, ...parts, 'package.json'), '{}');
  };
  place('node_modules', 'left-pad');
  assert.deepEqual(installedAutomation([root]), []);
  place('node_modules', library + '-core');
  place('tools', 'x', 'node_modules', 'some-tool', 'node_modules', 'pup' + 'peteer');
  place('node_modules', '.pnpm', library + '@1.0.0');
  place('node_modules', '@' + library, 'test');
  const found = installedAutomation([root]).map((finding) => finding.text).sort();
  assert.deepEqual(found, ['.pnpm', '@' + library, library + '-core', 'pup' + 'peteer'].sort());
});

test('accepts ordinary code, including a mention of the library in prose', () => {
  const content = j('// Upstream used ', library, ' here; JFox does not.\n', "import { join } from 'node:path';\nexport const x = join('a', 'b');\n");
  assert.deepEqual(rulesFor(content), []);
});

test('skips binary files that happen to end in .ts (MPEG transport stream segments)', () => {
  const file = join(directory, 'seg_000.ts');
  writeFileSync(file, Buffer.concat([Buffer.from([0x47, 0x40, 0x00, 0x10, 0x00]), Buffer.from(j('send', 'Input', 'Event'))]));
  const result = scan([file]);
  assert.equal(result.scanned, 0);
  assert.deepEqual(result.findings, []);
});
