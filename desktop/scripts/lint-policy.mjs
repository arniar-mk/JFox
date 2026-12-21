#!/usr/bin/env node
// Policy lint: fails the build when page automation or anti-detection code appears
// anywhere under desktop/ - in vendored upstream files and in JFox's own code alike.
//
//   node scripts/lint-policy.mjs            scan desktop/
//   node scripts/lint-policy.mjs <path>...  scan the given files or directories (used by the lint's own test)
//
// What it rejects
//   1. Any import of a browser-automation library (Playwright and its relatives), in any
//      form: import, export-from, dynamic import, require, or a package.json dependency;
//      an import whose name is computed (an array joined, strings added), which is how a
//      name is hidden from rule 1; and an automation library installed in any
//      node_modules folder of desktop/ (so that a hidden import has nothing to load).
//   2. The identifiers the plan lists for synthetic input and anti-detection, wherever
//      they occur in code files (comments and strings included).
//   3. A few more of the same kind that upstream used (see RULES below).
//   4. Input through the DevTools protocol: any input method of its Input domain, a
//      script added before the page's own scripts, identity overrides (user-agent
//      metadata, automation override), and any use of the webContents debugger.
//      Milestone M6 needs the debugger for request interception; that module gets an
//      EXEMPT entry with its reason, and nothing else does.
//   5. Input through the page's own DOM, the way a script run in a page would fake a
//      person: element clicks, form submits, synthetic mouse/key/touch/input events,
//      editing commands, and scripts run with a fake user gesture. These are rejected
//      wherever they occur. Writes to form fields (.value =, .checked =) and .focus() -
//      the focus-and-type pattern - are rejected where they are page script: inside a
//      string literal, or inside the arguments of evaluate(), executeJavaScript() and
//      the like (also across lines).
//   6. In vendored upstream files only: any other mention of the automation library,
//      unless it is one of the inert lines in INERT_VENDORED_LINES.
//
// Limits, stated: the lint reads text. A page script assembled at run time from pieces
// gets past rule 5's context check (the words in rule 5's first group are still caught
// anywhere). For the page surface of the browser transport, the type system closes this
// gap: Page.evaluate takes only the branded read-only probes of
// backend/apps/browser-worker/src/probes.ts (test/fixtures/consumer/consumer.ts), and
// the cast that would forge one is rule 'probe-forgery'.
//
// There is no in-file marker that switches a rule off. Exceptions are listed below,
// each with its reason, and nowhere else.
//
// This file must pass its own scan, so the forbidden words are assembled from pieces.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopRoot, rel, sha256, walk } from './lib/fsx.mjs';

const word = (...pieces) => pieces.join('');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Automation libraries that must never be imported or depended on. */
const LIBRARIES = [
  word('play', 'wright'),
  word('play', 'wright', '-core'),
  word('@play', 'wright/'),
  word('pup', 'peteer'),
  word('pup', 'peteer', '-core'),
  word('pup', 'peteer', '-extra'),
  word('selenium', '-webdriver'),
  word('webdriver', 'io'),
  word('chrome', 'driver'),
];
const libraryPattern = '(?:' + LIBRARIES.map(escape).join('|') + ')[^\'"`]*';

