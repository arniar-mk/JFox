# JFox desktop

The Electron shell of JFox and the backend it hosts. The backend is the Web backend of the
upstream project (see `NOTICE`), vendored at one pinned commit, with ten small patches
and a set of stubs. Upstream's Playwright browser worker is not used; its place is taken by
a package built on Electron's own Chromium (milestone M6).

Licence: AGPL-3.0-only (`LICENSE`). What comes from where: `NOTICE` and `UPSTREAM.lock.json`.

This folder is its own pnpm workspace. It shares nothing with the workspace at the
repository root (`apps/ui`, `packages/*`): **never run `pnpm install` at the
repository root from here, and never edit those folders from here.**

## Layout

```
desktop/
  package.json, pnpm-workspace.yaml, .npmrc   the workspace; every dependency pinned to an exact version
  tsconfig.base.json                          base for JFox-written TypeScript (apps/, packages/, tools/)
  LICENSE, NOTICE, UPSTREAM.lock.json         licence, attribution, per-file SHA-256 record
  backend/                                    the vendored tree, in the layout of upstream's clients/web
    packages/{source-contract,source-runtime,source-host,domain-model}
    apps/{source-runner,browser-worker,api}
    assets/runtime/park_runtime.js            the plugin SDK (byte-identical); polyfills.js is built next to it
    scripts/build-polyfills.mjs               upstream's polyfill build step
  scripts/
    vendor-upstream.mjs                       vendoring pipeline (write, --verify, --diff)
    upstream/manifest.mjs                     the list: every file, its status, what must not be carried over
    upstream/patches.mjs                      patches P1-P10
    upstream-drift.mjs                        what upstream changed since the pin
    build-backend.mjs                         per-package tsc build, polyfills, package links, runner closure
    lint-policy.mjs                           fails on automation and anti-detection code
    check-runner.mjs                          starts the plugin runner under Electron-as-Node
    electron-node.mjs                         runs a script on Electron's own Node; nothing it starts outlives it
    lib/process-tree.mjs                      process groups: stop signals passed on, the whole tree stopped at exit
    build-packages.mjs                        tsc build of JFox's own packages (packages/*, apps/*)
    build-release.mjs, check-release.mjs      the unsigned macOS app (M11) and its check against the built app
  test/                                       node:test suites and the trivial plugin fixture
  .upstream/                                  bare copy of upstream (ignored by git)
  packages/core/                              the headless core: the vendored backend wired together, no browser (M3, M4)
  tools/mock-source/                          the local mock source every test talks to (M2)
  tools/owner-probe/                          standalone tool for the owner's own checks
  app/                                        the Electron shell: main process, preload, debug page, in-app tests (M5)
    src/                                      main process (TypeScript, built to app/dist)
    preload/ui-preload.cjs                    the UI window's preload: window.jfoxDesktop
    static/                                   placeholder page, developer debug page (static/debug/)
    scripts/dev.mjs, scripts/test.mjs         `pnpm app:dev` and `pnpm test:app`
    test/in-app/                              node:test suites that run inside the app's main process
    RUNNER.lock.json                          SHA-256 of every file of the plugin runner's closure
  release/                                    build output of `pnpm release:mac` (ignored by git except README.zh-CN.md, the owner's guide)
```

File statuses in `UPSTREAM.lock.json`: `unmodified` (byte-identical to upstream),
`patched` (upstream plus one of P1-P10; the file ends with a comment naming the patch),
`stub` (written by JFox under upstream's path and export names; the upstream file is not
carried over).

## Commands

Run them in `desktop/`.

