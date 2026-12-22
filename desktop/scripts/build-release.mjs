#!/usr/bin/env node
// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// pnpm release:mac, pnpm release:windows - the unsigned app of JFox (milestone M11), for the
// system it runs on: macOS on Apple silicon, or 64-bit Windows.
//
//   node scripts/build-release.mjs [--no-dmg] [--ui-from-dist] [--keep-work]
//
// Output on Windows, in desktop/release/ (the layout inside is the same as below, with
// resources\ for Contents/Resources):
//   win-x64/JFox.exe               the app and its files
//   JFox-<version>-x64-setup.exe   the installer: for the current user, no administrator
//   build-info.json
//
// Output on macOS, in desktop/release/:
//   mac-arm64/JFox.app             the app (the "dir" target)
//   JFox-<version>-arm64.dmg       the same app in a disk image, with a link to /Applications
//   build-info.json                versions, fuses, layout, sizes and the checks below
//
// Layout (plan_revised.md, "packaging"):
//   Contents/Resources/app.asar    package.json (main: jfox/app/dist/main.js) and jfox/: the
//                                  shell (app/dist, preload, the self-test plugin,
//                                  RUNNER.lock.json), the repository's libraries the backend
//                                  bundles (app/shared: @jfox/codes, @jfox/subtitle-core), the
//                                  headless core, the host closure (the five vendored host
//                                  packages and the production dependencies they import),
//                                  hls.js for the UI's player at jfox/vendor/hls (its two
//                                  served files and its LICENSE, not the package) and the
//                                  release build of the UI at jfox/ui. jfox/ has desktop/'s own relative layout,
//                                  so the shell's relative imports and the @hentai-park
//                                  package links resolve inside the archive as on disk.
//   Contents/Resources/runner/     the plugin runner's closure as real files, exactly the
//                                  files app/RUNNER.lock.json lists (the shell checks them
//                                  against that lock, which is inside app.asar, at startup).
//   Contents/Resources/LICENSE, NOTICE
//
// Not signed and not notarised: no certificate, no identity, no keychain, hardened runtime
// off. Apple silicon runs no executable without at least an ad-hoc signature; Electron's
// binaries come linker-signed, and flipping the fuses changes one of them, so @electron/fuses
// re-applies the ad-hoc signature (`codesign --sign -`) to the bundle afterwards.
//
// Fuses (plan, "packaging"): RunAsNode on (the plugin runner is this binary run as Node),
// EnableNodeOptionsEnvironmentVariable off, EnableNodeCliInspectArguments off,
// OnlyLoadAppFromAsar on, EmbeddedAsarIntegrityValidation on,
// GrantFileProtocolExtraPrivileges off. The app's own runner self-test, which runs at every
// start, proves the runner still works with them: `pnpm check:release` starts the app.
//
// Why a work directory on the system disk: this repository lives on exFAT, where macOS adds
// a "._name" sidecar to every file. Inside a bundle those would be stray files under the
// signature seal. Electron.app is copied there without sidecars (rsync --exclude), the app
// is staged and built there, and only the finished app and disk image are copied back.
// About 0.6 GB for a few minutes; removed at the end (--keep-work keeps it).
//
// Build caches stay inside desktop/.tmp (ELECTRON_BUILDER_CACHE, ELECTRON_CACHE). Electron
// comes from node_modules/electron/dist. On macOS nothing is downloaded: the disk image is made
// with macOS's own hdiutil instead of electron-builder's dmg target (which fetches a tool). On
// Windows electron-builder fetches NSIS, which makes the installer, from its own releases and
// checks its SHA-512.
//
// Windows: no certificate either, so SmartScreen warns before the installer's first start. The
// app's integrity check reads the header hash from a resource of JFox.exe instead of Info.plist.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { readRunnerLock, runnerClosureFiles, verifyRunnerLock } from '../app/lib/runner-lock.mjs';
import { desktopRoot, isSidecar, rel, sha256, toPosix, walk } from './lib/fsx.mjs';

const args = process.argv.slice(2);
const makeDmg = !args.includes('--no-dmg');
const uiFromDist = args.includes('--ui-from-dist');
const keepWork = args.includes('--keep-work');