const RULES = [
  // ---- 1. imports of an automation library
  {
    id: 'automation-import',
    source: 'plan M1',
    message: 'import of a browser-automation library',
    pattern: new RegExp(
      '(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\brequire\\s*\\(\\s*|\\brequire\\.resolve\\s*\\(\\s*)[\'"`]' + libraryPattern + '[\'"`]',
      'g',
    ),
  },
  {
    id: 'automation-dependency',
    source: 'plan M1',
    message: 'package.json depends on a browser-automation library',
    only: (path) => path.endsWith('package.json'),
    pattern: new RegExp('"(?:' + LIBRARIES.filter((name) => !name.endsWith('/')).map(escape).join('|') + '|' + escape(word('@play', 'wright/')) + '[^"]*)"\\s*:', 'g'),
  },
  // ---- 2. the plan's list (security, "No automation of verification", point 3)
  { id: 'synthetic-input', source: 'plan M1', message: 'Electron synthetic input', pattern: new RegExp(escape(word('send', 'Input', 'Event')), 'g') },
  { id: 'cdp-input', source: 'plan M1 + review 2026-12-14', message: 'DevTools-protocol input method', pattern: new RegExp('\\b' + word('Inp', 'ut') + '\\.(?:' + [word('disp', 'atch'), word('synth', 'esize'), word('emulate', 'Touch'), word('insert', 'Text'), word('ime', 'SetComposition'), word('setIntercept', 'Drags'), word('drag', 'Intercepted')].join('|') + ')', 'g') },
  { id: 'insert-text', source: 'plan M1', message: 'synthetic text input', pattern: new RegExp(escape(word('insert', 'Text')), 'g') },
  { id: 'automation-flag', source: 'plan M1', message: 'anti-detection launch argument', pattern: new RegExp(escape(word('Automation', 'Controlled')), 'g') },
  { id: 'webdriver-spoof', source: 'plan M1', message: 'automation-signal spoofing', pattern: new RegExp(escape(word('navigator', '.', 'webdriver')), 'g') },
  { id: 'challenge-click', source: 'plan M1', message: 'upstream challenge clicker', pattern: new RegExp(escape(word('click', 'Challenge', 'Checkbox')), 'g') },
  // ---- 3. JFox additions: the other names upstream's automation went by
  { id: 'cdp-dispatch', source: 'JFox', message: 'DevTools-protocol synthetic input', pattern: new RegExp(word('dispatch', '(?:Mouse|Key|Touch)', 'Event'), 'g') },
  { id: 'page-pointer-keyboard', source: 'JFox', message: 'page-driver pointer or keyboard call', pattern: new RegExp('\\.(?:mouse|keyboard|touchscreen)\\s*\\.\\s*(?:click|dblclick|move|down|up|wheel|press|type|tap)\\s*\\(', 'g') },
  { id: 'headless-brand', source: 'JFox', message: 'headless brand rewriting', pattern: new RegExp(escape(word('Headless', 'Chrome')), 'g') },
  { id: 'blink-features', source: 'JFox', message: 'anti-detection launch argument', pattern: new RegExp(escape(word('disable-blink', '-features')), 'g') },
  { id: 'stealth-script', source: 'JFox', message: 'upstream stealth script or arguments', pattern: new RegExp(word('STEALTH', '_INIT_SCRIPT') + '|' + word('CHROMIUM', '_STEALTH_ARGS'), 'g') },
  // ---- 4. the DevTools protocol (review 2026-12-14)
  {
    id: 'cdp-debugger',
    source: 'review 2026-12-14',
    message: 'DevTools-protocol access through the webContents debugger (only a reviewed module listed in EXEMPT may attach)',
    pattern: new RegExp('\\.' + word('debug', 'ger') + '\\b(?!\\s*\\.\\s*isAttached\\b)', 'g'),
  },
  {
    id: 'cdp-init-script',
    source: 'review 2026-12-14',
    message: 'script injected before the page\'s own scripts',
    pattern: new RegExp([word('addScriptTo', 'EvaluateOnNewDocument'), word('add', 'InitScript'), word('evaluateOn', 'NewDocument')].join('|'), 'g'),
  },
  {
    id: 'identity-override',
    source: 'review 2026-12-14',
    message: 'browser identity or automation-signal override',
    pattern: new RegExp([word('setUserAgent', 'Override'), word('userAgent', 'Metadata'), word('setAutomation', 'Override'), word('setNavigator', 'Overrides'), word('setEmitTouch', 'EventsForMouse'), word('setTouch', 'EmulationEnabled')].join('|'), 'g'),
  },
  {
    id: 'navigator-spoof',
    source: 'review 2026-12-14',
    message: 'navigator property spoofing',
    pattern: new RegExp(word('define', 'Property') + '\\(\\s*(?:window\\.|globalThis\\.|self\\.)?(?:' + word('navi', 'gator') + '|' + word('Navi', 'gator') + '\\.prototype)\\b|' + word('Navi', 'gator') + '\\.prototype|' + word('navi', 'gator') + '\\.__proto__', 'g'),
  },
  // ---- 5. input through the page's own DOM (review 2026-12-14)
  { id: 'dom-click', source: 'review 2026-12-14', message: 'element click from a script', pattern: new RegExp('\\.(?:' + word('cli', 'ck') + '|' + word('dblcli', 'ck') + ')\\s*\\(', 'g') },
  { id: 'dom-submit', source: 'review 2026-12-14', message: 'form submit from a script', pattern: new RegExp('\\.' + word('request', 'Submit') + '\\s*\\(|\\.' + word('sub', 'mit') + '\\s*\\(\\s*\\)', 'g') },
  {
    id: 'dom-synthetic-event',
    source: 'review 2026-12-14',
    message: 'synthetic pointer, key, touch or input event',
    pattern: new RegExp(
      'new\\s+(?:Mouse|Pointer|Keyboard|Touch|Wheel|Drag|Composition|Input|Focus|Submit|Clipboard)' + word('Ev', 'ent') + '\\s*\\(' +
        '|' + word('create', 'Event') + '\\s*\\(\\s*[\'"`](?:Mouse|Keyboard|Touch|UI|Pointer|HTML)Events?[\'"`]' +
        '|\\b' + word('in', 'it') + '(?:Mouse|Keyboard|Key|Touch|UI)' + word('Ev', 'ent') + '\\s*\\(' +
        '|new\\s+' + word('Ev', 'ent') + '\\s*\\(\\s*[\'"`](?:click|dblclick|input|change|submit|keydown|keyup|keypress|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend|focus|blur)[\'"`]',
      'g',
    ),
  },
  { id: 'dom-dispatch', source: 'review 2026-12-14', message: 'event dispatched by a script', pattern: new RegExp(word('dispatch', 'Event') + '\\s*\\(', 'g') },
  { id: 'dom-edit-command', source: 'review 2026-12-14', message: 'editing command that types into a page', pattern: new RegExp('\\b' + word('exec', 'Command') + '\\s*\\(|\\.' + word('setRange', 'Text') + '\\s*\\(', 'g') },
  {
    id: 'page-driver-action',
    source: 'review 2026-12-14',
    message: 'page-driver input action',
    pattern: new RegExp('\\.(?:' + [word('select', 'Option'), word('setInput', 'Files'), word('drag', 'To'), word('drag', 'AndDrop'), word('un', 'check'), word('ta', 'p')].join('|') + ')\\s*\\(', 'g'),
  },
  {
    id: 'user-gesture',
    source: 'review 2026-12-14',
    message: 'script run with a fake user gesture',
    pattern: new RegExp(word('user', 'Gesture') + '\\s*:\\s*true|' + word('executeJava', 'Script') + '(?:InIsolatedWorld)?\\s*\\([^;]*,\\s*true\\s*\\)', 'g'),
  },
  // ---- 1. continued: a library name hidden from the import rule
  {
    id: 'computed-import',
    source: 'review 2026-12-14',
    message: 'import or require of a computed module name',
    pattern: new RegExp('\\b(?:' + word('imp', 'ort') + '|' + word('requ', 'ire') + ')\\s*\\(\\s*(?:\\[|[\'"`][^\'"`]*[\'"`]\\s*\\+)', 'g'),
  },
  // ---- the typed page surface: a read-only probe can only come from probes.ts
  {
    id: 'probe-forgery',
    source: 'review 2026-12-14',
    message: 'cast to the read-only probe type (only backend/apps/browser-worker/src/probes.ts makes probes)',
    pattern: new RegExp('\\bas\\s+(?:unknown\\s+as\\s+|any\\s+as\\s+)?' + word('ReadOnly', 'Probe') + '\\b|<' + word('ReadOnly', 'Probe') + '\\b', 'g'),
  },
];