| Command | What it does |
| --- | --- |
| `pnpm install` | Installs the pinned packages, fetches the Electron binary, re-creates the package links. |
| `pnpm vendor` | Reads every listed file from upstream at the pin with `git show`, applies P1-P10, writes `backend/`, `UPSTREAM.lock.json` and `NOTICE`. Needs the bare copy; create it once with `node scripts/vendor-upstream.mjs --source <path to a clone of upstream>` (the clone is only read). |
| `pnpm vendor:verify` | Recomputes every hash against the bare copy (unmodified = upstream, patched = upstream + patch, stub differs from the file it replaces), rejects unlisted files under `backend/`, prints lines and bytes per patch. Changes nothing. |
| `pnpm vendor:diff [P5]` | Prints the patches as unified diffs. |
| `pnpm vendor:drift [--to <commit>] [--fetch <clone or URL>]` | Lists upstream changes to vendored and replaced files between the pin and a newer commit: commits, lines, bytes, and whether each patch still applies. Without `--to` it compares with `main` of the bare copy, which is the pin until `--fetch` brings newer commits in. |
| `pnpm build:backend` | Builds `polyfills.js`, then runs `tsc -b <project> --noEmit false --force` per package in upstream's order, writes the package links and the runner closure. |
| `pnpm typecheck` | The same with `--emitDeclarationOnly`, as upstream's `typecheck`. |
| `pnpm lint` | Policy lint (see the rules below). |
| `pnpm test` | Unit tests of the patch engine, the lint, the patches' effect, the stubs and the type-level consumer fixture. Needs a build. |
| `pnpm test:electron` | The same suite on the Node inside the pinned Electron (`ELECTRON_RUN_AS_NODE=1`), the Node the backend will run on. |
| `pnpm electron-node <script> [args]` | Runs any script on that Node. No window is opened. The Electron child runs in a process group of its own: SIGINT, SIGTERM and SIGHUP sent to the wrapper (by a terminal, pnpm, CI or a harness that knows only its pid) are passed on once, whatever still runs 10 s later (`$JFOX_STOP_GRACE_MS`) is killed, and when the script has ended anything it left behind is stopped and named; a script that exits 0 but left a process behind ends with 1. The exit code is the script's, or 128 + the signal number. |
| `pnpm check:runner` | Starts upstream's plugin runner from the Electron binary running as Node and inspects `test/fixtures/trivial-plugin.js`. Opens no window. |
| `pnpm build:packages` | Builds JFox's own TypeScript packages with tsc (`packages/core/src` to `dist`). Needs `pnpm build:backend` first. `pnpm typecheck:packages` checks without writing. |
| `pnpm build:shared` | Bundles the repository's `@jfox/codes`, `@jfox/names` and `@jfox/subtitle-core` for the backend into `app/shared/` (esbuild, declarations beside them, the SHA-256 of each bundle). `pnpm verify`, `pnpm test:app` and `pnpm release:mac` run it themselves. |
| `pnpm contract:snapshot`, `pnpm check:contract` | Regenerate, or compare byte for byte, the declarations of the UI's contract in `app/src/contract/ui` (the client package's tool, `scripts/contract-snapshot.mjs`). A changed UI type fails the check. |
| `pnpm test:jfox` | The tests of JFox's own routes and title service (milestone M8) against the mock source, on Electron's Node; scoped like `test:core`. See "JFox's own routes" below. |
| `pnpm test:conformance` | The client package's Api conformance suite on `HttpApi` against the backend and the mock (`app/test/conformance/run.mjs`). |
| `pnpm test:core` | The headless core's tests (milestones M3 and M4: sources, then reader, media tokens and the media proxy) against the local mock source, on the system Node. "Nothing left behind" is checked for this run only: own mock work directory, own process group (see `packages/core/README.md`). |
| `pnpm test:core:electron` | The same on the Node inside the pinned Electron. This is the run that counts. |
| `pnpm core:dev --mock` | Starts the headless core by hand on a loopback port, with the mock source as its only reachable network. Ctrl-C stops it. A developer tool: no UI, no gate. With `--play` it also installs the mock plugin into a throw-away data directory and prints addresses and `ffplay` commands for the mock's test clip through the media proxy. |
| `pnpm test:mock`, `pnpm test:mock:electron` | The mock source kit's own tests, including the checks against upstream's code, on the system Node and on Electron's Node. Leftover checks are scoped to the run, as for `test:core`. |
| `pnpm app:dev` | Starts the desktop app (Electron, the UI window) on a fresh, empty data directory that is removed at exit. Builds what is missing first. See "The desktop app" below. |
| `pnpm app:dev --mock` | The same, plus the local mock source as the only network sources can reach, and the developer debug page open. |
| `pnpm test:app [--soak <s>] [--only shell,window,debug-page,m8,soak]` | Milestones M5 and M8 in the real Electron app: gate, Host check, allow-list, lock, CSP, hook order, runner lock, debug page against the mock, window buttons and drag regions, screenshots, HLS soak, and M8 end to end on the real backend. About 6 minutes with the 120 s soak. |
| `pnpm build:app` | tsc build of the shell (`app/src` to `app/dist`). `pnpm app:dev` and `pnpm test:app` build it themselves. |
| `pnpm runner:lock`, `pnpm check:runner-lock` | Record the plugin runner's closure in `app/RUNNER.lock.json` (after you have checked a new `build:backend`), or compare it without writing. |
| `pnpm release:mac [--no-dmg] [--ui-from-dist] [--keep-work]` | The unsigned macOS arm64 app: `release/mac-arm64/JFox.app`, `release/JFox-<version>-arm64.dmg`, `release/build-info.json`. See "The release build" below. |
| `pnpm check:release [--app <JFox.app>] [--idle <s>] [--keep]` | Starts the built app as the owner will (empty throw-away data directory) and checks window, UI build, local playback with subtitles, sockets, quit, leftovers; records size and idle memory. |
| `pnpm verify` | Everything above except `core:dev`, the `app` and `release` commands and the two `test:mock` runs, in order, ending with `test:jfox` and `test:conformance`. |

## Rules that bind everything in this folder

1. **No automation of human verification or anti-bot checks.** No synthetic input into
   third-party pages, no automatic clicking, no waiting-out of challenge pages, no automatic
   age-gate filling, no anti-detection or "stealth" patches, no spoofing of automation
   signals. Verification is completed by the user, by hand, in a visible window. Upstream
   code that does these things is not carried over and must not be re-created.
   `pnpm lint` (`scripts/lint-policy.mjs`) fails, in vendored and JFox code alike, on:
   - any import of Playwright or a similar library, an import whose module name is
     computed (an array joined, strings added), and such a library installed in any
     `node_modules` folder under `desktop/`;
   - `sendInputEvent`, `insertText`, `AutomationControlled`, `navigator.webdriver`,
     `clickChallengeCheckbox` and related names;
   - the DevTools protocol: every input method of its `Input` domain (dispatch, synthesize,
     touch emulation, IME), scripts added before the page's own
     (`Page.addScriptTo…OnNewDocument`, `add…InitScript`), identity overrides (user-agent
     metadata, automation override), navigator spoofing, and any use of the webContents
     debugger (milestone M6's interception module will need an `EXEMPT` entry with its
     reason);
   - input through the page's own DOM: element clicks, form submits, synthetic mouse, key,
     touch and input events (`new …Event`, `createEvent`, `dispatchEvent`), editing
     commands, scripts run with a fake user gesture, page-driver actions; and writes to
     form fields or focus where they are page script (in a string literal, or in the
     arguments of `evaluate`, `executeJavaScript` and the like, across lines).
   There is no in-file switch. Exceptions are listed in `EXEMPT` by path, rule and reason
   (five today: the owner probe's end-to-end test, which presses its own toolbar's
   buttons; the type-level fixture; the in-app test helper that runs scripts in JFox's
   own windows; `probes.ts`, the one place that brands probes; the release check, which
   presses two of JFox's own Play buttons in JFox's own window), and an entry that no
   longer suppresses anything fails the lint. `release/` is build output and not scanned,
   like `dist/` and `.tmp/`. The two inert vendored lines that merely name the
   library are listed by hash.

   The type system closes what a text scan cannot: `Page.evaluate` in the page shim
   (`backend/apps/browser-worker/src/page-shim.ts`) accepts only a `ReadOnlyProbe`, and
   only `probes.ts` can make one. It holds six read-only functions - upstream's in-page
   code, moved there verbatim by patches P4 and P5 - and `probeSource()` gives the M6
   page implementation the code to send and refuses any other function at run time.
   `test/fixtures/consumer/consumer.ts` pins that a click, a focus-and-type, a synthetic
   event or any other function of one's own does not compile as a page script.
