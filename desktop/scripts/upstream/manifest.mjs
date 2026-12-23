// What JFox takes from upstream, file by file. This list is the input of
// scripts/vendor-upstream.mjs; UPSTREAM.lock.json is its output.
//
// Statuses
//   unmodified  byte-identical to upstream at the pinned commit
//   patched     upstream plus one of the patches P1-P10 (scripts/upstream/patches.mjs)
//   stub        written by JFox, kept under upstream's path and export names so that
//               vendored files import it unchanged; the upstream file is NOT carried over
//
// Paths: an upstream path "clients/web/<x>" is written to "backend/<x>".
// The two exceptions are listed with an explicit `local`.

export const UPSTREAM = Object.freeze({
  name: 'Hentai-Park',
  repository: 'https://github.com/twobirdsfly/Hentai-Park',
  commit: '5b382d354ecf5914ed7a91d0aef20a9273cc027d',
  license: 'AGPL-3.0-only',
  /** Durable bare copy, relative to desktop/. Ignored by git. */
  bareCopy: '.upstream/Hentai-Park.git',
  /**
   * The app version plugins are checked against (manifest.minAppVersion).
   * Upstream computes it from pubspec.yaml (clients/web/scripts/shared-assets.mjs
   * pluginAppVersion); SourceHost falls back to 0.14.8 when it is not passed
   * (clients/web/packages/source-host/src/index.ts, constructor). JFox passes it
   * explicitly, so it is pinned here and checked against pubspec.yaml on every run.
   */
  pluginCompatVersion: '0.16.1',
  pluginCompatSource: 'pubspec.yaml',
  /** Plugin contract version (assets/runtime/park_runtime.js API_VERSION). */
  pluginApiVersion: 2,
});

const WEB = 'clients/web/';

const unmodified = (directory, names) => names.map((name) => ({ upstream: WEB + directory + name, status: 'unmodified' }));
const stub = (directory, names, replaces) => names.map((name) => ({ upstream: WEB + directory + name, status: 'stub', note: replaces }));
const patched = (path, patch) => ({ upstream: WEB + path, status: 'patched', patch });

export const FILES = [
  // The licence text itself, taken from upstream so it cannot drift from what the code was released under.
  { upstream: 'LICENSE', local: 'LICENSE', status: 'unmodified' },

  // Shared TypeScript settings and the polyfill build step.
  { upstream: WEB + 'tsconfig.base.json', status: 'unmodified' },
  { upstream: WEB + 'tsconfig.json', status: 'stub', note: 'solution file listing only the seven vendored projects (upstream also lists web, task-worker, design-system)' },
  { upstream: WEB + 'scripts/build-polyfills.mjs', status: 'unmodified' },

  // The shared plugin SDK. Upstream keeps it at the repository root and copies it to
  // clients/web/assets/runtime at build time (scripts/shared-assets.mjs); the runner
  // expects it there (apps/source-runner/src/index.ts, runtimePath).
  { upstream: 'assets/runtime/park_runtime.js', local: 'backend/assets/runtime/park_runtime.js', status: 'unmodified' },

  // packages/source-contract: manifest types, validation, error mapping.
  ...unmodified('packages/source-contract/', [
    'package.json',
    'tsconfig.json',
    'schema/manifest.schema.json',
    'src/diagnostics.ts',
    'src/index.ts',
    'src/public-contract.ts',
    'src/types.ts',
    'src/validation.ts',
  ]),

  // packages/source-runtime: manifest normalisation used by the runner.
  ...unmodified('packages/source-runtime/', ['package.json', 'tsconfig.json', 'src/index.ts']),

  // packages/source-host: registry, install journal, runner pool, pinned network broker.
  ...unmodified('packages/source-host/', [
    'package.json',
    'tsconfig.json',
    'src/challenge.ts',
    'src/chat-network.ts',
    'src/hls-envelope.ts',
    'src/image.ts',
    'src/native-cookie-backup.ts',
    'src/private-state.ts',
    'src/proxy.ts',
    'src/stream.ts',
    'src/transport-policy.ts',
    'src/user-agent.ts',
  ]),
  patched('packages/source-host/src/index.ts', 'P1'),

  // packages/domain-model: identity keys, block rules, preferences.
  ...unmodified('packages/domain-model/', [
    'package.json',
    'tsconfig.json',
    'src/block-presets.ts',
    'src/block-rules.ts',
    'src/block-vocabulary.json',
    'src/entities.ts',
    'src/errors.ts',
    'src/events.ts',
    'src/identity.ts',
    'src/index.ts',
    'src/preferences.ts',
    'src/state-machine.ts',
  ]),
  patched('packages/domain-model/src/public-contract.ts', 'P8'),

  // apps/source-runner: the sandboxed plugin process (QuickJS-WASM, JSON-RPC over stdio).
  ...unmodified('apps/source-runner/', ['package.json', 'tsconfig.json', 'src/crypto.ts', 'src/index.ts']),

  // apps/browser-worker: only the request executor, the interception logic and the
  // pinning tunnel are upstream's. Everything that drove a page is replaced.
  { upstream: WEB + 'apps/browser-worker/package.json', status: 'stub', note: 'same package name and exports; no playwright dependency' },
  ...unmodified('apps/browser-worker/', ['tsconfig.json']),
  patched('apps/browser-worker/src/browser-tunnel.ts', 'P2'),
  patched('apps/browser-worker/src/interception.ts', 'P3'),
  patched('apps/browser-worker/src/network-executor.ts', 'P4'),
  ...stub('apps/browser-worker/', ['src/index.ts'], 'package entry; type-only declarations for the names vendored files import (no BrowserWorker, BrowserSession or playwrightFactory)'),
  ...stub('apps/browser-worker/', ['src/guarded-context.ts'], 'same export names; Electron implementation via partition pool, protocol session and visible window (no Playwright launch, no stealth script or arguments)'),
  ...stub('apps/browser-worker/', ['src/challenge.ts'], 'same export names; upstream waited for challenges and clicked them, JFox classifies once (rules H2 and H3)'),
  ...stub('apps/browser-worker/', ['src/confirmation.ts'], 'same export names; upstream clicked and filled age gates, JFox only reads (read-only confirmState probe); browserOperationError is kept'),
  ...stub('apps/browser-worker/', ['src/user-agent.ts'], 'same export name; built from process.versions.chrome instead of Playwright metadata'),

  // apps/api: buildApp, catalog, media proxy, sessions, database, source management.
  ...unmodified('apps/api/', [
    'package.json',
    'tsconfig.json',
    'src/album-resource.ts',
    'src/album.ts',
    'src/article.ts',
    'src/catalog-filters.ts',
    'src/content-model.ts',
    'src/content-routes.ts',
    'src/data-key.ts',
    'src/database.ts',
    'src/diagnostics-log.ts',
    'src/event-stream.ts',
    'src/hls-resource.ts',
    'src/media-options.ts',
    'src/media.ts',
    'src/session.ts',
    'src/shared-requests.ts',
    'src/source-management.ts',
    'src/web-player.ts',
  ]),
  patched('apps/api/src/source-packages.ts', 'P9'),
  patched('apps/api/src/source-login.ts', 'P5'),
  patched('apps/api/src/source-operations.ts', 'P6'),
  patched('apps/api/src/index.ts', 'P7'),
  patched('apps/api/src/catalog.ts', 'P10'),
  // Ten out-of-scope modules that apps/api/src/index.ts imports. Each stub keeps
  // exactly the export names and call shapes index.ts uses and does nothing else.
  ...stub(
    'apps/api/',
    [
      'src/author-playlists.ts',
      'src/backup-encryption.ts',
      'src/backup.ts',
      'src/daemon.ts',
      'src/data-service.ts',
      'src/live-chat.ts',
      'src/maintenance.ts',
      'src/reverse-history.ts',
      'src/special-content.ts',
      'src/translation-routes.ts',
    ],
    'out of scope for JFox; registers no routes and does no work',
  ),
];