/**
 * Rule 5, second group: writes to form fields and focus, where they are page script.
 * Checked inside string literals on one line and inside the argument list of a call that
 * runs code in a page (across lines).
 */
const PAGE_SCRIPT_INPUT = {
  id: 'page-script-input',
  source: 'review 2026-12-14',
  message: 'page script that writes a form field or moves focus (focus-and-type)',
  pattern: new RegExp('\\.(?:value|checked|selectedIndex|indeterminate|files)\\s*=(?!=)|\\.' + word('fo', 'cus') + '\\s*\\(|\\.' + word('sel', 'ect') + '\\s*\\(\\s*\\)', 'g'),
};
const PAGE_SCRIPT_CALL = new RegExp(
  '(?:\\b(?:' + [word('eval', 'uate'), word('eval', 'uateHandle'), word('executeJava', 'Script'), word('executeJava', 'ScriptInIsolatedWorld'), word('callFunction', 'On'), word('waitFor', 'Function')].join('|') + ')|\\$\\$?' + word('ev', 'al') + ')\\s*\\(',
  'g',
);
const STRING_LITERAL = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;

/**
 * The text of a call's argument list, from the opening parenthesis at `open` to the
 * matching close, skipping strings, template literals and comments. Undefined when it
 * does not close within 64 KB.
 */
