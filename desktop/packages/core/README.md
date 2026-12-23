# @jfox/core: the headless core

The vendored upstream Web backend, wired into one running unit for the desktop app:
plugin host with the pinned compatibility version, registry, installation journal,
database, volume key, source operations with **no bundled packages**, catalog, and
upstream's own `buildApp`. There is **no browser** in it: a browser-mode request answers
`UNSUPPORTED` until milestone M6 attaches an executor with `core.host.setBrowserExecutor`.

It is the adaptation of upstream's start script `clients/web/scripts/runtime.mjs` and of
`clients/web/apps/api/src/web-volume.ts` (commit `5b382d3`, AGPL-3.0-only); each source
file says what it keeps, changes and drops. It does not import `electron`. It runs in the
Electron main process and equally under Electron started as Node, which is how it is tested.

Plan reference: milestones M3 (the core) and M4 (media proxy and HLS) of
`research-2026-12-13/w5-electron-backend/plan_revised.md`.

## Use

```js
import { createCore } from '../../packages/core/dist/index.js';   // by relative path: this volume has no links

const core = await createCore({
  dataDir: path.join(userData, 'data'),     // upstream's data directory
  keyDir: path.join(userData, 'keys'),      // the 32-byte volume key; must be outside dataDir
  network: { proxyUrl: settings.proxy },    // undefined = direct, pinned connections
  configure(app) { /* patch P7: before every upstream hook (the shell's gate goes here) */ },
  extend(app) { /* patch P7: after every upstream hook and route (JFox routes go here) */ },
  staticFallback(request, reply) { /* GET/HEAD outside /api/ that no route matched (the UI's files) */ },
});
const { port, origin } = await core.listen();   // 127.0.0.1 only; port 0 = chosen by the system; 8787 is refused
// core.app (Fastify), core.host (SourceHost), core.catalog, core.media (MediaProxy), core.db, core.sourceOperations, core.paths
await core.close();                             // stops the server, every plugin runner and the database
```