const repositoryRoot = dirname(desktopRoot);
const releaseDir = join(desktopRoot, 'release');
const logDir = join(desktopRoot, '.tmp', 'release');
const appSource = join(desktopRoot, 'app');
const lockFile = join(appSource, 'RUNNER.lock.json');
const require = createRequire(import.meta.url);

// Every cache a build tool might use stays inside desktop/.tmp (the home disk has little space).
process.env.ELECTRON_BUILDER_CACHE = join(desktopRoot, '.tmp', 'electron-builder-cache');
process.env.ELECTRON_CACHE = join(desktopRoot, '.tmp', 'electron-cache');
process.env.npm_config_cache = join(desktopRoot, '.tmp', 'npm-cache');
// No identity is looked up in any keychain; no hard links (exFAT has none).
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
process.env.USE_HARD_LINKS = 'false';

const say = (line) => console.log('[release] ' + line);
const fail = (message) => {
  console.error('[release] FAILED: ' + message);
  process.exit(1);
};

function run(command, parameters, options = {}) {
  const result = spawnSync(command, parameters, { stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', cwd: options.cwd ?? desktopRoot, env: options.env ?? process.env });
  if (result.error) throw result.error;
  if (result.status !== 0 && !options.allowFailure) fail(command + ' ' + parameters.join(' ') + ' exited with ' + result.status + (options.capture ? '\n' + result.stdout + result.stderr : ''));
  return result;
}
const node = (script, parameters = [], cwd = desktopRoot) => run(process.execPath, [script, ...parameters], { cwd });

/** Bytes of every regular file below `directory` (links not followed). */
function treeBytes(directory) {
  let total = 0;
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) total += statSync(path).size;
    }
  };
  visit(directory);
  return total;
}
const megabytes = (bytes) => Math.round((bytes / 1024 / 1024) * 10) / 10;

// ---------------------------------------------------------------- 1. what is shipped is built

const versions = {
  app: JSON.parse(readFileSync(join(appSource, 'package.json'), 'utf8')).version,
  electron: JSON.parse(readFileSync(join(desktopRoot, 'node_modules/electron/package.json'), 'utf8')).version,
  electronBuilder: JSON.parse(readFileSync(join(desktopRoot, 'node_modules/electron-builder/package.json'), 'utf8')).version,
};
const windows = process.platform === 'win32';
if (!(process.platform === 'darwin' && process.arch === 'arm64') && !(windows && process.arch === 'x64')) fail('this script builds the macOS app on an Apple silicon Mac and the Windows app on 64-bit Windows');
const electronDistribution = join(desktopRoot, 'node_modules/electron/dist');
const electronApp = join(electronDistribution, windows ? 'electron.exe' : 'Electron.app');
if (!existsSync(electronApp)) fail(rel(electronApp) + ' is missing (pnpm install in desktop/)');

if (!existsSync(join(desktopRoot, 'backend/apps/source-runner/dist/index.js')) || !existsSync(join(desktopRoot, 'backend/apps/api/dist/index.js'))) {
  say('the vendored backend is not built: pnpm build:backend');
  node(join(desktopRoot, 'scripts/build-backend.mjs'));
}
say('building the shared libraries, the headless core and the shell (esbuild, tsc)');
node(join(desktopRoot, 'scripts/build-shared-libs.mjs'), ['--quiet']);
node(join(desktopRoot, 'scripts/build-packages.mjs'), ['packages/core', 'app', '--quiet']);

const lock = readRunnerLock(lockFile);
const lockVerdict = verifyRunnerLock(join(desktopRoot, 'backend'), lock);
if (!lockVerdict.ok) fail('the runner closure in backend/ differs from app/RUNNER.lock.json: ' + JSON.stringify({ modified: lockVerdict.modified.slice(0, 3), missing: lockVerdict.missing.slice(0, 3), unexpected: lockVerdict.unexpected.slice(0, 3) }) + ' - check the build, then `pnpm runner:lock`');
say('runner closure: ' + lockVerdict.checked + ' files match app/RUNNER.lock.json');

const work = mkdtempSync(join(tmpdir(), 'jfox-release-'));
const cleanup = () => {
  if (!keepWork) rmSync(work, { recursive: true, force: true, maxRetries: 3 });
};
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));
say('work directory ' + work);