function argumentSpan(text, open) {
  let depth = 0;
  for (let index = open; index < text.length && index < open + 65536; index++) {
    const char = text[index];
    if (char === "'" || char === '"' || char === '`') {
      for (index++; index < text.length && text[index] !== char; index++) if (text[index] === '\\') index++;
    } else if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index++;
    } else if (char === '/' && text[index + 1] === '*') {
      index = text.indexOf('*/', index + 2);
      if (index < 0) return undefined;
      index++;
    } else if (char === '(' || char === '[' || char === '{') {
      depth++;
    } else if (char === ')' || char === ']' || char === '}') {
      depth--;
      if (depth === 0) return text.slice(open, index + 1);
    }
  }
  return undefined;
}

/** Findings of PAGE_SCRIPT_INPUT in one file: [{ line, text }]. */
function pageScriptInput(content, lines) {
  const found = new Map();
  lines.forEach((line, index) => {
    for (const literal of line.match(STRING_LITERAL) ?? []) {
      PAGE_SCRIPT_INPUT.pattern.lastIndex = 0;
      if (PAGE_SCRIPT_INPUT.pattern.test(literal)) found.set(index + 1, line);
    }
  });
  PAGE_SCRIPT_CALL.lastIndex = 0;
  for (const call of content.matchAll(PAGE_SCRIPT_CALL)) {
    const open = call.index + call[0].length - 1;
    const span = argumentSpan(content, open);
    if (!span) continue;
    for (const hit of span.matchAll(PAGE_SCRIPT_INPUT.pattern)) {
      const line = content.slice(0, open + hit.index).split('\n').length;
      found.set(line, lines[line - 1]);
    }
  }
  return [...found].map(([line, text]) => ({ line, text }));
}

/**
 * Rule 4. Vendored upstream files may contain these exact lines, which name the
 * automation library without importing or using it. Each entry is the SHA-256 of the
 * trimmed line, so a pin bump that changes the line brings it back for review.
 */
const INERT_VENDORED_LINES = [
  {
    path: 'backend/apps/api/src/index.ts',
    lineSha256: '07f1e08b87b64ee8ec0f2f9561efea3bd1532454e956e199f8e9af5a5ab64606',
    reason: 'reads an environment variable and passes it as executablePath to SourceLogins; the JFox context factory ignores executablePath',
  },
  {
    path: 'backend/apps/api/src/source-login.ts',
    lineSha256: '3e72dbaade8b44bff53fe97ba0551c9a154119a1713db3fad0dc2e2b4e26458c',
    reason: 'a comment about the wording of navigation errors',
  },
];
const mention = new RegExp(word('play', 'wright'), 'gi');

/**
 * Files that are exempt from a rule, with the reason. Keep this list short and specific:
 * one path, the rule ids, why. Every entry must still be needed (the lint fails on an
 * entry that no longer suppresses anything).
 */