2. **No real sites.** Tests talk only to the local mock source this project writes, which
   serves self-made media. No real plugin is downloaded, written or shipped; a fresh
   install lists zero sources.
3. **No privileged operations**: no sudo, no changes to system network settings, the hosts
   file, the system keychain or loopback aliases. The plan's privileged direct route
   ("route D") is out of scope for now; only the proxy route ("route P") is used.
4. Do not touch Docker, Colima or port 8787. Choose ports dynamically.
5. Packages: mainstream only, exact versions, installed inside `desktop/`. Nothing global.
6. Test content is harmless and fictional (colour bars, beeps, invented titles).
7. Windows opened by tests must not take focus needlessly and must be closed; leave no
   process running.

## Working with the vendored tree

- Do not edit `unmodified` or `patched` files by hand: `pnpm vendor:verify` will fail.
  Change the patch in `scripts/upstream/patches.mjs` and run `pnpm vendor`.
- Stubs and other JFox-written files under `backend/` are edited in place. After editing
  one, run `pnpm vendor` to re-record its hash. A new file under `backend/` must be added
  to `JFOX_FILES` in `scripts/upstream/manifest.mjs`, or the verification rejects it.
- The plugin compatibility version (0.16.1 at this pin) is recorded in the lock. Pass it
  explicitly to `new SourceHost(runnerPath, appVersion, options)`; the built-in default is
  older and refuses current plugins.
- Inside Electron, call `configureRunnerProcess({ env: { ELECTRON_RUN_AS_NODE: '1' } })`
  (patch P1) before the first plugin call, or the runner child starts a second application.
  See `scripts/lib/runner-probe.mjs`.
- Bumping the pin: run `pnpm vendor:drift --fetch <clone> --to <commit>`, review, change
  `commit` in `manifest.mjs`, run `pnpm vendor` (a patch whose surroundings changed stops
  with the hash of the changed span), then `pnpm verify`.

## The headless core

`packages/core` is the adaptation of upstream's start script: it builds the plugin host
(compatibility version 0.16.1), registry, journal, database, volume key, source
operations with no bundled packages, the catalog and upstream's `buildApp`, with no
browser. `createCore({ dataDir, keyDir, network })` returns the Fastify app and the parts;
`packages/core/README.md` has the settings, the on-disk layout, the tests and the places
where upstream's code differs from the plan. Other code imports it by relative path
(`packages/core/dist/index.js`).

- A fresh data directory lists zero sources. Starting the core sends no request.
- Upstream's official plugin index is closed inside the core, and its addresses are not
  in the vendored files (patch P8 empties `officialRepositories`, P9 makes
  `officialAsset()` recognise nothing; `test/backend.test.mjs` checks that no file under
  `backend/`, built output and runner closure included, names the host).
- The core takes nothing from the environment (no `HTTPS_PROXY`, no `DATA_DIR`).
- One odd entry does not cost a list. Upstream's catalogue reads what a source answers
  strictly: a line break in one title ends the whole answer. `src/answers.ts` puts every
  answer in order before that: line breaks and tabs become a space, what is too long is cut,
  what cannot be read is left out, a field of its entry or an entry of its list. Only an
  answer of which nothing can be read is an error.
- One damaged file of a source does not keep JFox from starting. A plugin file that is
  missing or altered never runs: `src/plugin-files.ts` puts a script that registers nothing in
  its place, Sources shows the source as out of date, and checking for updates installs it
  again. Cookies and settings of a source that cannot be read are set aside
  (`<source>.json.damaged`), and the source starts afresh.
- It is not the app: the gate cookie, exact-Host check, route allow-list and CSP
  override belong to the shell (M5).
- Playback (M4) is upstream's unmodified media module behind upstream's routes: reader,
  media-choices, `POST /api/v1/media/tokens`, renew, and `GET`/`HEAD /api/v1/media/:token`
  for MP4 with Range and for HLS with rewritten playlists. `core.media` is the one
  `MediaProxy`. The proxy does **not** refresh an expired origin address by itself; a new
  token for the same authorisation does. `packages/core/README.md`, section "Media", has
  the calls, the answers a player must expect and the refresh procedure.

## The desktop app (milestone M5)

`app/` is the Electron main process. It boots the headless core, serves the UI build of
`apps/ui` (the UI team's folder, read only from here) on the loopback application, and
opens the UI window. Plan: milestone M5 of
`research-2026-12-13/w5-electron-backend/plan_revised.md`.

### Start it

```sh
pnpm app:dev            # a first launch: fresh, empty data directory, zero sources, the UI in the window
pnpm app:dev --mock     # the same, plus the mock source and the developer debug page to try the whole flow
```

Ctrl-C in the terminal, or quitting the app, stops everything it started (server, plugin
runners, mock) and removes the fresh data directory. Options: `--keep` (keep the data in
`<system temp>/jfox-app-dev`), `--user-data <dir>`, `--debug-page`, `--proxy <url>`
(source requests through an HTTP proxy, for this run), `--no-build`, `--background`
(windows stay hidden; for scripted smoke checks). `--mock` always uses a fresh directory.

Before starting, `app:dev` builds what is missing: the vendored backend
(`pnpm build:backend`), the core, the shell (tsc, every time, about a second), the runner
lock (first time only, see below) and the UI build: when `apps/ui/dist` does not exist it
runs `pnpm build` at the repository root, which writes only `apps/ui/dist`. If that fails
the window shows a placeholder page. A newer UI build is picked up by reloading the window
(Develop > Reload Interface): nothing is cached.

### What the main process does

At start, each step must pass before the next one runs:

1. **Runner lock.** The plugin runner's closure (`backend/apps/source-runner/{dist,node_modules,package.json}`,
   `backend/assets/runtime/{park_runtime.js,polyfills.js}`, 129 files) must equal
   `app/RUNNER.lock.json`; a changed, missing or added file stops startup with
   `RUNNER_LOCK_MISMATCH`. The lock is build output: after a `pnpm build:backend` that
   changes the closure on purpose, check the change and run `pnpm runner:lock`.