| Setting | Meaning | Default |
| --- | --- | --- |
| `dataDir`, `keyDir` | data volume and key location | required |
| `backendRoot` | where `apps/source-runner/dist` and `assets/runtime` are | `desktop/backend` |
| `network.proxyUrl` | HTTP/HTTPS CONNECT proxy for every source request | none (direct) |
| `network.allowLocalProxy` | accept a proxy on a loopback or private address | `true` (upstream's local mode) |
| `network.allowFakeIp` | accept 198.18.0.0/15 DNS answers (TUN VPN fake-IP) | `true` (upstream's local mode) |
| `runner.execPath`, `runner.env` | binary and extra environment of the plugin runner (patch P1); `runner.env` is added to the defaults, never in place of them | this binary; inside Electron `ELECTRON_RUN_AS_NODE=1` (and `SystemRoot` on Windows) |
| `userAgent` | the one User-Agent of native requests | inside Electron: upstream's format with `process.versions.chrome`; plain Node: upstream's built-in |

Things to know:

- **One core per process.** The proxy, the fake-IP switch, the User-Agent and the runner
  settings are module state of the vendored `source-host`. A second `createCore` while one
  is open is refused (`ALREADY_RUNNING`).
- **Nothing comes from the environment.** Upstream's script read `HTTPS_PROXY`,
  `WEB_SESSION_MODE`, `DATA_DIR`, `AUTH_TOKEN` and others. The core passes explicit values,
  sets `WEB_DATA_KEY_DIR` (the only way to tell `data-key.ts` where the key is) and removes
  `WEB_DATA_KEY_FILE` and `WEB_ALLOWED_ORIGIN`, which would otherwise override it.
- **Errors.** `CoreConfigError` (`code`: `KEY_DIR_INSIDE_DATA`, `BACKEND_NOT_BUILT`,
  `INVALID_PROXY`, `INVALID_PORT`, `PORT_RESERVED`, …) before anything is written. `CoreVolumeError`,
  whose `file` is the one it is about, with
  upstream's own reason when a volume cannot be opened: `WEB_DATA_KEY_REQUIRED` (key file
  gone; no new key is made for an existing volume), `WEB_DATA_KEY_MISMATCH`,
  `WEB_DATA_KEY_INVALID`, `missing_web_database`; and JFox's `INSTANCE_KEY_DAMAGED` when
  `<dataDir>/instance.key` exists but holds no usable secret (it is never replaced), and
  `FILE_DAMAGED` when the database, the registry or the journal cannot be read (`cause` says
  why; the file stays as it is). A new
  `instance.key` is written to a temporary file, flushed and renamed into place, so a crash
  cannot leave an empty one. A startup that fails releases the process whatever its
  cleanup reports (`AggregateError` with both errors), so a later `createCore` can start.
- **One source cannot take the others down.** What a source answers is put in order before
  upstream's strict reading (`src/answers.ts`), so that one odd entry does not end its list.
  A plugin file that is missing or altered is replaced by a stand-in that registers nothing
  (`src/plugin-files.ts`): the source stays listed (`core.sourcesWithoutFile`), fails every call
  and works again once it is installed again or the right file is back. A private file that
  cannot be read is set aside, and the source starts afresh.
- **The official plugin index is closed in the core** (`src/closed-paths.ts`):
  `POST /source-packages/check` answers 404 and `official: true` answers 403. Its addresses
  are not in the build either (patches P8 and P9 remove them from the vendored files). A
  fresh data directory lists zero sources, and starting the core sends no request anywhere.
- **No gate here:** the gate cookie, exact-Host check, route allow-list and CSP override
  belong to the shell (`desktop/app`, M5). Without it every upstream route that the stubs
  did not remove is reachable by any local process, as in upstream's local mode;
  `pnpm core:dev` says so at start. Do not ship the core without the shell.
- `/health` reports `worker: "ready"`: JFox has no task worker, the field only keeps
  upstream's health answer at 200.

## What is on disk

```
<dataDir>/web.sqlite (+ -wal, -shm)     upstream's schema
<dataDir>/.park-key-check               marker sealed with the volume key
<dataDir>/instance.key                  upstream's per-instance secret (not the volume key)
<dataDir>/source-registry.json, source-installations.json
<dataDir>/plugins/<sha256>.js           installed scripts, immutable; an altered one is set aside as *.js.damaged
<dataDir>/plugin-management/previews/   candidates awaiting confirmation
<dataDir>/private/<source>.json         cookie jar, settings, account state: AES-256-GCM, "hp1:…"; an unreadable one becomes *.json.damaged
<dataDir>/cache/, album-cache/, logs/app.log
<keyDir>/instance.key                   the 32-byte volume key (mode 0600, directory 0700)
```

## Media: reader, tokens and the proxy (milestone M4)

Playback is upstream's code from end to end: the routes of `buildApp`, the catalog and
the **unmodified** media module (`backend/apps/api/src/media.ts`, `hls-resource.ts`,
`media-options.ts`). The core only builds the `MediaProxy` itself and exposes it as
`core.media`, so that a second application on the same core (the later phone listener)
can be given the same object. What follows is asserted by `test/media.test.mjs` on
route P, except where it says "read in the code".

| Call | Answer |
| --- | --- |
| `GET /api/v1/reader/:source/:workId/:chapterId` (`_` is the only chapter of a film) | `mediaAuthorization` of the preferred stream, `format` (`hls` or `mp4`), `mediaChoices[]` (one per stream the plugin returned, each with its own `mediaAuthorization`), `subtitles`. Calls the plugin's `videos()` once. Loads the detail first if the work is unknown. |
| `GET /api/v1/works/:source/:workId/media-choices/:chapterId` | `items[]`: an HLS master is split into its variants (`720P`, `360P`), MP4 streams follow; each with `mediaAuthorization` and `mirrorAuthorizations[]`. Calls `videos()` once and reads each HLS master playlist once. |
| `POST /api/v1/media/tokens` `{source, resourceKey, authorizationId}` | `{token, expiresAt}`. The first token of an authorisation uses the address the plugin gave when the authorisation was made; **every further token calls `videos()` again** (this is the refresh, see below). |
| `POST /api/v1/media/:token/renew` | `{token, expiresAt, changed: false}`: extends the lifetime, never asks the plugin. |
| `GET` or `HEAD /api/v1/media/:token` | the stream: MP4 bytes with `Range` (206, 416), or the rewritten HLS playlist |
| `GET` or `HEAD /api/v1/media/:token?resource=<id>` | a variant playlist, key or segment that a playlist of this token named |

An authorisation is `{source, resourceKey, authorizationId}`: no address of the origin
is in any answer. The addresses, the plugin's playback headers and the HLS keys stay in
the core's memory; none of it is written to disk or to the log.

**Tokens.** 32 random bytes in the path, bound to the session that asked (the HttpOnly,
SameSite=Strict `hp_session` cookie): another session, or no cookie, gets 404. Valid for
two hours; every read and every renew moves the end to two hours from then (at most four
hours at issue). A token ends when its session ends (`POST /api/v1/session/logout`),
when the source is disabled (tested; in the code every source write, and a finished
verification or login, revokes the source's tokens and authorisations in all sessions),
and when the core closes.

**MP4.** `Range` is passed on; `HEAD` gives the size. Upstream keeps ranges of up to
2 MiB in memory for ten minutes, so a repeated small range is not fetched again.

**HLS.** Master and variant playlists are rewritten line by line: every variant, key
(`URI="…"`) and segment address becomes `/api/v1/media/<token>?resource=<opaque id>`;
everything else is the origin's text. An id is stable for the life of its token and is
valid only with that token. Checked against the fixture: the proxied key has the
fixture's hash and decrypts the proxied segments to the fixture's plain MPEG-TS (360p
with an explicit IV, 720p with the IV taken from the sequence number); `ffprobe`, as an
independent player, decodes all 1,500 frames of the HLS stream and of the MP4 through
the proxy.

**What goes to the origin.** The core's one User-Agent, the playback headers the plugin
returned with the stream (the mock: `Referer`) and the `Range`. Nothing the client sent
(its `Referer`, `Accept-Language`, `Authorization`, custom headers) travels on, and
there are no cookies: a cookie for the media host that sits in the source's jar is not
sent with media requests. On a cross-origin redirect the `Referer` is dropped
(upstream's rule).

**Which hosts.** A stream address, each redirect hop and every address inside a
playlist must be on `domains` or `media.domains` of the plugin (read in the code:
`imageNetwork.domains` counts too).
The redirect from `cdn` to `cdn2` (declared in `media.domains`) plays. A redirect to an
undeclared host answers 403 `BLOCKED`; a playlist that names one is refused as a whole
with 403 `MEDIA_SOURCE_BLOCKED` (`details.reason: URL_POLICY`). In both cases nothing
connects to that host.

**Answers a player has to expect** from `/api/v1/media/…`:

| Status, code | Meaning | What to do |
| --- | --- | --- |
| 404 `NOT_FOUND` | token unknown, expired, revoked, or of another session (tested); also, read in the code: the origin answered 404 or 410 | start again from the reader |
| 502 `AUTH` | the origin refused the address with 403 (tested; 401 is treated alike in the code), typically because its signature expired | ask for a new token with the same authorisation (below) |
| 403 `BLOCKED` | resource id not of this token, or a redirect to an undeclared host | none; the stream is not playable |
| 403 `MEDIA_SOURCE_BLOCKED` | a playlist names an undeclared host | none |
| 403 `ORIGIN_FORBIDDEN` | `Sec-Fetch-Site: cross-site`, or a write with a foreign `Origin` | none |
| 409 `CONFIG` (reader, media-choices) | the source is disabled or not installed | none |

### When the origin's signed addresses expire

The plan expects the proxy to re-resolve the stream once by itself on 401, 403 or 410.
**It does not** (item 5 below). What upstream's code offers instead, and what the tests
assert:

1. The read answers 502 `AUTH`. For the proxy the token is still good (it can be
   renewed), and it keeps failing.
2. `POST /api/v1/media/tokens` again **with the same authorisation**: the catalog calls
   the plugin's `videos()` exactly once and the new token plays.
3. For the reader's own `mediaAuthorization` and for every authorisation of
   `media-choices`, the old token is repaired by that same step (it shares the
   authorisation's list of addresses): its next read tries the dead address once, then
   the new one, and from then on the new one first. A player can keep the address it has.
4. An authorisation that was not used until its address had expired gives a first token
   with the dead address (no call of the plugin). Asking a second time is the refresh.
5. **Do not ask twice with an authorisation out of the reader's `mediaChoices[]`**: the
   second token plays the preferred stream instead of the chosen one (item 6 below).
   Use `media-choices` for a stream the user picked, or call the reader again.
6. The HLS key address has its own expiry. An expired key answers 502 `AUTH`; reading the
   variant playlist again gives a new key address (a new id under the same token), while
   the segment ids stay the same.

Read in the code, not exercised by a test:

- An authorisation lives 60 minutes unused and 30 minutes after each token made from it
  (`catalog.ts`, `authorization` and `authorize`). After that `POST /api/v1/media/tokens`
  answers 404 and the reader has to be asked again, which gives a new token and so a new
  address for the player.
- A session ends 12 hours after it was created, whether used or not (`session.ts`), and
  its tokens end with it. In local mode the next request silently gets a new session.
- `buildApp` registers a `preClose` hook that calls `media.close()`, which revokes every
  token of the proxy (`index.ts`, line 268). If a second application is built on the same
  `core.media` (the plan's phone listener), closing either one ends the tokens of both.

## Build, test, run

In `desktop/` (the vendored backend must be built first: `pnpm build:backend`):

```sh
pnpm build:packages          # tsc: packages/core/src -> dist
pnpm test:core               # node:test on the system Node
pnpm test:core:electron      # the same on Electron's own Node (the one the app ships on)
pnpm core:dev --mock         # start it by hand against the local mock source; Ctrl-C stops it
pnpm core:dev --mock --play  # the same, with the mock's test clip ready to play through the media proxy
```

`--play [work id]` installs the mock plugin into a throw-away data directory, asks the
reader for the film, issues media tokens and prints the session cookie, one address per
stream and `ffplay` command lines for them (HLS and MP4). The directory is removed at
Ctrl-C. It exists to look at milestone M4 by hand; it is not how the app will play.

Tests (`test/`, 99 tests and 7 TODO entries, about 13 s). Each file starts its own mock
source and its own core in a temporary directory and leaves nothing running.

`test/run.mjs` checks that last point for this run only
(`tools/mock-source/src/test-run.mjs`): the run gets a mock work directory of its own
(`$JFOX_MOCK_WORK_DIR`) and a process group of its own, and afterwards it fails on any
folder left in that directory and on any process left in that group (which it then
stops). A `pnpm core:dev --mock` or another test run on the same machine neither fails
the run nor hides its leftovers. The 10-minute limit ends the whole group.

| File | What it covers |
| --- | --- |
| `sources.test.mjs` | Milestone M3 on route P through the loopback API: zero sources, repository listing and preview, the refused installs, install, feed, search, detail, cover, browser-mode `UNSUPPORTED`, challenge, ciphertext, enable/disable, restart, update and rollback, uninstall, and what leaves the process |
| `crash.test.mjs` | a core killed with SIGKILL: no plugin runner stays behind, and the next start finds registry, script and sealed cookie intact |
| `volume.test.mjs` | first-start layout, key outside the data directory, the volume states that are refused |
| `answers.test.mjs` | what is made of odd texts, addresses, entries and whole answers before upstream reads them |
| `damaged-files.test.mjs` | a plugin file missing, cut short or altered, of an installed source, a removed one, an earlier version or an interrupted installation; an unreadable private file; database, registry and journal cut short: named, and left as they are |
| `config.test.mjs` | configuration mistakes, one core per process, loopback only, port 8787 refused, proxy fail-closed; `runner.env` added to the defaults (the runner still starts inside Electron); a failed startup whose cleanup also fails still releases the process; `instance.key` written whole, a damaged one refused with `INSTANCE_KEY_DAMAGED` |
| `dev-launcher.test.mjs` | `pnpm core:dev --mock` under `scripts/electron-node.mjs`: SIGTERM to the wrapper's pid alone stops the core, the mock and every process below it, exit code 0 |
| `hooks.test.mjs` | patch P7 order (`configure` before upstream's hooks, `extend` after), upstream's local-mode checks, 404 shapes |
| `network-rules.test.mjs` | upstream's address rules with an injected lookup (private, link-local, fake-IP, mixed answers); route D listed as TODO |
| `media.test.mjs` | Milestone M4 on route P: reader, media-choices, token issue, renew and lifetime, MP4 with Range against the fixture's bytes, the Referer-protected media host, the redirect to `cdn2`, the refused redirect and playlist entry on the undeclared host, rewritten playlists, key and segment decryption, `ffprobe` as a player (skipped without ffprobe), another session, logout, source disable, expired addresses and their refresh; route D listed as TODO |

The tests need no privileges and contact nothing but the mock on 127.0.0.1. The mock's
CA is trusted by the test process (`tls.setDefaultCACertificates`), never by the core.

## Where upstream's code differs from the plan

Found while testing; the tests assert what the code does.

1. **A native plugin request to an undeclared host is sent, not BLOCKED.**
   `NetworkBroker.executeOnce` validates native requests against no domain list;
   `manifest.domains` decides only whether cookies travel. BLOCKED holds for media
   addresses (`fetchResource` without `image`) and for browser-mode requests. Cover images
   are also fetched from any public https host (`fetchResource` with `image: true` passes
   no domain list). Whether JFox adds a limit of its own is an open decision.
2. **A search that names only a disabled source answers 422 `UNSUPPORTED`**, not 409
   `CONFIG` (feed and detail of a disabled source answer `CONFIG`).
3. **`SourceHost` is not assignable to the catalog's `CatalogHost` type** in one member
   (`importPrivateState` resolves with a record, the interface says `void`). Upstream's
   start script is JavaScript and never notices; `src/index.ts` checks every other member
   and casts that one.
4. **A refused source request is not always in the diagnostics log**: a `CLOUDFLARE`
   answer from a feed is returned to the caller with a `verificationId` but writes no
   `api.error` line (the catalog rewraps the host's error).
5. **The media proxy does not refresh an expired address by itself** (plan, `media_path`
   item 7 and the M4 check "an expired signed URL is refreshed once"). `media.ts` has the
   code (`tryTransparentRefresh`, on 401, 403 and 410 of the top-level address), but it
   looks at the response of `grant.fetchResource`, and the function the catalog puts
   there (`catalog.ts`, `authorize`) never returns a refused response: it tries each
   address it knows once and then throws `AUTH`. So the refresh is reached only where no
   catalog is in between. The client-driven refresh described above works and costs one
   `videos()` call. Making the proxy do it would need a patch to `catalog.ts`, which the
   plan lists as unmodified; that is a decision for the plan's owner.
6. **Upstream defect: the reader's `mediaChoices[]` share one refresh function**, and it
   returns the preferred stream (`catalog.ts`, `nativeMedia`: `select(values, item.label)`
   with the label of the default item). A second token from the "MP4 720p" choice
   therefore answers with the HLS master playlist. The reader's default authorisation
   and the authorisations of `media-choices` refresh their own stream.
7. **`media-choices` reads from the origin while listing**: one request per HLS stream
   for its master playlist, with the plugin's headers. The reader does not.
8. **The reader of a metadata-only source answers 404 `NOT_FOUND`**: its works have no
   chapter, and the reader looks for the chapter before it looks at `metadataOnly`.
   `media-choices` of the same work answers 422 `UNSUPPORTED`.
9. **The default token falls back to the other streams**: the reader's default
   authorisation carries every stream the plugin returned as a fallback address, so a
   refused HLS master is followed by one attempt at each MP4 address before `AUTH`.

## Route D

Out of scope for now (it needs a privileged loopback alias). `network-rules.test.mjs`
covers the address rules on the validating function itself and lists the three route D
checks of M3 as `test.todo`; `media.test.mjs` lists the four of M4. On route P the media
proxy takes its proxy branch (`hasHttpProxy()`): it does not resolve the media hosts
itself. Its DNS branch and the pinned direct connection to a media host have not run.