const EXEMPT = [
  {
    path: 'tools/owner-probe/test/e2e/main.js',
    rules: ['dom-click', 'dom-submit', 'dom-dispatch', 'dom-synthetic-event', 'page-script-input'],
    reason:
      "end-to-end test of the owner probe's own toolbar page (a local file of the tool, never a site): it presses the tool's own " +
      'buttons, fills its own address and proxy fields and changes its own outcome menu. It never runs a script in the site view, and it asserts that no ' +
      'protocol client is attached to that view.',
  },
  {
    path: 'test/fixtures/consumer/consumer.ts',
    rules: ['dom-click', 'cdp-init-script', 'page-script-input', 'dom-dispatch', 'dom-synthetic-event'],
    reason: 'type-level fixture, compiled and never run: each such line is a @ts-expect-error that proves the page shim refuses it',
  },
  {
    path: 'backend/apps/browser-worker/src/probes.ts',
    rules: ['probe-forgery'],
    reason: 'the one module that makes read-only probes: it brands its own functions and nothing else',
  },
  {
    path: 'backend/apps/browser-worker/src/protocol-session.ts',
    rules: ['cdp-debugger'],
    reason:
      'CDP Fetch/Network/Page/Target request interception for browser-worker under a strict method allow-list; ' +
      'Input, Emulation and script-injection domains are refused',
  },
  {
    path: 'app/test/in-app/helpers.mjs',
    rules: ['user-gesture'],
    reason:
      "in-app tests run scripts in JFox's own windows only (the UI build and the debug page, served by the app on its own " +
      'origin), with a user gesture so that the debug page may start playback in its own video element. Never used on a source page.',
  },
  {
    path: 'scripts/check-release.mjs',
    rules: ['dom-click'],
    reason:
      "release check of the built app: in a throw-away launch with no source installed, it presses two of JFox's own buttons in JFox's " +
      'own window (Play in the #/play/local file list, then the player\'s own play control), on the app\'s own loopback origin. ' +
      'It never opens, reads or touches a source page or any third-party page.',
  },
];

/** Automation packages that must not be installed anywhere under desktop/ (rule 1, the structural half). */
const LIBRARY_PACKAGES = LIBRARIES.filter((name) => !name.endsWith('/')).concat(word('@play', 'wright'));

/** node_modules folders under `root`, down to `depth` levels of ordinary folders. */
function nodeModulesFolders(root, depth = 4) {
  const found = [];
  const visit = (directory, level) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('._')) continue;
      const path = join(directory, entry.name);
      if (entry.name === 'node_modules') found.push(path);
      else if (level < depth && !SKIP_DIRECTORIES.has(entry.name) && !entry.name.startsWith('.')) visit(path, level + 1);
    }
  };
  if (basename(root) === 'node_modules') found.push(root);
  else visit(root, 0);
  return found;
}

/** Findings for automation packages installed in `node_modules` folders (top level, scopes, pnpm's store, one level of nesting). */
export function installedAutomation(roots) {
  const findings = [];
  const check = (folder, nested) => {
    let names;
    try {
      names = readdirSync(folder).filter((name) => !name.startsWith('._'));
    } catch {
      return;
    }
    for (const name of names) {
      const hit = LIBRARY_PACKAGES.includes(name) || (name === '.pnpm' && readdirSync(join(folder, name)).some((entry) => LIBRARY_PACKAGES.some((library) => entry.startsWith(library.replace('/', '+') + '@'))));
      if (hit) findings.push({ path: rel(join(folder, name)), line: 0, rule: 'automation-installed', message: 'a browser-automation package is installed', text: name });
      if (!nested && !name.startsWith('.')) {
        const inner = name.startsWith('@') ? readdirSync(join(folder, name)).map((child) => join(folder, name, child, 'node_modules')) : [join(folder, name, 'node_modules')];
        for (const candidate of inner) if (existsSync(candidate)) check(candidate, true);
      }
    }
  };
  for (const root of roots) for (const folder of nodeModulesFolders(root)) check(folder, false);
  return findings;
}

const CODE = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.html', '.htm', '.json', '.vue', '.svelte']);
// release/ is build output (pnpm release:mac): Electron, app.asar and a copy of the runner closure, whose
// sources are scanned where they live (backend/; polyfills.js is in SKIP_FILES).
const SKIP_DIRECTORIES = new Set(['node_modules', '.pnpm-store', '.upstream', '.git', 'dist', '.tmp', 'release']);
/** Build output bundled from npm packages (core-js-pure, linkedom) for the QuickJS sandbox; not JFox or upstream source. */
const SKIP_FILES = new Set(['backend/assets/runtime/polyfills.js', 'pnpm-lock.yaml']);