2. **Self-tests**: node:sqlite opens a WAL database (FTS5 trigram reported); this very
   binary runs as Node with `--permission` enforced (a read outside the allow-list fails)
   and starts upstream's sandboxed runner, which inspects a self-test plugin (never
   installed; it needs compatibility 0.16.1).
3. **Port.** Chosen once from 49152-65535 and kept in `<userData>/config.json`, because the
   UI's local store belongs to the origin `http://127.0.0.1:<port>`. When another program has
   it at a later start, or the system has reserved it (Windows reserves blocks of ports, other
   ones at each start), JFox moves to a free one and keeps that. The library is in
   `jfox.sqlite` too, and the window takes it from there; the player's volume starts anew. A
   window that has not shared its library yet (the first start of a version that does) would
   come up empty: there the start stops with `PORT_IN_USE`. 8787 is never used.
4. **Core** with the shell's hooks in front of upstream's (patch P7), listening on
   127.0.0.1 only:
   - J1 gate, every path, static files included: the `Host` header must be exactly
     `127.0.0.1:<port>` and the per-launch cookie `jfox_gate` must match, else 401.
     The cookie (HttpOnly, SameSite=Strict, a session cookie) is written into the UI
     partition before the first load; no other program has it.
   - J2 route allow-list (`app/src/routes.ts`): 5 upstream routes the window may call in
     every build (the session and the media addresses), upstream's 15 source routes on top
     in a development build with the debug page (internal in a packaged build, where the
     window manages sources through JFox's routes), 9 that only in-process calls with a
     per-launch header reach, and JFox's own routes under `/api/v1/jfox/`. Everything else
     answers 404 (Fastify reports about 200 routes).
   - J4 app lock: while the lock is on, every outside route under `/api/v1/` answers 423
     `LOCKED`, except the media addresses, the session, the catalogue, the lock routes and
     the event stream. In-process calls and static files pass.
   - All three answer directly, so a refused request never reaches upstream's session hook
     and never gets a session.
   - J3 CSP: upstream's policy without `https:` in `img-src` and with `worker-src 'self'`.
5. **Key self-test**: the 32-byte volume key, outside the data directory, opens the volume.
6. **UI window** on partition `persist:jfox-ui`: sandbox and context isolation on, no Node,
   black background, minimum 960 x 600 (the UI switches to its phone layout below 860 px).
   On macOS the title bar is hidden ('hiddenInset') and the window buttons are placed at
   (23, 23), inside the 96 x 60 px corner the UI keeps free at the top left (measured in the
   app with the Window Controls Overlay API, which `titleBarOverlay` switches on). On Windows
   it is hidden too, and the system draws its three buttons over the 138 x 40 px corner the UI
   keeps free at the top right; there is no menu bar. Size, position, maximised and full
   screen are kept in `<userData>/window-state.json`; a position on no connected display
   is dropped, and no size, the first one (1440 x 900) included, is larger than the screen.
   Navigation stays on the app's origin; new windows, `<webview>` and every
   permission request except fullscreen are refused.

When a step fails, a box says why and JFox ends (`src/startup-error.ts`). A damaged file
(`config.json`, `jfox.sqlite`, the volume's key, database and lists of sources) is named there
with its folder and with what can be done about it; JFox itself neither replaces nor removes it.

The preload exposes `window.jfoxDesktop = { shell: 'electron', platform, version }`, a
frozen object of three strings and nothing else: no function, no IPC channel. The plan's
`onVerificationDone` arrives with the verification windows (M7).

### The debug page

A plain developer page, not part of the product UI, in development builds only:
`http://127.0.0.1:<port>/__jfox/debug/` in a window of its own (Develop > Debug Page,
Cmd/Ctrl+Shift+D; `app:dev --mock` opens it at start). With the mock:

1. The repository field holds `https://repo.jfox-mock.test/index.json`: **List**, then
   **Preview** next to `jfoxmock`: the exact bytes' SHA-256, the domains and the
   permissions. **Confirm install** sends the install with `confirmed: true` and the
   SHA-256 and versions the preview showed.
2. Sources: enable, disable, check update, uninstall.
3. Feed (with next page), search (one source or every enabled one), **Detail**.
4. **Streams** of a chapter, **Play**: HLS through hls.js (its worker is a file of the app's
   origin; the CSP refuses blob workers), MP4 in the video element, both through
   `/api/v1/media/<token>`. **Event loop** shows the main process's event-loop delay.

The page calls upstream's source routes directly and `/api/v1/jfox/debug/*` for the rest
(`app/src/debug-routes.ts`; they reach upstream's internal routes in-process). The
request log at the bottom shows status, error code, request id and verification id of
every call. A browser-mode source answers 422 `UNSUPPORTED` until the browser transport
exists (M6).

### JFox's own routes (milestone M8)

`app/src/jfox/` is the backend the UI's `HttpApi` talks to; the contract is
`docs/backend/M8-spec.md` and the types are the UI's own, through the generated snapshot in
`app/src/contract/` (`pnpm check:contract`). Every route lives under `/api/v1/jfox/`, is
registered after upstream's (patch P7, `extend`), has a body limit of 1 MiB and an audience
(`computer` for the ones that change what the app is), and reaches upstream only through
in-process calls with a declared budget (`ShellHooks.inner`); upstream's codes never pass
through, JFox answers with its own.

| Module | Routes | What |
| --- | --- | --- |
| `catalog.ts` | R1-R7, R3b-R3e, R4b, R6b | catalogue, features pool (deltas from the change log), vocabulary, the values of Find's filters, the directory of performers, the names that belong together (`/catalog/names`), the sources' latest (upstream discovery), a genre or a feed of all sources (whoever is slow is on the next page) and shelves, summaries, a title (live lookup of an unknown code, details of the sources that declare them, 25 s), more titles like one, search (the pages the sources keep of a person, series, director, studio or genre, or else one search for all its names; one for every other word; what was found is kept for 10 minutes, whichever name is asked for next; 30 s) |
| `streams.ts` | R8, R9 | upstream's media choices per playable work, and the stable play address `/api/v1/jfox/play/<streamId>`: 307 to a media token of the caller's session (renew, a new token on the same authorisation, fresh choices; single flight; a failed media address marks the stream stale) |
| `images.ts` | R10, R11 | covers (in-process `presentWork`, per session) and stills (one `content` answer per session and work) |
| `sources.ts`, `repositories.ts` | R12-R18 | sources mapped to the UI's `Source`, enable, one-probe check, verify (422 until M7), remove; repository inspection with previews (live candidates reused), install all or nothing (updates rolled back) |
| `routes.ts`, `lock.ts`, `events.ts` | R19-R24 | the app lock (scrypt, throttling that survives a restart) and the change events (server-sent events) |
| `update.ts` | R34-R36 | whether GitHub has a newer version (asked once a day unless switched off) |
| `../phone/`, `user-state.ts` | R37-R43 | phone access and what the user keeps, below |
| `titles.ts`, `store.ts`, `health.ts` | | `<userData>/jfox.sqlite`: the title index (codes from `@jfox/codes` as identity, superseded ids keep resolving), the change log, source health, the lock |
| `entities.ts` | | `<userData>/entities.json`: the names the sources use for one person, series, director, studio or genre, and the pages they keep for them |

One person may be `山田花子` at one source and `Hanako Yamada` at another; the same goes for
studios, series, directors and genres. Two names are one when a source shows both for one of
its pages or when two sources give them for the only person of one title (`entities.ts` says
where that is not enough); for genres the table of `@jfox/names` comes first. Every list has
each of them once, found by any of its names and shown by the one for the language of the
interface (`x-jfox-locale`), a well-known studio always by its usual spelling (`studios.ts`).
The vocabulary has every name and `/catalog/names` those that belong together; both are the
same in every language.

A change event says that something changed, not what; the UI asks for it again. Its topics are
`sources`, `subtitle-library`, `phone-access`, `app-lock`, `update`, `user-state` and `names`
(names turned out to belong together, or not to; one event for many).

`/__jfox/env.json` (`{"backend":"jfox","version":1}`) and the hls.js files are static files
of every build. `@jfox/codes`, `@jfox/names` and `@jfox/subtitle-core` come from
`app/shared/` (`pnpm build:shared`, git-ignored).

`pnpm test:jfox` runs `app/test/jfox/*.test.mjs` under Electron-as-Node: each file starts the
backend (`app/dist/backend.js`) with the mock source on route P (`harness.mjs`, whose
`startTestBackend()` the client package's conformance runner uses too), on a fresh data
directory, and checks the routes against the mock's own log: identity and the change log,
every search rule, streams and the play address (two-token rule, expiry recovery, single
flight), covers and stills per session, inspection and all-or-nothing install with rollback,
health from the mock's `challengeApi`, the lock and J4, events, bodies, the inner-call
budgets and the double pass through upstream's rate limiter.

### Phone access (milestone M10)

Off until switched on in 手机访问. Then `app/src/phone/listener.ts` listens on this computer's
address in the home network (never on all interfaces; port 8321-8340, kept from then on) and
passes on what a paired phone may ask for to the application on 127.0.0.1. The application
itself never listens anywhere else, and there is one of it, with one set of hooks.

| Check, in this order | Otherwise |
| --- | --- |
| the peer is in a private IPv4 network (`network.ts`) | the connection is closed |
| `Host` is exactly the address listened on (a web page that rebinds its name) | 403 |
| `Origin` of anything that changes something is that address | 403 |
| the `jfox_device` cookie is a paired device's (its SHA-256 is in the `device_keys` table) | the pairing page, or 401 with `x-jfox-unpaired` |
| the route is on the allow-list and not one of the `computer` audience | 404 |

- **Pairing**: the QR code holds the address and a 6-character code (one use, 10 minutes); the
  phone then waits until somebody at the computer presses 允许. 20 wrong codes a minute close
  pairing for that minute.
- **The same phone again**: 允许 is asked for once for each phone. A scanner opens the page in a
  view of its own, whose cookies go with it, and a Home Screen icon keeps its cookies apart
  from the browser's, so one phone may hold several tokens. Without one it is known by its
  sort (iPhone, Android ...) and the address it was last used from (30 days at most): it is let
  in with the code on the screen, or without a code for ten minutes after it was last let in
  at the computer, which is when the page moves from the scanner to the browser. The address
  alone lets nobody in after that: the router may have given it to another phone.
- **On the Home Screen**: both pages name a manifest and an icon (`app/static/pair/`), served to
  anyone, because a phone fetches them without its cookie. The start page opens without the
  browser's bars.
- **A phone never gets** the gate cookie, the per-launch secrets or its upstream session: the
  listener adds them on the way in and takes them off on the way out. The application learns
  which device asks from a header only the listener can write, and refuses the `computer`
  routes to it a second time.
- **Removing** a phone ends its open answers, its session and with it its media addresses.
- **The app lock** is one passcode, and locked or not is each device's own.
- **What the user keeps** (favourites, follows, progress, history) is one document in
  `jfox.sqlite`, written only over the revision it was made from; the UI merges
  (`apps/ui/src/state/userSync.ts`).
- It is plain HTTP: whoever can listen to the home network's traffic can read it. A computer
  that gets another address listens there within 5 seconds, and the phone has to scan again
  (a cookie belongs to an address). A sleeping computer answers nobody.

`pnpm test:jfox` covers all of it over a loopback address (`phone.test.mjs`).

### Tests: `pnpm test:app`

Everything runs in the real Electron app with hidden windows that never take focus (the
suites run inside the app's main process, `app/src/harness.ts`), against the mock source;
no real site is contacted. About 6 minutes; `--soak <s>` changes the soak's length
(0 skips it), `--only shell,window,debug-page,m8` picks suites (`debug` and `debug-page`
are one suite), `--no-launch-checks` skips part 2. With `m8` the UI is always rebuilt first.

| Suite | What it checks |
| --- | --- |
| `shell` | 401 without the gate cookie (and with a wrong one) on static and API paths, with no session cookie and none of upstream's onRequest hooks run; nine wrong `Host` values; the gate and allow-list are Fastify's first two onRequest hooks and the CSP hook the first onSend hook; every one of the 180 routes Fastify reports is on a list or answers 404; internal routes answer 404 without the per-launch header; the CSP on every kind of answer, and enforced in the window (a remote image and a blob worker are refused); 2,400 requests a minute to a JFox route with 3 inner calls succeed and request 2,401 gets 429; the bridge; static files, refused paths and the placeholder page without a UI build; the four self-tests. |
| `debug` | Every button's function of the debug page against the mock, from an empty list to HLS and MP4 playback, the browser-mode refusal and uninstall; nothing reached an undeclared host. |
| `window` | The window buttons inside the reserved corner; after installing the mock sources through JFox's routes, on `#/`, `#/title/MOCK-101`, `#/play/MOCK-101`, `#/play/local`: every control is `no-drag` and no drag region would take its clicks, in document order and in paint order (computed `-webkit-app-region` of the page; a control experiment shows the check finds a swallowed button), nothing under the window buttons, and a `capturePage` screenshot; minimum size; size and place remembered. |
| `soak` | 120 s of the mock HLS stream (looping, 720p) in the window with the main process's event-loop delay recorded. Gate: p99 under 50 ms, hls.js worker running, no decode error. |
| `m8` | Milestone M8 end to end on the real backend, the mock signing stream addresses for 40 s: Home and Sources with no source; the mock repository previewed (states, hosts, permissions), a browser plugin refused, `jfoxmock` and `jfoxmock-meta` installed, all through JFox's routes; the Sources screen follows enabling and disabling (events); `#/find?q=mock101` finds MOCK-101; its title page shows its name and four streams; HLS 720P plays through hls.js and seeks to 45 s, `?t=30` opens paused at 30 s, MP4 360p plays; the source switched off: its play address answers 409, the title and the player offer no stream, and on again they are back; a stream opened again after its signed addresses expired still plays (the play address asks the plugin for fresh ones); a browser-mode source (installed through the debug page, the one way a development build allows) reads 需要更新版本的 JFox; with the mock's `challengeApi` on, the Sources screen, the title, the player and Find say the source needs verification and offer no window, and once cleared and checked the title plays; 演示数据 on (its flag and a reload) shows the demo with its marker, off the backend again with the real profile untouched. Only navigation, reads of the page, scrolling, `video.play()` and `video.currentTime`; no click, no form (so the install dialog itself is not opened: its answer, R17, is checked over HTTP). The window is captured at every step into `desktop/.tmp/shots/m8/<nn>-<step>.png`. |
| launch checks | Two launches on one data directory keep the port and change the gate secret; a first launch lists zero sources; an intact copy of the runner closure starts, one changed or one added file stops startup with `RUNNER_LOCK_MISMATCH`; no process and no mock folder of the run is left. |

Output: `desktop/.tmp/shots/{home,title-MOCK-101,play-MOCK-101,play-local}.png`, the walk of
`m8` in `desktop/.tmp/shots/m8/`, and
`desktop/.tmp/m5/` (`soak.json`, `window-buttons.json`, `drag-<screen>.json`,
`launches.json`, `test-app.log`, and for a failed wait of `m8` a picture and the text of the
window, `m8-<wait>.png` and `.txt`). Results of 2026-12-14 on macOS 26, Apple silicon: all
48 in-app tests and 8 launch checks pass (M5); with M8, `--only shell,window,debug-page,m8`:
58 in-app tests and 8 launch checks; after the M8 integration, the whole run (`pnpm test:app`):
63 in-app tests (12 of them `m8`, about 90 s) and all 8 checks; in four soaks of 120 s the main process's
event-loop delay was p50 2.0-2.1 ms, p99 2.1-6.0 ms, max 7-27 ms, with about 3,015
frames decoded, 0 dropped, 0 corrupted, and the hls.js worker loaded from
`/__jfox/vendor/hls/hls.worker.js`.

### Not done yet

- The M3 and M4 suites of the core do not yet run against the running app. The harness
  offers `createCore` for it; `packages/core/test/helpers.mjs` does not use it yet.
- The screenshots are of the page only (`capturePage` does not include the window
  buttons, and taking a picture of the screen needs a permission this machine has not
  given). The buttons' place is Electron's own measurement, above.
- The soak ran in a hidden window (throttling off), not in a window on screen.
- Packaging (M11) has started: see "The release build" below.
- `NOTICE` lists hls.js 1.7.5 (Apache-2.0); a release build ships its `LICENSE` beside the
  two served files (`jfox/vendor/hls/`), and the other licence texts are collected in M11.
- `m8` does not open the install dialog, flip a source's own switch, pick a stream from the
  player's menu or press 立即检查: each takes a click or typing, which the policy lint keeps
  out of JFox's tests. The suite does the same through JFox's routes (R17 is checked over
  HTTP) and navigation; the dialog's states are in the UI's `pnpm shots` (mock data), and the
  rest is the manual checklist of `docs/backend/M8-spec.md` §9, for a person at the window.

## The release build (milestone M11, first part)

`pnpm release:mac` builds the unsigned macOS app and `pnpm release:windows` the unsigned
Windows app, each on its own system; `pnpm check:release` starts the built app and checks it.
GitHub does both on every push (`.github/workflows/check.yml`). The owner's guide (Chinese) is `release/README.zh-CN.md`.

### What it builds

- `release/mac-arm64/JFox.app` (electron-builder 26.18.0, target `dir`, arm64, macOS 13 or
  later), `release/JFox-0.1.0-arm64.dmg` (made with macOS's own `hdiutil`: electron-builder's
  `dmg` target downloads a tool, this does not) and `release/build-info.json`. The commit it was
  built from (`+` when something was not committed) is in that file and, with the day, in
  设置 › 关于.
- `Contents/Resources/app.asar`: `package.json` (main `jfox/app/dist/main.js`) and `jfox/`, a
  copy of desktop/'s own layout: the shell (`app/dist` without `harness.js` and
  `dev-mock.js`, the preload, the self-test plugin, `RUNNER.lock.json`), `packages/core/dist`,
  the five host packages (`source-contract`, `domain-model`, `source-host`, `browser-worker`,
  `api`) with their `@hentai-park` package links, the production dependencies of fastify and
  tough-cookie (51 packages), the shared libraries at `jfox/app/shared` (the two bundles and
  the codes bundle's SHA-256), hls.js's `hls.min.js`, `hls.worker.js` and `LICENSE` at
  `jfox/vendor/hls` (not the package), and the UI at `jfox/ui`. It is nested because electron-builder
  always leaves out an app's top-level `node_modules` (it wants to collect dependencies
  itself) but keeps a nested one that the `files` patterns name. The vendored ESM packages
  load from app.asar, `import.meta.resolve` included (spike S7's open question).
  The script traces the main process's static imports with esbuild and fails if a traced file
  is missing from app.asar, or if anything development-only (harness, mock launcher, debug
  page, the hls.js package) is in it.
- `Contents/Resources/runner/`: the runner closure as real files, exactly the 129 files of
  `app/RUNNER.lock.json`, checked after the build and by the app at every start (when
  packaged, `backendRoot` is `process.resourcesPath/runner`; the lock stays inside app.asar).
- The UI: by default the release build of `apps/ui` (`vite build --mode release`, preview
  switches compiled out), built into the work directory; nothing in `apps/ui` is written.
  `--ui-from-dist` copies `apps/ui/dist` instead, for a moment when the UI's source does not
  compile.
- `Contents/Resources/LICENSE` and `NOTICE`, next to Electron's `LICENSE.electron.txt` and
  `LICENSES.chromium.html`. Locales `en` and `zh_CN` only. Electron's `default_app.asar` is
  removed.
- Fuses, read back from the binary after the build: RunAsNode on,
  EnableNodeOptionsEnvironmentVariable off, EnableNodeCliInspectArguments off,
  OnlyLoadAppFromAsar on, EnableEmbeddedAsarIntegrityValidation on,
  GrantFileProtocolExtraPrivileges off: all six of the plan's list. None breaks the runner:
  the runner self-test runs on this binary at every start. EnableCookieEncryption and
  LoadBrowserProcessSpecificV8Snapshot stay at Electron's default (off). The ASAR integrity
  hash in Info.plist is checked against the archive's header, and every file in it has block
  hashes.
- Signature: no certificate, not notarised, hardened runtime off (`identity: null`). Apple
  silicon runs no executable without at least an ad-hoc signature: Electron's binaries come
  linker-signed, and after flipping the fuses @electron/fuses re-applies an ad-hoc signature
  to the bundle (`codesign --sign - --deep`: no identity, no keychain). `codesign --verify
  --deep --strict` passes; Gatekeeper rejects it as it rejects any unsigned app, hence the
  first-open steps in the owner's guide. The valid ad-hoc seal matters: a downloaded copy
  with a broken seal would be reported as "damaged", with no way to open it.
- Where it is built: a work directory in the system's temporary directory (about 0.6 GB for a
  minute, removed at the end), because on this exFAT volume every new file gets a `._`
  sidecar, which would be stray files under the bundle's seal. Electron.app is copied there
  without sidecars (`rsync --exclude`). Nothing is downloaded; caches are under `desktop/.tmp`
  (`ELECTRON_BUILDER_CACHE`, `ELECTRON_CACHE`, `npm_config_cache`).
- Shell changes for the packaged layout: `app/src/shell.ts` (runner closure, UI and hls.js
  paths when packaged) and `app/src/self-test.ts` (the runner inspects a real-file copy of the self-test
  plugin in `<userData>/self-test`: the bundled one is inside app.asar, and the sandboxed
  runner's allow-list must name real paths, as for every plugin).

### Windows

The same script and the same contents, with these differences:

- `release/win-x64/` (the app, `JFox.exe`) and `release/JFox-<version>-x64-setup.exe`
  (electron-builder's NSIS target, x64, Windows 10 or later): one press, for the current user
  only, no administrator. It installs to `%LOCALAPPDATA%\Programs\jfox`; the library is in
  `%APPDATA%\JFox` and stays when JFox is uninstalled or a newer version is installed.
- electron-builder downloads NSIS from its own releases and checks its SHA-512.
- No signature: SmartScreen warns before the first start. The hash of app.asar's header is a
  resource of `JFox.exe` instead of an entry in Info.plist; the fuses are the same.
- `.gitattributes` turns line-ending conversion off, because the vendored tree and the runner
  closure are checked byte for byte.
- `pnpm check:release --app <folder>` checks an installed copy. GitHub installs it silently,
  checks it with a data directory whose path has a space and Chinese in it, and uninstalls it.
- The check asks the window to close instead of SIGTERM, reads processes from CIM and sockets
  from `netstat`, and does not measure memory with `footprint`.

### What the check does

`pnpm check:release` takes about a minute; the window opens on screen and takes focus once.

1. Takes the mock source's test video (60 s of colour bars and beeps, H.264/AAC, 1280 x 720) and
   writes two `.srt` files with five invented lines each (Chinese, Japanese).
2. Starts `JFox.app/Contents/MacOS/JFox --user-data-dir=<empty temporary directory>
   --remote-debugging-port=0` (Electron honours `--user-data-dir`; the packaged app reads
   nothing else from its command line) and waits for the four self-tests and
   `JFOX_APP_READY`.
0. app.asar holds the shared libraries and hls.js's two files with its licence, and not the
   hls.js package.
3. Over the DevTools protocol, in JFox's own window only: one page, on the app's origin; the
   served UI script is the one in the build; the preload bridge; the window visible and at
   least 960 x 600; a screenshot; on a reload the window asks `/api/v1/jfox/catalog` and gets
   200 (`Network.responseReceived`), while upstream's `/api/v1/sources`, internal in a packaged
   build, answers the window 404; after 20 s idle, the memory of the process tree
   (`footprint`, and RSS); then `#/play/local`: the three files go in through the page's own
   file input (`DOM.setFileInputFiles`), JFox's own Play buttons are pressed (lint `EXEMPT`),
   and for 22 s: the video plays at 1280 x 720 without error, all ten lines appear on the
   picture at their times and none outside them, the dialogue band is painted, no page or
   console error; every Internet socket of every app process is on 127.0.0.1.
4. Quits with SIGTERM (the app's own quit path) and checks exit code 0, no process of the app
   left, both ports closed; removes the data directory and the empty preferences file macOS
   writes for `local.jfox.desktop`.

Output: `.tmp/release-check/` (`result.json`, `app.log`, `home.png`, `play-local-picker.png`,
`play-local.png`; `failure.png` when a step fails).

### Results of 2026-12-14 (macOS 26, Apple silicon)

- Size: JFox.app 269 MB (app.asar 11.2 MB, runner closure 14 MB, UI 0.6 MB; the rest is
  Electron), DMG 127 MB.
- `pnpm check:release`: 24 of 24 on `release/mac-arm64/JFox.app`, and all passed on the copy
  inside the DMG, mounted read-only; with M8 (the archive, R1 from the window, upstream's
  source list closed) 28 of 28.
- Start to `JFOX_APP_READY` 0.5-1.0 s (3-4 s at the first launch of a new build, while macOS
  assesses it); the UI is shown about 0.1 s later.
- Idle memory after 20 s on Home: physical footprint 193-201 MiB for main, GPU, network and
  renderer processes together (RSS sum 420-512 MiB, which counts shared pages more than
  once); 286-330 MiB during local playback.
- `pnpm test:app --soak 0` still passes after the shell change (47 in-app tests, 8 launch
  checks).

### Not done yet (M11)

- No build for Intel Macs; no signature on either system, so no automatic update: the app says
  when there is a newer version and opens the download page. No e2e build variant.
- Nobody has used the Windows app at a real computer yet: GitHub builds, installs and checks it.
- The release check does not tamper with the packaged app. A changed runner file makes the
  packaged app report a startup failure in a modal dialog, and a failed ASAR check crashes it
  with macOS's crash-report window; both would land on the owner's screen. The development
  launch checks cover the runner-lock path; the ASAR side is checked statically (fuse on,
  header hash in Info.plist, block hashes for every file).
- `options.js` (the parser of the development switches) is still in app.asar; it is inert
  when packaged (`app.isPackaged` gives the fixed production answer), but the plan's "test
  hooks compiled out of the release build" is not done.
- The npm packages' licence texts are inside their folders in app.asar; there is no collected
  third-party notice yet.

## This volume has no links

The repository lives on exFAT. There are no hard links, symlinks must not be relied on,
and macOS adds a `._name` sidecar next to files. Consequences:

- `.npmrc` uses `node-linker=hoisted` and `package-import-method=copy`: one flat
  `node_modules` of real directories.
- `backend/**` is not part of the pnpm workspace (its `workspace:*` dependencies would
  become symlinks). Instead `build-backend.mjs` writes **package links**:
  `node_modules/@hentai-park/<name>/index.js` is a one-line re-export of
  `backend/<dir>/dist/index.js`. Import vendored packages by name
  (`@hentai-park/source-host`, `@hentai-park/api`, `@hentai-park/api/catalog`, ...); the
  module that runs is always the single one in `backend/`.
- The plugin runner runs under Node's permission model and may read only upstream's
  directory shape, so `build-backend.mjs` copies everything it imports into
  `backend/apps/source-runner/node_modules` (the **runner closure**).
- Every script skips `._*` files. `.ts` under `tools/` may be an MPEG-TS segment; the lint
  skips binary files.
- JFox's own packages (`packages/core`) are built to `dist/` and imported by relative
  path; nothing links them into `node_modules`. Their tests keep data in the system's
  temporary directory, not on this volume.
- pnpm still puts symlinks into `node_modules/.bin`. Nothing here uses them: scripts start
  tools by file path (`node node_modules/typescript/bin/tsc`), and new scripts should too.
- `tools/owner-probe` is a standalone npm tool with its own lockfile and `node_modules`;
  it is excluded from the pnpm workspace on purpose.

## Versions

Electron 45.7.0 (Node 24.23.0, Chromium 156.0.8078.129), TypeScript 5.9.3, esbuild 0.25.12,
fastify 5.12.8, tough-cookie 6.1.0, quickjs-emscripten 0.31.0 - upstream's locked versions.
Build scripts run under the system Node (24.22.3 or newer); the backend itself is meant to
run under Electron's Node.