/**
 * Files JFox adds inside the vendored tree that have no upstream counterpart.
 * vendor:verify rejects any other file under backend/, so a new one must be listed here.
 */
export const JFOX_FILES = [
  { local: 'backend/apps/browser-worker/src/page-shim.ts', note: 'the page surface vendored code may call; it has no input, keyboard, mouse or screenshot member' },
  {
    local: 'backend/apps/browser-worker/src/probes.ts',
    note: "the only functions that may run in a page; their first six bodies are upstream's in-page code from network-executor.ts and source-login.ts, moved here verbatim by P4 and P5 and used under the same licence, plus read-only locatorCount and confirmState",
  },
  { local: 'backend/apps/browser-worker/src/electron-bridge.ts', note: 'runtime bridge for Electron primitives so browser-worker keeps no static electron import' },
  { local: 'backend/apps/browser-worker/src/partition-pool.ts', note: 'pool of 16 in-memory Electron partitions wiped on every release' },
  { local: 'backend/apps/browser-worker/src/protocol-session.ts', note: 'CDP protocol session adapter over the DevTools protocol with strict method allow-list' },
  { local: 'backend/apps/browser-worker/src/page-impl.ts', note: 'Electron WebContents implementation of page-shim Page enforcing probes.ts and rule H4' },
  { local: 'backend/apps/browser-worker/src/visible-window.ts', note: 'visible BaseWindow with toolbar and login popups for human-only verification and sign-in (M7)' },
  { local: 'backend/apps/browser-worker/src/policy-executor.ts', note: 'wraps BrowserNetworkExecutor with JFox hiddenPagePolicy (declared, after-human, fallback)' },
];

/**
 * Upstream files that must never appear in the tree, with the reason.
 * vendor:verify fails if one of these paths exists under backend/.
 */
export const NOT_CARRIED_OVER = [
  { upstream: WEB + 'apps/browser-worker/src/challenge-input.ts', reason: 'automates verification: synthetic mouse input on the challenge frame' },
  { upstream: WEB + 'apps/browser-worker/src/resource-fetch.ts', reason: 'used only by translation; depends on the Playwright context' },
  { upstream: WEB + 'apps/task-worker/src/index.ts', reason: 'downloads and subscriptions are out of scope' },
  { upstream: WEB + 'apps/api/src/web-volume.ts', reason: 'imports backup.js and tavern-connections.js; its order of key load, database open and private-state migration is adapted in packages/core/src/prepare-volume.ts' },
  { upstream: WEB + 'scripts/runtime.mjs', reason: 'Playwright bootstrap, bundled plugins and task worker; the parts JFox needs are adapted in packages/core/src/index.ts' },
  { upstream: WEB + 'scripts/source-index.mjs', reason: 'official plugin index; a fresh JFox install lists zero sources' },
];

/** Build order, as upstream's scripts/build.mjs (minus design-system, task-worker and web). */
export const PROJECTS = [
  'packages/source-contract',
  'packages/domain-model',
  'packages/source-runtime',
  'packages/source-host',
  'apps/browser-worker',
  'apps/source-runner',
  'apps/api',
];

export function localPath(entry) {
  if (entry.local) return entry.local;
  if (!entry.upstream.startsWith(WEB)) throw new Error('no local path rule for ' + entry.upstream);
  return 'backend/' + entry.upstream.slice(WEB.length);
}