function vendoredUpstreamFiles() {
  const lock = join(desktopRoot, 'UPSTREAM.lock.json');
  if (!existsSync(lock)) return new Set();
  return new Set(
    JSON.parse(readFileSync(lock, 'utf8'))
      .files.filter((file) => file.status !== 'stub')
      .map((file) => file.path),
  );
}

export function scan(targets = [desktopRoot]) {
  const vendored = vendoredUpstreamFiles();
  const used = new Set();
  const findings = [];
  const files = [];
  const directories = [];
  for (const target of targets) {
    const absolute = resolve(target);
    if (statSync(absolute).isDirectory()) {
      directories.push(absolute);
      files.push(...walk(absolute, (name) => SKIP_DIRECTORIES.has(name)));
    } else files.push(absolute);
  }
  let scanned = 0;
  for (const file of files) {
    const path = rel(file);
    if (SKIP_FILES.has(path) || !CODE.has(extname(file).toLowerCase())) continue;
    const bytes = readFileSync(file);
    // ".ts" is also the extension of MPEG transport-stream segments (test media); skip binary files.
    if (bytes.subarray(0, 8192).includes(0)) continue;
    scanned++;
    const content = bytes.toString('utf8');
    const lines = content.split('\n');
    const exemptions = EXEMPT.filter((item) => item.path === path);
    const exempt = (rule) => {
      const entry = exemptions.find((item) => item.rules.includes(rule));
      if (entry) used.add(entry.path + ' ' + rule);
      return Boolean(entry);
    };
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        if (rule.only && !rule.only(path)) continue;
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(line) && !exempt(rule.id)) findings.push({ path, line: index + 1, rule: rule.id, message: rule.message, text: line.trim().slice(0, 160) });
      }
      if (vendored.has(path)) {
        mention.lastIndex = 0;
        if (mention.test(line)) {
          const allowed = INERT_VENDORED_LINES.some((item) => item.path === path && item.lineSha256 === sha256(line.trim()));
          const already = findings.some((finding) => finding.path === path && finding.line === index + 1);
          if (!allowed && !already) {
            findings.push({
              path,
              line: index + 1,
              rule: 'automation-mention',
              message: 'vendored file names the automation library on a line that is not a reviewed inert line (sha256 of the trimmed line: ' + sha256(line.trim()) + ')',
              text: line.trim().slice(0, 160),
            });
          }
        }
      }
    });
    for (const hit of pageScriptInput(content, lines)) {
      if (!exempt(PAGE_SCRIPT_INPUT.id)) findings.push({ path, line: hit.line, rule: PAGE_SCRIPT_INPUT.id, message: PAGE_SCRIPT_INPUT.message, text: hit.text.trim().slice(0, 160) });
    }
  }
  findings.push(...installedAutomation(directories));
  // An exemption that no longer suppresses anything is stale; it must go (only checked on a full scan).
  const full = directories.includes(desktopRoot);
  const stale = full ? EXEMPT.flatMap((item) => item.rules.filter((rule) => !used.has(item.path + ' ' + rule)).map((rule) => item.path + ' [' + rule + ']')) : [];
  for (const entry of stale) findings.push({ path: 'scripts/lint-policy.mjs', line: 0, rule: 'stale-exemption', message: 'EXEMPT entry suppresses nothing: ' + entry, text: entry });
  return { findings, scanned, rules: RULES.length + 1 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targets = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
  const { findings, scanned, rules } = scan(targets.length ? targets : [desktopRoot]);
  for (const finding of findings) {
    console.error(finding.path + ':' + finding.line + '  [' + finding.rule + '] ' + finding.message);
    console.error('    ' + finding.text);
  }
  console.log(
    'lint-policy: ' + scanned + ' files scanned, ' + rules + ' rules, ' + INERT_VENDORED_LINES.length + ' reviewed inert vendored lines, ' + EXEMPT.length + ' exemptions',
  );
  if (findings.length) {
    console.error('lint-policy FAILED: ' + findings.length + ' finding(s)');
    process.exit(1);
  }
  console.log('lint-policy PASS');
}