// Which build this is, for 设置 › 关于 and build-info.json: the commit ("+": with changes on
// top that are not committed) and the day here. Without git the app names only its version.
const git = (...parameters) => {
  const result = spawnSync('git', parameters, { cwd: repositoryRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return result.status === 0 ? result.stdout.trim() : null;
};
const head = git('rev-parse', '--short=7', 'HEAD');
const commit = head && head + (git('status', '--porcelain') ? '+' : '');
const now = new Date();
const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
const build = commit ? commit + ' ' + day : '';

// The UI: the build that ships (`vite build --mode release`: preview switches compiled out),
// written into the work directory. apps/ui belongs to the UI team; nothing there is written.
const uiBuild = join(work, 'ui-build');
let uiSource;
if (uiFromDist) {
  const dist = join(repositoryRoot, 'apps/ui/dist');
  if (!existsSync(join(dist, 'index.html'))) fail('apps/ui/dist has no index.html; run `pnpm build` at the repository root');
  say('UI: copying apps/ui/dist (a development build: preview switches are in it)');
  cpSync(dist, uiBuild, { recursive: true, filter: (path) => !isSidecar(path.split(sep).pop() ?? '') });
  uiSource = 'apps/ui/dist as built by `pnpm build` at ' + statSync(join(dist, 'index.html')).mtime.toISOString() + ' (development build)';
} else {
  const vite = join(repositoryRoot, 'node_modules/vite/bin/vite.js');
  if (!existsSync(vite)) fail('vite is not installed at the repository root');
  say('UI: release build of apps/ui (vite build --mode release) into the work directory');
  run(process.execPath, [vite, 'build', '--outDir', uiBuild, '--emptyOutDir', '--mode', 'release', '--logLevel', 'warn'], { cwd: join(repositoryRoot, 'apps/ui'), env: { ...process.env, JFOX_BUILD: build } });
  uiSource = 'apps/ui (vite build --mode release)';
}
if (!existsSync(join(uiBuild, 'index.html'))) fail('the UI build has no index.html');
const uiFiles = walk(uiBuild).map((file) => toPosix(relative(uiBuild, file)));
const uiScript = uiFiles.find((file) => /^assets\/app-[^/]+\.js$/.test(file));
if (!uiFromDist && build && !(uiScript && readFileSync(join(uiBuild, uiScript), 'utf8').includes(build))) fail('the UI build does not carry its commit and day (' + build + ')');

// ---------------------------------------------------------------- 2. stage app.asar's contents

const stage = join(work, 'stage');
// app.asar's root holds package.json and jfox/, a copy of desktop/'s layout: electron-builder
// always leaves out an app's top-level node_modules (it wants to collect dependencies
// itself), but keeps a nested one that the files patterns name.
const stageAsar = join(stage, 'app');
const stageApp = join(stageAsar, 'jfox');
const stageRunner = join(stage, 'runner');
mkdirSync(stageApp, { recursive: true });

/** Copies one file from desktop/ to the same relative place in the stage. */
const put = (relativePath, root = stageApp) => {
  const target = join(root, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(join(desktopRoot, relativePath), target);
};
/** Copies the JavaScript and JSON of a build directory (no declarations, no source maps, no sidecars). */
const putJs = (relativeDirectory) => {
  for (const file of walk(join(desktopRoot, relativeDirectory))) {
    if (/\.(?:m|c)?js$|\.json$/.test(file)) put(relative(desktopRoot, file));
  }
};

// The shell. Development-only modules stay out: the in-app test harness and the mock
// launcher are only ever imported dynamically, and a packaged build never takes that path
// (options.ts returns the fixed production answer when app.isPackaged).
const DEVELOPMENT_ONLY = new Set(['app/dist/harness.js', 'app/dist/dev-mock.js']);
for (const file of walk(join(appSource, 'dist'))) {
  const path = rel(file);
  if (file.endsWith('.js') && !DEVELOPMENT_ONLY.has(path)) put(path);
}
for (const path of [
  'app/lib/runner-lock.mjs',
  'app/preload/ui-preload.cjs',
  'app/preload/verify-toolbar-preload.cjs',
  'app/static/pair/app.webmanifest',
  'app/static/pair/icon.png',
  'app/static/pair/index.html',
  'app/static/pair/pair.css',
  'app/static/pair/pair.js',
  'app/static/placeholder.html',
  'app/static/verify-toolbar.html',
  'app/static/verify-toolbar.js',
  'app/resources/selftest-plugin.js',
  'app/RUNNER.lock.json',
]) {
  put(path);
}
writeFileSync(join(stageApp, 'app/package.json'), JSON.stringify({ name: 'jfox-desktop-app', private: true, type: 'module' }, null, 2) + '\n');

// The libraries the backend bundles: the bundles and the SHA-256 the title index is keyed by.
for (const file of walk(join(appSource, 'shared'))) {
  if (/\.js$|\.js\.sha256$/.test(file)) put(rel(file));
}

// hls.js for the UI's player, served at /__jfox/vendor/hls/ (shell.ts points hlsDir here
// when packaged): the two files and the licence, not the package.
const hlsPackage = dirname(createRequire(join(appSource, 'package.json')).resolve('hls.js/package.json'));
const HLS_VENDOR = { 'hls.min.js': join(hlsPackage, 'dist', 'hls.min.js'), 'hls.worker.js': join(hlsPackage, 'dist', 'hls.worker.js'), LICENSE: join(hlsPackage, 'LICENSE') };
mkdirSync(join(stageApp, 'vendor', 'hls'), { recursive: true });
for (const [name, file] of Object.entries(HLS_VENDOR)) {
  if (!existsSync(file)) fail('hls.js has no ' + name + ' at ' + file);
  cpSync(file, join(stageApp, 'vendor', 'hls', name));
}

// The headless core.
put('packages/core/package.json');
putJs('packages/core/dist');

// The host closure: the vendored packages the main process imports, and their package links.
const HOST_PACKAGES = {
  'source-contract': 'backend/packages/source-contract',
  'domain-model': 'backend/packages/domain-model',
  'source-host': 'backend/packages/source-host',
  'browser-worker': 'backend/apps/browser-worker',
  api: 'backend/apps/api',
};
for (const [name, directory] of Object.entries(HOST_PACKAGES)) {
  put(directory + '/package.json');
  putJs(directory + '/dist');
  const link = 'node_modules/@hentai-park/' + name;
  put(link + '/package.json');
  for (const file of readdirSync(join(desktopRoot, link))) if (file.endsWith('.js') && !isSidecar(file)) put(link + '/' + file);
}

// Production dependencies of the host closure: fastify and tough-cookie, and everything
// they depend on, as whole package directories (some load files at run time).
function packageDirectory(name, from) {
  let directory = from;
  for (;;) {
    const candidate = join(directory, 'node_modules', ...name.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(directory);
    if (parent === directory || relative(desktopRoot, parent).startsWith('..')) return undefined;
    directory = parent;
  }
}
const dependencyRoots = ['fastify', 'tough-cookie'];
const closure = new Map();
const visit = (name, from, optional) => {
  const directory = packageDirectory(name, from);
  if (!directory) {
    if (!optional) fail('dependency ' + name + ' (from ' + rel(from) + ') is not installed');
    return;
  }
  if (closure.has(directory)) return;
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  closure.set(directory, manifest.name + '@' + manifest.version);
  for (const dependency of Object.keys(manifest.dependencies ?? {})) visit(dependency, directory, false);
  for (const dependency of Object.keys(manifest.optionalDependencies ?? {})) visit(dependency, directory, true);
  for (const [dependency] of Object.entries(manifest.peerDependencies ?? {})) {
    if (!manifest.peerDependenciesMeta?.[dependency]?.optional) visit(dependency, directory, false);
  }
};
for (const name of dependencyRoots) visit(name, desktopRoot, false);
for (const directory of closure.keys()) {
  for (const file of walk(directory, (name) => name === 'node_modules')) {
    if (file.endsWith('.d.ts') || file.endsWith('.map')) continue;
    put(relative(desktopRoot, file));
  }
}

// The UI build, at jfox/ui inside app.asar (the shell's uiDir when packaged).
cpSync(uiBuild, join(stageApp, 'ui'), { recursive: true });

// The root manifest of app.asar: Electron reads `main`, the shell reads `version`.
writeFileSync(
  join(stageAsar, 'package.json'),
  JSON.stringify(
    {
      name: 'jfox',
      productName: 'JFox',
      version: versions.app,
      description: 'JFox',
      author: 'JFox',
      license: 'AGPL-3.0-only',
      private: true,
      type: 'module',
      main: 'jfox/app/dist/main.js',
    },
    null,
    2,
  ) + '\n',
);

// Check: every file the main process imports statically (traced from app/dist/main.js with
// esbuild, development-only modules cut off) is in the stage, and nothing development-only is.
const esbuild = require('esbuild');
const traced = await esbuild.build({
  entryPoints: [join(appSource, 'dist/main.js')],
  bundle: true,
  write: false,
  metafile: true,
  platform: 'node',
  format: 'esm',
  outfile: join(work, 'trace.js'),
  absWorkingDir: desktopRoot,
  external: ['electron'],
  logLevel: 'silent',
  plugins: [{ name: 'development-only', setup: (build) => build.onResolve({ filter: /(?:^|\/)(?:harness|dev-mock)\.js$/ }, (input) => ({ path: input.path, external: true })) }],
});
const tracedFiles = Object.keys(traced.metafile.inputs).map(toPosix);
const notStaged = tracedFiles.filter((file) => !existsSync(join(stageApp, file)));
if (notStaged.length) fail('imported by the main process but not staged: ' + notStaged.slice(0, 10).join(', '));
for (const path of DEVELOPMENT_ONLY) if (existsSync(join(stageApp, path))) fail(path + ' was staged');
say('app.asar staged: ' + walk(stageAsar).length + ' files; ' + tracedFiles.length + ' statically imported files all present; ' + closure.size + ' npm packages');

// The runner closure: exactly the files the lock lists, as real files.
for (const path of runnerClosureFiles(join(desktopRoot, 'backend'))) put('backend/' + path, stage);
cpSync(join(stage, 'backend'), stageRunner, { recursive: true });
rmSync(join(stage, 'backend'), { recursive: true, force: true });
const stagedLock = verifyRunnerLock(stageRunner, lock);
if (!stagedLock.ok) fail('the staged runner closure differs from the lock');

// Electron.app without the exFAT sidecars (symlinks of the frameworks kept).
const electronDist = join(work, 'electron-dist');
mkdirSync(electronDist, { recursive: true });
if (windows) cpSync(electronDistribution, electronDist, { recursive: true });
else run('rsync', ['-a', '--exclude=._*', '--exclude=.DS_Store', electronApp, electronDist + '/']);
// Electron's own demo app. electron-builder removes it only from a downloaded Electron.
rmSync(join(electronDist, windows ? 'resources' : 'Electron.app/Contents/Resources', 'default_app.asar'), { force: true });

// ---------------------------------------------------------------- 3. electron-builder

const builder = require('electron-builder');
const FUSES = {
  runAsNode: true,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  onlyLoadAppFromAsar: true,
  enableEmbeddedAsarIntegrityValidation: true,
  grantFileProtocolExtraPrivileges: false,
};
const out = join(work, 'out');
const buildResources = join(work, 'build-resources');
mkdirSync(buildResources, { recursive: true });
const iconName = windows ? 'icon.ico' : 'icon.icns';
const iconSource = join(appSource, 'resources', iconName);
if (!existsSync(iconSource)) fail('missing app icon at ' + iconSource);
const buildIcon = join(buildResources, iconName);
cpSync(iconSource, buildIcon);
const installerName = 'JFox-' + versions.app + '-x64-setup.exe';
say('electron-builder ' + versions.electronBuilder + ': ' + (windows ? 'Windows x64, the app and its installer' : 'macOS arm64, target "dir"') + ', unsigned');
await builder.build({
  projectDir: stageAsar,
  targets: windows ? builder.Platform.WINDOWS.createTarget(['dir', 'nsis'], builder.Arch.x64) : builder.Platform.MAC.createTarget(['dir'], builder.Arch.arm64),
  publish: 'never',
  config: {
    appId: 'local.jfox.desktop',
    productName: 'JFox',
    copyright: 'JFox. AGPL-3.0-only.',
    electronVersion: versions.electron,
    electronDist,
    directories: { app: stageAsar, output: out, buildResources },
    // node_modules are staged by this script; electron-builder neither installs nor collects them.
    npmRebuild: true,
    beforeBuild: async () => false,
    files: ['**/*', 'jfox/node_modules/**/*'],
    asar: true,
    extraResources: [
      { from: stageRunner, to: 'runner', filter: ['**/*'] },
      { from: join(desktopRoot, 'LICENSE'), to: 'LICENSE' },
      { from: join(desktopRoot, 'NOTICE'), to: 'NOTICE' },
    ],
    // The interface is Simplified Chinese; Chromium's own strings in English or Chinese.
    electronLanguages: ['en', 'zh_CN'],
    electronFuses: { ...FUSES, resetAdHocDarwinSignature: true },
    mac: {
      icon: buildIcon,
      identity: null,
      hardenedRuntime: false,
      gatekeeperAssess: false,
      notarize: false,
      category: 'public.app-category.entertainment',
      minimumSystemVersion: '13.0',
      darkModeSupport: true,
    },
    win: { icon: buildIcon, requestedExecutionLevel: 'asInvoker', signExecutable: false },
    // One press installs it for the current user and starts it. Uninstalling keeps the library
    // (<AppData>/JFox): installing a newer version does the same as uninstalling the older one.
    nsis: { oneClick: true, perMachine: false, runAfterFinish: true, deleteAppDataOnUninstall: false, differentialPackage: false, installerIcon: buildIcon, uninstallerIcon: buildIcon, artifactName: installerName, shortcutName: 'JFox', uninstallDisplayName: 'JFox' },
    publish: null,
    detectUpdateChannel: false,
  },
});

// The app: a bundle on macOS, a folder on Windows.
const builtApp = windows ? join(out, 'win-unpacked') : join(out, 'mac-arm64', 'JFox.app');
const executable = join(builtApp, windows ? 'JFox.exe' : 'Contents/MacOS/JFox');
if (!existsSync(builtApp)) fail('electron-builder produced no ' + builtApp);

// ---------------------------------------------------------------- 4. checks on the built app

const resources = join(builtApp, windows ? 'resources' : 'Contents/Resources');
const asar = require('@electron/asar');
const asarFiles = asar.listPackage(join(resources, 'app.asar'), { isPack: false }).map((path) => toPosix(path).replace(/^\//, ''));
const asarSet = new Set(asarFiles);
const asarProblems = [];
for (const required of [
  'package.json',
  ...[
    'app/dist/main.js',
    'app/RUNNER.lock.json',
    'app/preload/ui-preload.cjs',
    'app/resources/selftest-plugin.js',
    'app/static/pair/app.webmanifest',
    'app/static/pair/icon.png',
    'app/static/pair/index.html',
    'app/static/pair/pair.css',
    'app/static/pair/pair.js',
    'app/shared/codes/index.js',
    'app/shared/codes/index.js.sha256',
    'app/shared/names/index.js',
    'app/shared/subtitle-core/index.js',
    'vendor/hls/hls.min.js',
    'vendor/hls/hls.worker.js',
    'vendor/hls/LICENSE',
    'packages/core/dist/index.js',
    'ui/index.html',
    ...(uiScript ? ['ui/' + uiScript] : []),
  ].map((path) => 'jfox/' + path),
]) {
  if (!asarSet.has(required)) asarProblems.push('missing ' + required);
}
for (const file of tracedFiles) if (!asarSet.has('jfox/' + file)) asarProblems.push('missing traced ' + file);
for (const path of asarFiles) {
  const inner = path.replace(/^jfox\//, '');
  if (DEVELOPMENT_ONLY.has(inner) || inner.startsWith('app/static/debug') || inner.startsWith('node_modules/hls.js') || inner.startsWith('tools/') || /(^|\/)\._/.test(path)) asarProblems.push('unexpected ' + path);
}
if (asarProblems.length) fail('app.asar: ' + asarProblems.slice(0, 10).join('; '));
const shippedLock = verifyRunnerLock(join(resources, 'runner'), readRunnerLock(join(stageApp, 'app/RUNNER.lock.json')));
if (!shippedLock.ok) fail('Contents/Resources/runner differs from the lock: ' + JSON.stringify(shippedLock).slice(0, 300));
if (!existsSync(join(resources, 'LICENSE')) || !existsSync(join(resources, 'NOTICE'))) fail('LICENSE or NOTICE is missing from Contents/Resources');

const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
// The wire's bytes: '0' off, '1' on, 'r' removed (@electron/fuses/dist/constants FuseState).
const FuseState = { DISABLE: 48, ENABLE: 49 };
const wire = await getCurrentFuseWire(executable);
const fuses = Object.fromEntries(
  Object.entries(FuseV1Options)
    .filter(([, value]) => typeof value === 'number')
    .map(([name, index]) => [name, wire[index] === FuseState.ENABLE ? 'on' : wire[index] === FuseState.DISABLE ? 'off' : 'removed'])
    .filter(([, state]) => state !== 'removed'),
);
const expectedFuses = { RunAsNode: 'on', EnableNodeOptionsEnvironmentVariable: 'off', EnableNodeCliInspectArguments: 'off', OnlyLoadAppFromAsar: 'on', EnableEmbeddedAsarIntegrityValidation: 'on', GrantFileProtocolExtraPrivileges: 'off' };
for (const [name, state] of Object.entries(expectedFuses)) if (fuses[name] !== state) fail('fuse ' + name + ' is ' + fuses[name] + ', expected ' + state);

// What EmbeddedAsarIntegrityValidation checks at start: the header's SHA-256 against
// Info.plist (Windows: the "Integrity" resource of the executable), then every file read
// against the block hashes in the header.
const rawHeader = asar.getRawHeader(join(resources, 'app.asar'));
const headerHash = sha256(rawHeader.headerString);
let archives;
if (windows) {
  const program = readFileSync(executable);
  if (!program.includes(headerHash)) fail('JFox.exe does not carry the hash of the app.asar header');
  archives = 1;
} else {
  const plist = run('plutil', ['-convert', 'json', '-o', '-', join(builtApp, 'Contents/Info.plist')], { capture: true }).stdout;
  const info = JSON.parse(plist);
  if (!info.ElectronAsarIntegrity?.['Resources/app.asar']?.hash) fail('Info.plist has no ElectronAsarIntegrity for app.asar');
  const iconFile = typeof info.CFBundleIconFile === 'string' && info.CFBundleIconFile ? (info.CFBundleIconFile.endsWith('.icns') ? info.CFBundleIconFile : info.CFBundleIconFile + '.icns') : '';
  if (!iconFile || !existsSync(join(resources, iconFile))) fail('Info.plist CFBundleIconFile is missing from Contents/Resources: ' + (info.CFBundleIconFile ?? '(none)'));
  if (headerHash !== info.ElectronAsarIntegrity['Resources/app.asar'].hash) fail('the ASAR integrity hash in Info.plist is not the hash of the app.asar header');
  archives = Object.keys(info.ElectronAsarIntegrity).length;
}
let asarEntries = 0;
let withoutBlocks = 0;
const countBlocks = (node) => {
  for (const entry of Object.values(node.files ?? {})) {
    if (entry.files) countBlocks(entry);
    else if (!entry.link) {
      asarEntries++;
      if (!entry.integrity?.blocks?.length) withoutBlocks++;
    }
  }
};
countBlocks(rawHeader.header);
if (withoutBlocks) fail(withoutBlocks + ' of ' + asarEntries + ' files in app.asar have no block hashes');
const otherArchives = readdirSync(resources).filter((name) => name.endsWith('.asar') && name !== 'app.asar');
if (otherArchives.length || archives !== 1) fail('other archives beside app.asar: ' + otherArchives.join(', '));

let signatureText = '';
if (!windows) {
  const signature = run('codesign', ['-dv', builtApp], { capture: true, allowFailure: true });
  signatureText = (signature.stderr + signature.stdout).trim();
  const verified = run('codesign', ['--verify', '--deep', '--strict', builtApp], { capture: true, allowFailure: true });
  if (verified.status !== 0) fail('the ad-hoc signature does not verify: ' + verified.stderr);
  if (!/Signature=adhoc/.test(signatureText)) fail('expected an ad-hoc signature only: ' + signatureText);
  if (/Authority=/.test(signatureText)) fail('the app carries a certificate signature');
  if (/flags=.*runtime/.test(signatureText)) fail('the hardened runtime is on');
}
say('built app: ' + (windows ? 'not signed' : 'ad-hoc signature only (no certificate), hardened runtime off') + ', fuses ' + JSON.stringify(fuses));

// ---------------------------------------------------------------- 5. what is downloaded

/** The one file people download: the disk image, or the installer electron-builder made. */
let dmg;
if (windows) {
  dmg = join(out, installerName);
  if (!existsSync(dmg)) fail('electron-builder produced no ' + installerName);
} else if (makeDmg) {
  const dmgRoot = join(work, 'dmg-root');
  mkdirSync(dmgRoot, { recursive: true });
  run('rsync', ['-a', builtApp, dmgRoot + '/']);
  symlinkSync('/Applications', join(dmgRoot, 'Applications'));
  dmg = join(out, 'JFox-' + versions.app + '-arm64.dmg');
  say('disk image (hdiutil, UDZO)');
  run('hdiutil', ['create', '-volname', 'JFox', '-srcfolder', dmgRoot, '-fs', 'HFS+', '-format', 'UDZO', '-ov', '-quiet', dmg]);
  run('hdiutil', ['verify', '-quiet', dmg]);
}

// ---------------------------------------------------------------- 6. into desktop/release

mkdirSync(releaseDir, { recursive: true });
const appFolder = windows ? 'win-x64' : 'mac-arm64';
rmSync(join(releaseDir, appFolder), { recursive: true, force: true, maxRetries: 3 });
if (windows) cpSync(builtApp, join(releaseDir, appFolder), { recursive: true });
else {
  mkdirSync(join(releaseDir, appFolder), { recursive: true });
  run('rsync', ['-a', builtApp, join(releaseDir, appFolder) + '/']);
}
const download = dmg && basename(dmg);
let dmgBytes;
if (dmg) {
  for (const name of readdirSync(releaseDir)) if ((windows ? /^JFox-.*-setup\.exe$/ : /^JFox-.*\.dmg$/).test(name)) rmSync(join(releaseDir, name), { force: true });
  cpSync(dmg, join(releaseDir, download));
  dmgBytes = statSync(dmg).size;
}

const appBytes = treeBytes(builtApp);
const buildInfo = {
  builtAt: new Date().toISOString(),
  commit,
  versions: { ...versions, chromium: '156.0.8078.129', node: '24.23.0' },
  target: windows ? 'Windows 10+, x64, unsigned' : 'macOS 13+, arm64, unsigned (ad-hoc signature only), not notarised, hardened runtime off',
  app: windows ? 'release/win-x64/JFox.exe' : 'release/mac-arm64/JFox.app',
  dmg: dmg ? 'release/' + download : null,
  sizes: {
    appMB: megabytes(appBytes),
    appAsarMB: megabytes(statSync(join(resources, 'app.asar')).size),
    runnerMB: megabytes(treeBytes(join(resources, 'runner'))),
    uiMB: megabytes(treeBytes(uiBuild)),
    dmgMB: dmgBytes ? megabytes(dmgBytes) : null,
  },
  fuses,
  asar: { files: asarEntries, integrity: 'SHA256 header hash in ' + (windows ? 'JFox.exe' : 'Info.plist') + ', block hashes for every file', tracedImports: tracedFiles.length },
  npmPackages: [...closure.values()].sort(),
  runner: { files: shippedLock.checked, lock: sha256(readFileSync(lockFile)) },
  ui: { source: uiSource, script: uiScript, scriptSha256: uiScript ? sha256(readFileSync(join(uiBuild, uiScript))) : null },
  signature: signatureText.split('\n').filter((line) => /^(Identifier|Format|CodeDirectory|Signature|TeamIdentifier|Sealed Resources)/.test(line)),
};
writeFileSync(join(releaseDir, 'build-info.json'), JSON.stringify(buildInfo, null, 2) + '\n');
mkdirSync(logDir, { recursive: true });
writeFileSync(join(logDir, 'build-info.json'), JSON.stringify(buildInfo, null, 2) + '\n');

say('done: ' + buildInfo.app + ' (' + buildInfo.sizes.appMB + ' MB)' + (dmg ? ', ' + buildInfo.dmg + ' (' + buildInfo.sizes.dmgMB + ' MB)' : ''));
say('next: pnpm check:release');
