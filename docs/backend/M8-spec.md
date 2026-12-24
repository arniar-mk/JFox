# M8: JFox routes, title service and the UI adapter

Specification for milestone M8 of `research-2026-12-13/w5-electron-backend/plan_revised.md` (line 293). Revision 2, 2026-12-14, against commit `66865c4`, after a review that checked revision 1 against the vendored code, the core, the shell, the mock plugins and the UI (what changed: "Revision 2" below; proposed fixes rejected as written: §12). English; for the three engineers who build it and for the lead who commits it.

M8 connects the existing UI (`apps/ui`, today on `MockApi`) to the real backend (the vendored upstream core hosted by the Electron shell in `desktop/`). It is built against the local mock source only (`desktop/tools/mock-source`); the owner's real-site gate G1 has not run, so nothing in the UI adapter may assume a transport (native or browser) or a site.

Not in M8, and shown honestly instead of faked: M6 browser transport (a browser-mode source answers `UNSUPPORTED`), M7 visible verification windows, M9 subtitle service, M10 phone access.

Hard rules that bind every package: no contact with any real site, plugin repository or CDN (loopback and `*.jfox-mock.test` through the mock's router only); nothing that clicks, fills, types into, waits out, hides from or otherwise automates a site's verification, age gate or login; `scripts/lint-policy.mjs` is not weakened and gets no new exemption; vendored files under `desktop/backend/` are never hand-edited (M8 needs no patch); nobody commits, pushes or runs `git add`; `._*` files are ignored; only processes you started are stopped, by pid; nothing touches Docker, Colima, port 8787 or anything named hentai-park-web.

**Gate before CLIENT starts.** §7.1 deviates from the plan (HttpApi under `apps/ui`, not in a backend-owned `packages/api-client`). The lead approves it by committing this revision; the lead also updates the plan's `ui_adapter` ownership note to match (lead decision L1, §11).

## Revision 2

Phase 0 is a joint CLIENT + UI step (Appendix D lists the UI's part). The conformance suite takes a `Check` object instead of importing `node:assert`. Live search is one inner call per word (per-word hits). Repository previews reuse live candidates, stay at 16 per inspection, and map transient failures to `unreachable`. Updates are rolled back on failure, so `installPlugins` is all or nothing. A plugin installed from another repository is `rejected`. R4 never writes health. Only video works are absorbed. UNSUPPORTED is `unsupported` only for browser-mode sources. Play recovery handles short-lived signed addresses. The http profile lives under a new storage key. Shared feed code takes follow releases as input. `MockApi` emulates a site's check. Upstream's source routes are internal in packaged builds, the lock covers every outside `/api/v1` route, and JFox routes carry an audience for M10. scrypt is async with `maxmem`. HttpApi keeps one recommender per kind. Api selection also recognises a page served by JFox, and HttpApi has a CSRF hook. Also smaller corrections to budgets, error mapping, bodies, identity, the features pool (deltas), the snapshot check, tests and the demo switch (compiled out of release).

## Contents

0. Decisions at a glance
1. Every `Api` method under `HttpApi`
2. Wire contract of `/api/v1/jfox/*`
3. Title model
4. The stable play address
5. Sources: add, update, enable, check, remove
6. Api selection, the profile and demo data
7. Where code lives
8. The conformance suite
9. Work packages (BACKEND, CLIENT, UI) and sequencing
10. Change list for the UI team
11. Decisions for the lead and the owner
12. Rejected review points
- Appendix A: upstream behaviour M8 relies on
- Appendix B: contract change set to `apps/ui/src/data` (exact TypeScript)
- Appendix C: `wire.ts` (exact TypeScript)
- Appendix D: phase-0 edits to UI files

---

## 0. Decisions at a glance

| Topic | Decision |
| --- | --- |
| Transport | The UI talks HTTP to its own origin only: `/api/v1/jfox/*` for data, the same-origin addresses those routes hand out (`/api/v1/jfox/play/…`, `/api/v1/jfox/covers/…`, `/api/v1/jfox/stills/…`, and the `/api/v1/media/…` they redirect to), and `/__jfox/env.json` (§6). `HttpApi` never calls an upstream route directly. |
| Upstream reuse | JFox routes call upstream routes in-process with `app.inject` (`ShellHooks.inner`), as `desktop/app/src/debug-routes.ts` does. In-process object access is limited to read-only state (plugin registry manifests and origin, a stored work's cover address, `PLUGIN_COMPATIBILITY_VERSION`) and one exception, covers (`catalog.presentWork`, §3.6). Anything that runs a plugin, writes, or issues a media token goes through an inner call. JFox never reads or writes upstream's `web.sqlite`. |
| Upstream source routes | Internal (reachable only by inner calls) in packaged builds; on the outside list only when the developer debug page is on (development builds), because that page calls them directly (§2.1). |
| JFox storage | `<userData>/jfox.sqlite` (node:sqlite, WAL), a file of JFox's own so upstream migrations never meet JFox tables: title index, change log, source health, app lock. |
| Title identity | Canonical catalogue code from `@jfox/codes` (`normalizeCode`): every work with the same key is one title across sources. A work without a code is a title of its own with id `~<source>~<base64url(workId)>`. Ids never change; a superseded id keeps resolving. |
| What becomes a title | Only works whose presented `mediaKind` is `video`, from sources whose `manifest.type` is `video` and whose `manifest.category` is not `anime` (§3.1). |
| Recommendations | Computed in `HttpApi` (client side) with the same adapter `MockApi` uses (`apps/ui/src/data/recommend.ts` over `@jfox/recommend`), over a features pool the backend serves as deltas. Search, identity and metadata are server side. |
| Play address | `Stream.playback.url = /api/v1/jfox/play/<streamId>`; the route answers 307 to `/api/v1/media/<token>` for the caller's session. No token ever appears in an `Api` object. |
| HLS in the UI | hls.js 1.7.5 served by the shell at `/__jfox/vendor/hls/hls.min.js` and `hls.worker.js` in every build (the M5-soaked path); MP4 through `<video src>`. |
| Capabilities | `Catalog.capabilities` (`browserSources`, `verificationWindow`, `subtitles`, `phoneAccess`), all `false` under the M8 backend, all `true` in `MockApi` by default. A false capability is left out of the interface, never simulated. |
| Code location | `HttpApi` in `apps/ui/src/data/http/`, conformance suite in `apps/ui/src/data/conformance/`. Types stay where they are (`apps/ui/src/data/api.ts`, `types/`) plus the wire types in `apps/ui/src/data/http/wire.ts`; `desktop/` holds a generated declaration snapshot and `pnpm check:contract` fails on any change of the emitted declarations (§7). |
| Api selection | `HttpApi` when the page is the app's own window (`window.jfoxDesktop.shell === 'electron'`) or was served by JFox (`/__jfox/env.json`, the M10 phone path); `MockApi` otherwise (Vite dev, `pnpm shots`, `?shell=` previews, file://). Demo data in the app window: a Settings switch, development builds only (§6). |
| Preload bridge | The plan's M8 "preload bridge" already exists and is unchanged: `desktop/app/preload/ui-preload.cjs` exposes `window.jfoxDesktop = { shell: 'electron', platform, version }`. The plan's `onVerificationDone` belongs to the verification window and moves to M7. |
| Profile | The http profile (favourites, follows, progress, history) lives under `localStorage['jfox.profile']`; the demo-seeded `jfox.user` of earlier builds is never read as a profile (§6). |
| Install state | Installing from a repository leaves the source enabled (as upstream and `MockApi` do); the confirmation dialog is the consent. New plugins and updates go in all or nothing. |
| App lock | Covers every JFox route except R1, R19-R24, and every other outside `/api/v1` route except `/api/v1/media/*` and `/api/v1/session*` (§2.1). |
| Verification in M8 | A source that needs verification shows `needs-verification`; `verifySource` rejects `unavailable`; the window half of the plan's check moves to M7. |

---

## 1. Every `Api` method under `HttpApi`

Classes: **(a)** JFox route backed by upstream inner routes; **(b)** JFox route backed by JFox-owned storage; **(c)** client side; **(d)** not available until a later milestone, with the exact behaviour. Route names refer to §2.3. "Rejects X" always means an `ApiError` with code X.

| # | Method | Class | Served by | Notes |
| --- | --- | --- | --- | --- |
| 1 | `getCatalog()` | (b) | R1 `GET /catalog` | `{ kinds: ['live-action'], client: 'computer', capabilities: all false }`. Answers while locked. |
| 2 | `getHomeFeed({kind, signals})` | (c) over (a)+(b) | R2 features, R4 home, R5 summaries | Recommendations and follow releases in `HttpApi` with `data/feed.ts` + `data/recommend.ts` over the features pool (§3.8). `latest` from upstream discovery (a). `chart` is `[]` in M8 (owner decision 1). |
| 3 | `getTitle(id, {hidden})` | (a)+(b), `similar` (c) | R6 `GET /titles/:id`, R2, R5 | Unknown code: live lookup on sources first. Stale detail refreshed (§3.7). `similar` = `similarTo` over the features pool. `null` for an unknown id. The answered `id` may differ from the asked one (a code as typed, a superseded id): the UI re-keys its profile (§10 item 10). |
| 4 | `getTitles(ids)` | (b) | R5 `POST /titles/summaries` | Index only, no live lookup. `[]` answered locally without a request; more than 2000 ids are sent in ordered chunks of 2000 and concatenated. Codes as typed are resolved; returned ids are canonical. |
| 5 | `getStreams(ref)` | (a) | R8 `GET /titles/:id/streams` | Upstream `media-choices` per enabled video work. Rejects `not-found` for an unknown title, `needs-verification` when every source that could play it asked for verification on this request. |
| 6 | `interpretRequest(text)` | (c) fed by (b) | R3 `GET /catalog/vocabulary`, R3e `GET /catalog/names` | `data/interpret.ts` (`createRequestReader`) over the index's names, as the plan says; no search. R3e says which of them are one person, studio, series, director or genre. |
| 7 | `searchTitles(query)` | (a)+(b) | R7 `POST /titles/search` | The lists the sources have of what is asked for are read as far as needed, then every token is matched on the index (§3.9). |
| 8 | `searchSubtitles(query)` | (d) M9 | none | Rejects `unavailable` without a request. `capabilities.subtitles` false: Find hides its lines tab. |
| 9 | `getSubtitlePackage(ref)` | (d) M9 | none | Resolves `null` without a request: the library holds nothing, which is true. The player keeps working (it awaits this with `getStreams`). |
| 10 | `getSubtitleLibrary()` | (d) M9 | none | Rejects `unavailable`. The Subtitles screen does not call it while `capabilities.subtitles` is false. |
| 11 | `syncSubtitleLibrary()` | (d) M9 | none | Rejects `unavailable`. |
| 12 | `importSubtitles(request)` | (d) M9 | none | Rejects `unavailable`; the import actions are hidden. |
| 13 | `removeImportedSubtitles(target)` | (d) M9 | none | Rejects `unavailable`. |
| 14 | `getSources()` | (a)+(b) | R12 `GET /sources` | Upstream `GET /sources` mapped to `Source`; `health`, `problem`, `checkedAt` from JFox's health store. |
| 15 | `setSourceEnabled(id, enabled)` | (a) | R13 `POST /sources/:id/enabled` | Upstream enable; revokes the source's media tokens (upstream) and JFox's stream caches. Emits `sources`. |
| 16 | `inspectRepository(address)` | (a) | R17 `POST /repositories/inspect` | Repository listing plus at most 16 upstream previews, reusing live ones (§5.1). Installs nothing. |
| 17 | `installPlugins(address, ids)` | (a) | R18 `POST /repositories/install` | Upstream install with `confirmed: true` and the expected SHA-256 and versions of the preview. All or nothing, updates included (§5.3). Emits `sources`. |
| 18 | `addSource(address)` | removed | none | Removed from the contract in M8: no screen calls it, and a one-step add would install without the user seeing hosts and permissions. `MockApi` drops it too (Appendix B). |
| 19 | `removeSource(id)` | (a)+(b) | R16 `DELETE /sources/:id` | No body and no `content-type`. Upstream uninstall; JFox drops the source's works from the index. Emits `sources`. |
| 20 | `checkSource(id)` | (a)+(b) | R14 `POST /sources/:id/check` | One probe request through upstream (§5.5); health store updated. |
| 21 | `verifySource(id)` | (d) M7 | R15 `POST /sources/:id/verify` | The route answers 422 `UNSUPPORTED` (`details.reason: 'verification-window'`), so the Api rejects `unavailable`. `capabilities.verificationWindow` false: the action is not shown. |
| 22 | `getPhoneAccess()` | (d) M10 | none | Resolves `{ canManage: false, enabled: false, address: null, pairingUrl: null, devices: [] }` without a request. `capabilities.phoneAccess` false: the Phone destination is not shown. |
| 23 | `setPhoneAccessEnabled(enabled)` | (d) M10 | none | Rejects `unavailable`. |
| 24 | `approveDevice(id)` | (d) M10 | none | Rejects `unavailable`. |
| 25 | `declineDevice(id)` | (d) M10 | none | Rejects `unavailable`. |
| 26 | `removeDevice(id)` | (d) M10 | none | Rejects `unavailable`. |
| 27 | `getAppLock()` | (b) | R19 `GET /lock` | JFox lock state (§2.3, R19-R23). `biometrics: false` (owner decision 8). |
| 28 | `verifyAppLock(passcode)` | (b) | R20 `POST /lock/verify` | Counts wrong passcodes; rejects `throttled` with `retryAfterMs` during a wait. |
| 29 | `setAppLock(passcode, current?)` | (b) | R21 `POST /lock/passcode` | Rejects `invalid` (wrong `current`, not 4-8 digits) or `throttled`. |
| 30 | `unlockApp(passcode)` | (b) | R22 `POST /lock/unlock` | Resolves either way, as the contract says. |
| 31 | `lockApp()` | (b) | R23 `POST /lock/lock` | |
| 32 | `watch(topic, listener)` | (b) | R24 `GET /events` (server-sent events) | One stream per `HttpApi`, opened with the first listener, closed with the last. The backend emits `sources`, `app-lock` and `names` (names turned out to belong together, or not to: R3e; one event for many); `subtitle-library` and `phone-access` never fire in M8. After a reconnect every topic that has listeners fires once (state may have changed meanwhile). |

The user store (`apps/ui/src/state/userStore.ts`: favourites, follows, progress, history, offsets, preferences) is not part of `Api` and stays client side, on the origin `http://127.0.0.1:<persisted port>`, under `jfox.profile` in http mode (§6). It never starts from the demo seed. Sharing it between computer and phone is owner decision 6.

---

## 2. Wire contract of `/api/v1/jfox/*`

### 2.1 Conventions

- **Prefix and registration.** Every route is registered with `hooks.route(app, method, url, handler, { audience })` in the `extend` stage of patch P7, which puts it on the outside allow-list (`desktop/app/src/routes.ts`, `RouteTable.addOwn`) with Fastify's `bodyLimit: 1048576` for that route. `audience` is `'any'` or `'computer'`: R13-R18 and R21 are `'computer'` (they change what the app is), every other route `'any'`. M8 registers both on its one app; M10 registers only `'any'` routes on the LAN app, and `app/test/jfox/audience.test.mjs` asserts the exact `'computer'` list. Every request passes, in order: J1 gate (exact Host, per-launch gate cookie), J2 allow-list, J4 lock (below), upstream's session hook (local mode: a session for a cookie-less caller), cancellation hook, rate limiter, then the route. A JFox route runs after upstream's error handler exists, so a JFox route throws errors in upstream's envelope by throwing `Object.assign(new Error(message), { statusCode, code, publicError: true, retryable, causeCategory, details })`, as `debug-routes.ts` does. An unexpected exception in a JFox route reaches upstream's handler as 500 `INTERNAL_ERROR`.
- **Upstream's source routes.** `GET /sources`, `GET /sources/:key`, `DELETE /sources/:key`, `POST /sources/:key/enable`, `/check-update`, `/update`, `/verify-browser`, `/login-browser`, the three `/source-logins/:id` routes and the four `/source-packages/*` routes move from `OUTSIDE_ROUTES` to a list `SOURCE_ROUTES` in `routes.ts`. `new RouteTable({ debug })` puts that list on the outside when `debug` is true (development builds, where the debug page calls them) and on the internal list otherwise. `GET /api/v1/session`, `POST /api/v1/session/logout` and the three media routes stay outside in every build. So in a packaged build the window can manage sources only through R12-R18, which apply the browser rule (§5.2), the index clean-up and the `sources` event.
- **Bodies.** JSON, `content-type: application/json`, at most 1 MiB per JFox route (set explicitly; upstream's own limit is 16 MiB); id and token lists are capped per route below. R16 carries no body and no `content-type` (Fastify's JSON parser answers 400 to an empty JSON body). Responses are JSON with `cache-control: no-store`, except R16 (204), the 307 redirects (R9-R11) and the event stream (R24).
- **Error envelope.** Upstream's, unchanged: `{ "error": { "code", "messageKey", "retryable", "requestId", "operation", "causeCategory", "details"? } }`. A JFox route never passes an upstream code through: it decides by §2.2 and answers with one of its own codes:

| Status | Code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | invalid input (shape, length, unknown token type, a repository address with a port or fragment) |
| 404 | `NOT_FOUND` | unknown source id, unknown title for R8, unknown stream for R9, no cover or still |
| 409 | `CONFLICT` | install candidates missing or no longer valid, a plugin not installable in its state, the installed version changed, idempotency conflicts, a disabled source on R9 (`details.reason: 'source-disabled'`) |
| 409 | `VERIFICATION_REQUIRED` | every source that could answer asked for verification (§2.2) |
| 422 | `UNSUPPORTED` | R15 verify (`details.reason: 'verification-window'`) |
| 423 | `LOCKED` | the app is locked (J4) |
| 429 | `THROTTLED` | wrong passcodes; `details.retryAfterMs` (integer ms) |
| 500 | `INTERNAL` | a JFox defect (a wrong inner request, an undo that failed); also `details.reason: 'inner-call-budget'` when a route exceeds its budget |
| 503 | `UNAVAILABLE` | every source that could answer failed for another reason (`details.problems: Array<{ source, problem }>`), or upstream refused for capacity (`RATE_LIMITED` on a preview) |

  Codes a caller can still meet that no JFox route produces: `AUTH` 401 (J1), `NOT_FOUND` 404 (J2, `causeCategory: 'not_found'`), `RATE_LIMITED` 429 (upstream's limiter), `BAD_REQUEST` 400 (body parser, body limit), `INTERNAL_ERROR` 500 (an exception in a route).
- **Session.** Each route that issues media access uses the caller's upstream session: the `hp_session` cookie of the request, or the one upstream's session hook set on this reply (`ShellHooks.inner` already resolves it; BACKEND adds `ShellHooks.sessionOf(request, reply)` returning that same value). Upstream uses the cookie value as the session id (`session.ts`).
- **CSRF.** Upstream's local mode does not check CSRF; its server mode (the plan's phone app, M10) checks `x-csrf-token` against the `hp_csrf` cookie (readable, `SameSite=Strict`). `HttpApi` sends `x-csrf-token` on every non-GET request when its `csrfToken()` option returns a value; in the window `main.tsx` reads `hp_csrf` from `document.cookie`. In M8 the cookie is absent and nothing is sent.
- **Lock (J4).** An `onRequest` hook added in `configure` right after J2, bound after start to the lock store (`hooks.setLockCheck(() => boolean)`). While the app is locked it answers 423 `LOCKED` (upstream's envelope, `causeCategory: 'locked'`) to every request that J2 classified `outside`, whose path starts `/api/v1/`, except `/api/v1/media/*`, `/api/v1/session` and `/api/v1/session/logout`, R1 and R19-R24. Inner calls (valid internal header) and static files pass. Media already issued keeps working; the UI unmounts the player when it locks.
- **Inner calls.** `hooks.inner(app, request, reply, { budget })`: a route declares its maximum; the call beyond it throws 500 `INTERNAL` (`inner-call-budget`). `InnerCall` gains `DELETE` (with a JSON body, for uninstall). Writes carry a fresh `requestKey` (`jfox-<uuid>`) generated by JFox. Inner calls of one request may run in parallel. `app.inject` cannot be cancelled: a route that stops waiting at its deadline (§2.3) lets the calls still running finish in the background, and their results are still absorbed (index, health), never added to the answer already sent.
- **Ids in paths** are `encodeURIComponent`-encoded by `HttpApi`; title ids are codes (`MOCK-101`) or `~<source>~<b64u>`; stream ids are URL-safe by construction (§4.1).

### 2.2 Error mapping

Three layers: the upstream answer a JFox route receives, what the route does with it, and the `ApiErrorCode` `HttpApi` raises.

**Upstream answer → route outcome → source health** (health store, §5.5). "Skip" means: that source contributes nothing to a fan-out and the others continue. "A source call" is an inner call that runs a plugin on this request: `POST /search` (per-source statuses in `sources[]`, or in `details.sources` when every source failed), `GET /works?source=`, `GET /works/:s/:w`, `/chapters`, `/media-choices`, `POST /media/tokens` when it refreshes (§4.2). Health is written only from source calls; never from `GET /discovery` (upstream replays cached statuses, §3.7) and never from `/content`.

| Upstream code (status) | Meaning | Route outcome | Health of that source |
| --- | --- | --- | --- |
| 2xx | | used | `ok`, `problem: null`, `checkedAt: now` |
| `CLOUDFLARE`, `VERIFICATION_REQUIRED`, `CONFIRM_REQUIRED` (409) from a source call | the site asks for a human check | skip; counts as needs-verification | `needs-verification` |
| `LOGIN_REQUIRED`, `AUTH` (401) with `causeCategory: 'source'` | the site wants a sign-in | skip; needs-verification | `needs-verification` |
| `UNSUPPORTED` (422) from a source whose manifest declares `network.mode`, `imageNetwork.mode` or `media.mode` `'browser'` | browser mode without M6 | skip | `error`, `unsupported` |
| `UNSUPPORTED` (422) otherwise | a capability the plugin does not declare, a source left out of a search | skip | unchanged |
| `BLOCKED` (403), `PRIVATE_ADDRESS` (502), `RATE_LIMITED` (429) from a source call | refused by the site or by upstream's address rules | skip | `error`, `blocked` |
| `NETWORK`, `HTTP` (502) | nothing usable answered | skip | `error`, `unreachable` |
| `TIMEOUT` (504) | | skip | `error`, `timeout` |
| `PARSE` (502), `INCOMPATIBLE`, `INVALID_MANIFEST` (422) | the plugin no longer fits the site or the host | skip | `error`, `outdated` |
| `CONFIG` (409) | source disabled, not installed, or replaced during the call | skip (R9-R11: see the route) | unchanged |
| `NOT_FOUND` (404), `causeCategory` other than `'not_found'` | that item does not exist on that source | item absent | unchanged |
| `CANCELLED` (499) | the outer request went away | nothing | unchanged |
| `NOT_FOUND` (404) with `causeCategory: 'not_found'` (J2), `AUTH` (401) with `causeCategory: 'auth'` (J1), `BAD_REQUEST` (400) | JFox built a wrong inner request | 500 `INTERNAL` | unchanged |
| 429 `RATE_LIMITED` on an inner call's own bucket | impossible within budgets (§2.5) | 503 `UNAVAILABLE` | unchanged |

Install-path codes are mapped in §5.1 and §5.3 (`CONFIRM_REQUIRED` from `/source-packages/install` can only mean a JFox defect, since JFox always sends `confirmed: true`: 500 `INTERNAL`).

**Aggregation** for fan-out routes (R6 live lookup, R7, R8): the result is the union of what succeeded. When nothing succeeded and nothing can be answered from the index: any needs-verification → 409 `VERIFICATION_REQUIRED`; else 503 `UNAVAILABLE`. A call still running at the route's deadline counts as failed for the aggregation; it is not a health observation. R4 never fails for source errors (Home shows what it has).

**JFox code → `ApiErrorCode`** (`apps/ui/src/data/http/errors.ts`; by `error.code` first, then by status):

| Code | `ApiErrorCode` |
| --- | --- |
| `NOT_FOUND` from a JFox route (`causeCategory: 'request'`, which every JFox `NOT_FOUND` carries) | `not-found` |
| `BAD_REQUEST`, `CONFLICT` | `invalid` |
| `VERIFICATION_REQUIRED` | `needs-verification` |
| `THROTTLED` | `throttled`, `retryAfterMs = details.retryAfterMs` |
| everything else (`NOT_FOUND` from J2, `UNSUPPORTED`, `LOCKED`, `RATE_LIMITED`, `AUTH`, `INTERNAL`, `INTERNAL_ERROR`, `UNAVAILABLE`, any other code or 4xx/5xx), a failed `fetch`, a timeout, a body that is not the expected JSON | `unavailable` |

`ApiError.message` is `<code> <requestId>` so a failure in the UI can be found in `logs/app.log`.

### 2.3 Route reference

Bucket: the upstream rate-limit bucket the outer request is counted in (`index.ts` hook: GET/HEAD and `/api/v1/search` read; other methods write; paths starting `/api/v1/media` media). Inner: maximum inner calls per request, with bucket letters (r read, w write, m media). Plugin: maximum network requests to a source's site or CDN the request can cause (plugin invocations, and the HLS master reads upstream makes to list variants). Audience `computer` where marked; every other route `any`. Types are in Appendix C.

**S1 `GET /__jfox/env.json`** (a static file, not a route; every build) → 200 `BackendEnv` `{ "backend": "jfox", "version": 1 }`, `cache-control: no-store`. Tells a page that it was served by JFox (§6).

**R1 `GET /api/v1/jfox/catalog`** → 200 `CatalogResponse`. Bucket r. Inner 0. Allowed while locked.

**R2 `GET /api/v1/jfox/catalog/features?kind=<ContentKind>&since=<revision>`** → 200 `FeaturesResponse`. Without `since`, or with a `since` older than the oldest revision the change log still covers (`meta.changes_from`): `mode: 'full'`, every title of the pool. `since` equal to the current revision: `mode: 'unchanged'`. Otherwise `mode: 'changes'`: `upserted` = features of every title changed after `since` that is in the pool now, `removed` = ids changed after `since` that are not. The pool: every title of the kind that is not superseded and has at least one work of an installed source (§3.4). Bucket r. Inner 0. 400 for an unknown kind or a `since` that is not a non-negative integer.

**R3 `GET /api/v1/jfox/catalog/vocabulary?kind=&since=`** → 200 `VocabularyResponse` (`unchanged: true` when `since` equals the current revision, which counts the names learnt too): people, series, directors, studios, genres of the pool and of the name store (`entities.ts`), sorted, unique: every name of each, whatever the language; `codeLabels` = labels of the pool's codes (`parseCode(code).code.label`); `kinds`. Bucket r. Inner 0.

**R3b `GET /api/v1/jfox/catalog/facets?kind=`** → 200 `FacetsResponse`: the values of Find's filters, from the sources' own lists, the pool and the name store, each thing once by its name for the language; the sources have 12 s. Bucket r. Inner 12 r.

**R3c `GET /api/v1/jfox/catalog/facets/search?kind=&facet=studio|person&q=`** → 200 `FacetSearchResponse`: at most 60 studios or people with `q` in one of their names, found by the sources (8 s) or known here. Bucket r. Inner 6 r.

**R3d `GET /api/v1/jfox/actresses?q=&sort=popular|count&cursor=&limit=`** → 200 `ActressesResponse`: the directory of performers from the sources' ranking boards, everybody once, page by page. Bucket r. Inner 10 r.

**R3e `GET /api/v1/jfox/catalog/names?since=`** → 200 `NamesResponse` (`unchanged: true` when `since` equals the current revision): `groups`, the names that belong together, two or more in each, so that the UI compares names as the backend does and chooses the one to show. The same in every language. The topic `names` (R24) says when to ask again. Bucket r. Inner 0.

**R4 `GET /api/v1/jfox/home?kind=`** → 200 `HomeResponse`. `latest`: items of `GET /api/v1/discovery?limit=24` absorbed into the index (§3.1, §3.5), as titles, in shelf order, each title once, at most 24; `chart: []`. When the inner call answers an error (upstream throws when every feed failed), R4 answers `{ latest: [], chart: [] }`. Never writes health: upstream caches discovery with its per-source statuses (10 min in memory, 30 min on disk). Bucket r. Inner 1 r. Plugin: one `feed` per enabled feed-capable source when upstream's cache is cold.

With `category=` (a genre, by any of its names), `feed=` or `cursor=` (`nextCursor` of the answer before) R4 reads the sources' own pages of it, at most 24 r: all sources at once, in the order of the sources, and every title of every source exactly once. What an answer has no room for (48 titles in the first) comes in the next. Once a source has given titles the others have 1.5 s left; one that takes longer is not asked again, its titles are in a later answer. A source that fails is left out. A genre no source has a page of shows the titles of the pool known to be of it.

**R4b `GET /api/v1/jfox/home/shelves?kind=&source=`** → 200 `HomeShelvesResponse`: today's most popular titles, shelves by feed and by genre, and studios; a shelf that goes on has a cursor for R4. Kept 10 min. Bucket r. Inner 24 r.

**R5 `POST /api/v1/jfox/titles/summaries`** `SummariesRequest` (1 to 2000 ids, each 1-512 chars) → 200 `SummariesResponse`: in the order asked, unknown ids left out, superseded ids answered by their canonical title (§3.2). Bucket w. Inner 0.

**R6 `GET /api/v1/jfox/titles/:id`** → 200 `TitleResponse` (`title: null` when unknown). Steps: resolve (§3.2); if not found and `normalizeCode(id)` is a code, live lookup for that code (§3.9 step 2 with `limit: 5`, at most 2 r); if found, refresh stale details (§3.7, at most 3 r, in parallel). The route answers by 25 s after it started: details not back by then are answered from stored values. Bucket r. Inner 5 r. Plugin: per searching source and scope at most `ceil(5 / page size)` searches (1 on the mock), plus 3 details.

**R6b `POST /api/v1/jfox/titles/:id/similar/more`** `MoreSimilarRequest` → 200 `MoreSimilarResponse`: more titles like one, each with the reason: those the source relates to it, then those with the same people (two), of the same genres (three, each with the pages of all sources that have it, in the order of the sources) and of the same studio. Bucket w. Inner 16 r; 15 s.

**R7 `POST /api/v1/jfox/titles/search`** `SearchRequest` (`TitleQuery`: at most 32 tokens, string values 1-256 chars, `limit` 0-2000 default 2000, `offset` ≥ 0, `shown` at most 2000 ids of 1-512 chars) → 200 `SearchResponse`. The sources' lists of what is asked for (§3.9: pages of names and genres, else searches for words) are read on, at most 4 calls at a time per source, then the index is searched. Waiting ends when there is enough, after 1.5 s with enough from the others, after 5 s with something new, or 30 s after the start; what is still on its way comes with the next request. `hasMore: true`: a list goes on. `unanswered: true`: a source did not answer and there is room for what it has (absent otherwise). 409 or 503 only when no list could be read and the index has no match. Bucket w. Inner 60 r.

**R8 `GET /api/v1/jfox/titles/:id/streams?episode=<id>`** → 200 `StreamsResponse` (`[]` when the title has no work on an enabled, non-browser video source). 404 for an unknown title or an episode id that is not the film's. For each work of the title on an enabled video source that is not browser-mode and declares `capabilities.videos`, in source order, at most 4 works, all in parallel: the chapter id known (`works.chapter_id`) or one inner `GET /works/:s/:w/chapters`, then one inner `GET /works/:s/:w/media-choices/:chapter`. The route answers by 25 s after it started with the works that have answered. Result cached per (session, title) for 10 min; a source's entries are dropped by the internal invalidation of §3.4 (install, update, removal, enabling or disabling, or its health turning bad), never by other health changes. Bucket r. Inner 8 r. Plugin: per work at most one `detail()` (upstream's `/chapters` loads the detail when it has no chapter rows), one `videos()` and one HLS master read per HLS stream.

**R9 `GET|HEAD /api/v1/jfox/play/:streamId`** → 307 `Location: /api/v1/media/<token>`, `cache-control: no-store`, empty body. Errors in the envelope: 404 unknown stream, unknown work, or source removed; 409 `CONFLICT` (`source-disabled`); 409 `VERIFICATION_REQUIRED`; 503. Algorithm in §4.2. Bucket r. Inner 1 r + 4 m. Plugin: 2 `videos()` and their HLS master reads.

**R10 `GET /api/v1/jfox/covers/:titleId`** → 307 `Location: /api/v1/media/direct/<authorizationId>` (`cache-control: no-store`). 404 when the title has no cover work, its source is disabled or removed, or the stored work has no cover address (`catalog.work(source, workId).cover` is not a non-empty string; JFox does not ask the plugin). Otherwise in-process `core.catalog.presentWork(work, sessionOf(...))` (§3.6). Cached per (session, title) 20 min. Bucket r. Inner 0. Plugin: at most one `detail()`, made by upstream's media route after the redirect when the stored cover address no longer answers (its refresh).

**R11 `GET /api/v1/jfox/stills/:titleId/:index`** (`index` 0-11) → 307 to `/api/v1/media/direct/<authorizationId>`; 404 when there is no such still or the still source is disabled or removed. Inner `GET /works/:s/:w/content` (added to the internal list), cached whole per (session, work) for 20 min and serving every index from that one answer; when its `images` and `thumbnails` are both empty (upstream keeps them in memory only), inner `GET /works/:s/:w` (detail, a source call) and `content` again. Uses `images[index].mediaAuthorization` when `images` is not empty, else `thumbnails[index].mediaAuthorization`. Bucket r. Inner 3 r. Plugin 1 `detail()`.

**R12 `GET /api/v1/jfox/sources`** → 200 `SourcesResponse`, upstream's order. Inner `GET /api/v1/sources?limit=200`. Mapping in §5.4. Bucket r. Inner 1 r.

**R13 `POST /api/v1/jfox/sources/:id/enabled`** `{ enabled: boolean }` → 200 `SourceResponse`. Audience computer. Inner `POST /api/v1/sources/:key/enable {enabled, requestKey}` (upstream revokes the source's media grants and authorisations), then `GET /api/v1/sources/:key`. 404 for an unknown id. Drops JFox's session caches for the source; emits `sources`. Bucket w. Inner 1 w + 1 r.

**R14 `POST /api/v1/jfox/sources/:id/check`** `{}` → 200 `SourceResponse`. Audience computer. Inner `GET /api/v1/sources/:key`, then at most one probe (§5.5). Emits `sources` when health changes. Bucket w. Inner 2 r. Plugin: 1 feed page, or for a metadata source a search for a code it should know (normally 1 page; at most 20 when the site does not return it).

**R15 `POST /api/v1/jfox/sources/:id/verify`** `{}` → 422 `UNSUPPORTED`, `details.reason: 'verification-window'` (404 for an unknown id). Audience computer. Inner 0. Replaced in M7.

**R16 `DELETE /api/v1/jfox/sources/:id`** (no body) → 204. Audience computer. Inner `DELETE /api/v1/sources/:key {requestKey}`; then the source's rows leave `works` (titles that keep no work stay as orphans, §3.4); session caches for the source dropped. Emits `sources`. Bucket w. Inner 1 w.

**R17 `POST /api/v1/jfox/repositories/inspect`** `{ address }` → 200 `InspectResponse` (`RepositoryCheck`). Audience computer. 400 when the address is not an `https:` URL without credentials, port or fragment, at most 2048 chars. Algorithm in §5.1; answers by 90 s. Bucket w. Inner 1 r (`GET /sources`) + 1 w (`/source-packages/repository`) + 16 w (`/source-packages/repository-preview`). Plugin 0 (the index and the scripts are fetched by upstream from the repository host; scripts are inspected in the sandboxed runner, never run against a site).

**R18 `POST /api/v1/jfox/repositories/install`** `{ address, ids }` (1 to 16 ids) → 200 `InstallResponse` (the sources installed or updated, after the install). Audience computer. 409 `CONFLICT` when an id was not in the last inspection of that address, its state is not `new` or `update`, it fails the browser rule, the installed version changed since, or an expired candidate could not be renewed with the same bytes; 400 when `ids` is empty or repeats an id. Algorithm in §5.3; answers by 90 s. Emits `sources`. Bucket w. Inner 2 r + 48 w (1 repository re-read, 16 re-previews, 16 installs, 15 undos).

**R19 `GET /api/v1/jfox/lock`** → 200 `AppLockStatus`. Inner 0. Allowed while locked.

**R20 `POST /api/v1/jfox/lock/verify`** `{ passcode }` → 200 `{ ok: boolean }`; 429 `THROTTLED` during a wait. Allowed while locked.

**R21 `POST /api/v1/jfox/lock/passcode`** `{ passcode: string | null, current?: string }` → 200 `AppLockStatus`; 400 `BAD_REQUEST` (`current` wrong, or new passcode not `^\d{4,8}$`); 429 `THROTTLED`. Audience computer. Allowed while locked (it refuses anyway without the right `current`).

**R22 `POST /api/v1/jfox/lock/unlock`** `{ passcode }` → 200 `AppLockStatus` (`locked` says whether it worked; nothing is checked during a wait). Allowed while locked.

**R23 `POST /api/v1/jfox/lock/lock`** `{}` → 200 `AppLockStatus`. Allowed while locked.

Lock rules (R19-R23) are those of `MockApi`'s `createLockMock` and the `Api` comment: 4-8 digits; after 5 wrong passcodes in a row nothing is checked for 30 s, then 60 s, 5 min, 15 min after each further wrong one; a right one resets the count; the wait survives a restart; a set passcode locks the app at start; `app-lock` is emitted on lock, unlock, passcode change and when a wait starts. Storage: the asynchronous `crypto.scrypt` (`N=32768, r=8, p=1, maxmem: 64 * 1024 * 1024`, 16-byte salt, 32-byte key; it runs on libuv's thread pool, so the main process, which also serves media, never blocks on it; Node's default `maxmem` of 32 MiB refuses these parameters), compared with `timingSafeEqual`, stored as `scrypt$32768$8$1$<salt b64u>$<key b64u>` in `app_lock`. `retryAfterMs` is measured when the status is read. `biometrics: false`.

**R24 `GET /api/v1/jfox/events`** → 200 `text/event-stream; charset=utf-8`, `cache-control: no-store`, the JFox CSP header set by the route (it hijacks the reply, so the J3 onSend hook does not run). First line `retry: 2000`. Each change: `event: change` / `data: {"topic":"sources"}`; `names` is sent once the names have been quiet for 300 ms. A comment line `: keep-alive` every 25 s. Every open stream is ended when the backend stops (otherwise `app.close()` would wait). Allowed while locked. Bucket r (once per connection). Inner 0.

### 2.4 Types

`apps/ui/src/data/http/wire.ts` (Appendix C) is the one definition of every request and response above. It imports the model types from `../types`. The backend sees it through the generated snapshot (§7.3).

### 2.5 Inner-call budget against the M5 rule

The M5 rule (plan "In-process calls", asserted by `app/test/in-app/shell.test.mjs`): an outer request is counted once, in the caller's bucket; its inner calls carry a remote address of their own (`127.1.x.y`, one per outer request, `ShellHooks.inner`), so they are counted in that address's buckets and never against the caller. Upstream's ceilings per address and minute: 2,400 read, 600 write, 12,000 media, 15 login. A route is within the rule when its worst case per bucket stays under those ceilings, which every row does.

| Route | Outer bucket | Max inner (r / w / m) | Max plugin requests | Notes |
| --- | --- | --- | --- | --- |
| R1, R2, R3, R3e, R15, R19-R24 | r or w | 0 | 0 | |
| R3b facets, R3c, R3d | r | 12, 6, 10 / 0 / 0 | 1 list or page per call | 12 s, 8 s |
| R4 home | r | 1 / 0 / 0 | 1 feed per feed source | upstream discovery cache; no health |
| R4 by genre, feed or cursor; R4b shelves | r | 24 / 0 / 0 | 1 page per call | 1.5 s for the slower sources (R4) |
| R5 summaries | w | 0 | 0 | |
| R6 title | r | 5 / 0 / 0 | `ceil(5 / page)` per searching source and scope (lookup) + 3 details | lookup only for an unknown code; 25 s |
| R6b similar | w | 16 / 0 / 0 | 1 page per call | 15 s |
| R7 search | w | 60 / 0 / 0 | one page of a list per call | 4 calls at a time per source; lists kept 10 min; 30 s |
| R8 streams | r | 8 / 0 / 0 | per work (≤ 4): 1 detail + 1 videos + HLS masters | 10-min per-session cache; 25 s |
| R9 play | r | 1 / 0 / 4 | 2 videos + their HLS masters | usually 1 m (renew); single-flight |
| R10 cover | r | 0 | 1 detail (upstream's refresh after the redirect) | in-process |
| R11 still | r | 3 / 0 / 0 | 1 detail | content cached per (session, work) |
| R12 sources | r | 1 / 0 / 0 | 0 | |
| R13 enabled | w | 1 / 1 / 0 | 0 | |
| R14 check | w | 2 / 0 / 0 | 1 (metadata search: ≤ 20 pages) | |
| R16 remove | w | 0 / 1 / 0 | 0 | |
| R17 inspect | w | 1 / 17 / 0 | 0 | 16 previews at most, 4 in parallel, live ones reused |
| R18 install | w | 2 / 48 / 0 | 0 | re-preview of expired candidates, installs, undo |

Enforcement: the budget column is the `budget` argument of `hooks.inner`; every BACKEND route test asserts the delta of `hooks.innerCalls()` against it for the worst path it exercises, and the plugin column against the mock's `/log`.

Double-pass check for M8 (BACKEND, in `app/test/jfox/budget.test.mjs`): 2,400 `GET /api/v1/jfox/sources` within one minute from one caller all answer 200 (each makes one inner call), the 2,401st answers 429 `RATE_LIMITED`, and no inner call was ever refused.

---

## 3. Title model

### 3.1 Where titles come from

Every upstream work JFox sees passes through one function of the title service, `absorb(source, items, level)`:

| Inner call | Items | Level |
| --- | --- | --- |
| `GET /discovery` (R4) | `shelves[].items` | 1 (list) |
| `POST /search` scope `all` (R6, R7) | `items` | 1 |
| `POST /search` scope `metadata` (R6, R7) | `items` | 1 |
| `GET /works?source=&feed=` (R14 probe) | `items` | 1 |
| `GET /works/:s/:w` (R6, R11) | the work | 2 (detail) |
| `GET /works/:s/:w/chapters` (R8) | chapter ids only | (chapters) |

**Filter.** An item is absorbed only when its presented `mediaKind` is `'video'` (upstream fills it from the plugin, else from the stored work, else from `manifest.type`) and its source's `manifest.type` is `'video'` and `manifest.category` is not `'anime'`. Everything else (comics, novels, posts, audio, animation) is ignored: it never enters the index, Home, search, the features pool or the vocabulary. The category is stored per work (`works.category`) so a later content kind can be told apart (owner decision 14).

Role of a work: `metadata` when the source's manifest has `metadataOnly: true`, else `video` (registry, read in-process). Kind: `live-action` for every title in M8 (`getCatalog().kinds` is `['live-action']`).

### 3.2 Identity

- **Code.** `codeGiven = item.workCode` (upstream puts a metadata source's `code` into `workCode` too: `catalog.ts`, `loadDetail`). `key = normalizeCode(codeGiven, { labels })` from `@jfox/codes`, with `labels` = labels of the codes already in the index plus the given code's own letter prefix (`/^[A-Za-z]+/`, upper-cased): a code the source states is a code even when its label is short or looks like a word. A work with a key belongs to the title whose id is that key (`MOCK-101`), created on first sight.
- **No code given.** Only if the item has no `workCode`: `parseCode(item.title, { labels, onlyKnownLabels: true, minConfidence: 0.8 })`; a key found that way is used as above. Otherwise the work is a title of its own: id `~<source>~<base64url(workId)>` (never a code, because codes never start with `~`).
- **Ids never change.** A work first seen without a code and later seen with one (a list without `workCode`, a detail with it) is moved to the coded title; its old title keeps its id with `superseded_by` set to the coded id. A later observation without a code never clears `code_given` and never moves a work back. R5 and R6 answer a superseded id with the canonical title (its own id); lists, search, features and vocabulary leave superseded titles out. This case is rare (a source whose lists omit codes its details carry); see owner decision 11.
- **Lookup by id** (R5, R6, R8-R11): exact id, following `superseded_by` to the end; else `normalizeCode(id, { labels })` against `titles.code`; else unknown.
- **Codes library changes.** `meta.codes` holds the SHA-256 of the built `@jfox/codes` bundle (`app/shared/codes/index.js`). At start, when it differs, every work's key is computed again from `code_given`; a title whose key changes gets a new canonical title, and the old one gets `superseded_by`, so ids already stored by the UI keep resolving. One transaction; `revision` bumped; `meta.codes` updated.

### 3.3 Fields and precedence

Fields read from an upstream work (presented by upstream, see `content-model.ts` `publicMetadata` for the kept keys). Each is read only if present with the right type; anything else is `null` or empty.

| Title field | From the work |
| --- | --- |
| `name` | `title` under the language key of the source's `manifest.language` (`'ja'` when absent): `{ ja: 'カラーバーの午後' }` |
| `cast` | `actors` (string[]); else labels of tags with namespace `cast`, `actor`, `actress` |
| `series` | `series` (string); else the first tag label with namespace `series` |
| `studio` | `studio`; else `publisher` |
| `director` | `director` |
| `genres` | labels of tags with namespace `genre` or `tag`; for a metadata source also plain string tags |
| `releaseDate` | `releaseDate`, else `uploaded`, as `YYYY-MM-DD` (the first 10 characters of an ISO date; anything else `null`) |
| `runtimeMinutes` | `duration`: a number is seconds (`round(s / 60)`, `null` when 0); a string with `(\d+)\s*(分|min)` is minutes |
| cover | the work has a cover when the presented item carries `coverAuthorization` |
| stills | count of `images` (metadata detail) or `thumbnails` (video detail) at level 2, at most 12 |
| chapters | `chapters` items: the first chapter id and the count |

Precedence per field, over the title's works: metadata role before video; level 2 before level 1; then source order (registry list order); then the most recently seen. The first non-empty value wins. A level-1 observation never overwrites a value a level-2 observation set on the same work. Cover: the first work with a cover in that order. Stills: the first work with stills, same order.

`TitleSummary` from the index: `id`, `kind`, `code` (the key or `null`), `name`, `cast`, `series`, `releaseDate`, `runtimeMinutes`, `cover: { palette: null, imageUrl: '/api/v1/jfox/covers/<id>' | null }`, `subtitles: null`, `episodeCount: null`, `coverage: null`. `TitleDetail` adds `studio`, `director`, `genres`, `stills: [{ palette: null, imageUrl: '/api/v1/jfox/stills/<id>/<n>' }…]`, `episodes: []`; `similar` is added by `HttpApi`.

**Films only in M8.** Every title is a film. A video work with more than one chapter (parts) offers its first chapter's streams only (owner decision 2).

### 3.4 Storage: `<userData>/jfox.sqlite`

What exists today: M3 set up only upstream's `AppDatabase` (`<userData>/data/web.sqlite`, upstream schema, owned by the vendored code); the shell's `settings.ts` already names `jfox.sqlite` as arriving with M8, and the startup self-test proves node:sqlite with WAL. Upstream's `works` table is not a usable title index: it is per source, its schema follows upstream, and JFox must not write it.

Opened by the backend with `node:sqlite` `DatabaseSync` in WAL mode, `foreign_keys=ON`, writes in `BEGIN IMMEDIATE` transactions. Schema version 1:

```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- rows: ('schema', '1'); ('revision', '<integer>'), bumped by every change to titles or works that alters a
-- summary, the features pool or the vocabulary; ('changes_from', '<integer>'), the oldest revision the change
-- log still covers (R2); ('codes', '<sha256 of the @jfox/codes bundle>') (§3.2).

CREATE TABLE titles (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('live-action', 'animation')),
  code          TEXT UNIQUE,                       -- canonical key, NULL for an uncoded title
  superseded_by TEXT REFERENCES titles(id),
  name_json     TEXT NOT NULL DEFAULT '{}',        -- merged fields (§3.3), materialised on every change
  cast_json     TEXT NOT NULL DEFAULT '[]',
  series TEXT, studio TEXT, director TEXT,
  genres_json   TEXT NOT NULL DEFAULT '[]',
  release_date  TEXT,
  runtime_minutes INTEGER,
  cover_source TEXT, cover_work_id TEXT,
  still_source TEXT, still_work_id TEXT, still_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE works (
  source TEXT NOT NULL, work_id TEXT NOT NULL,
  title_id TEXT NOT NULL REFERENCES titles(id),
  role  TEXT NOT NULL CHECK (role IN ('video', 'metadata')),
  category TEXT NOT NULL,                          -- the source manifest's category at absorption
  level INTEGER NOT NULL CHECK (level IN (1, 2)),
  code_given TEXT,
  name TEXT, name_lang TEXT, cast_json TEXT, series TEXT, studio TEXT, director TEXT, genres_json TEXT,
  release_date TEXT, duration_seconds INTEGER,
  has_cover INTEGER NOT NULL DEFAULT 0, still_count INTEGER NOT NULL DEFAULT 0,
  chapter_id TEXT, chapter_count INTEGER,
  seen_at TEXT NOT NULL, detail_at TEXT,
  PRIMARY KEY (source, work_id)
);
CREATE INDEX works_title ON works(title_id);

-- One row per title changed in a revision (R2 deltas). Kept to the newest 20,000 rows;
-- pruning raises meta.changes_from.
CREATE TABLE changes (
  revision INTEGER NOT NULL, title_id TEXT NOT NULL,
  PRIMARY KEY (revision, title_id)
);

CREATE TABLE source_health (
  source TEXT PRIMARY KEY,
  health TEXT NOT NULL CHECK (health IN ('ok', 'needs-verification', 'error', 'unknown')),
  problem TEXT CHECK (problem IN ('unreachable', 'timeout', 'blocked', 'outdated', 'unsupported')),
  checked_at TEXT
);

CREATE TABLE app_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  passcode_hash TEXT, length INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0, wait_until INTEGER NOT NULL DEFAULT 0
);
```

- **Orphans.** When a source is uninstalled (R16, or found missing at start or after any source write by comparing with the registry), its `works` rows go. A title left without works is kept (Library and history still name it) and leaves the pool, search, vocabulary and Home (R2 lists it in `removed`). A title whose works all belong to disabled sources stays in the pool and search (its metadata is still true); only its streams go.
- **Session caches** (memory, never on disk): streams per (session, title), play state per (session, stream), cover authorisations per (session, title), `content` answers per (session, work), the lists live searches have read (10 min), the live install candidates per (address, key). Bounded: 64 sessions, LRU. Dropped for a source on install, update, rollback, removal, enabling or disabling of that source, and when its health turns from `ok` or `unknown` to `needs-verification` or `error` (its cached streams would no longer play). This internal invalidation is separate from the `sources` event, which also fires on every other health change and drops nothing.
- **Cursors** (memory, 6 h) of Home (R4), the directory (R3d) and similar titles (R6b, 10 min) are never dropped with these caches: a list that is being read goes on after a change of language, when a source fails and when one is changed, disabled or removed, with what the others have. Titles of a removed source are left out.
- **Not stored:** origin addresses of media or covers, tokens, authorisation ids (all upstream memory, as today).

### 3.5 Absorbing

`absorb` applies the filter (§3.1), upserts `works`, re-materialises each affected title (§3.3), applies §3.2 moves, bumps `revision` and writes `changes` rows only on a real change, all in one transaction per inner response. Health of the source is updated from the call's outcome when it was a source call (§2.2).

### 3.6 Covers and stills

`imageUrl` values are stable same-origin addresses; the session-bound part is resolved at request time (R10, R11) and redirected to upstream's `/api/v1/media/direct/:authorizationId`, which checks the session and fetches the image with the plugin's declared image headers and no cookies. Covers use the in-process `catalog.presentWork(work, sessionId)` because no upstream route presents a stored work without invoking the plugin; this is the only in-process call that creates state (an image authorisation bound to the caller's session). R10 calls it only when the stored work has a cover address, so a page of covers never turns into a burst of plugin detail calls; an expired address is refreshed by upstream's media route (one `detail()`), as for any cover. A test proves that a cover address resolved for session A answers 404 for session B. CSP `img-src 'self' data: blob:` holds: both hops are same-origin.

### 3.7 Refresh

- Level-1 data is refreshed whenever a list or search shows the work again.
- Details (level 2): R6 loads, in parallel, the detail of the title's first metadata work whose source declares `capabilities.metadataDetail` (upstream's detail route calls `metadataDetail` for a metadata-only plugin) and of its first two video works whose sources declare `capabilities.detail` (source order), when `detail_at` is null or older than 24 h. R11 asks for a detail under the same rule. A source that does not declare the capability is never asked. Failures leave the stored values and update health.
- Live lists (§3.9): each is kept for 10 min after its last page came and goes on where it was; 30 s for the page of a name that had nothing on it, and for a list whose first page never came.
- Discovery: upstream's own cache (10 min memory, 30 min disk), statuses included; that is why R4 never writes health.
- No background work in M8: nothing runs without a request (owner decision 5 on enrichment).

### 3.8 Home and recommendations

`HttpApi.getHomeFeed({ kind, signals })`:

1. R2 features (with `since` = the cached revision; `changes` are merged into the cached pool: upserted replaced or added, removed dropped) and R4 home, in parallel.
2. The recommender: `HttpApi` keeps one per kind, built with a fresh `recommenderCache()` from `data/recommend.ts` whenever that kind's revision changes (the old one is dropped; `recommenderCache` itself never evicts, so it must not be keyed by revision). `recommend(toSignals(signals), { limit: 20, popularity: chart ids })`; a ranking whose basis is `popularity` gives no recommendations (exactly `MockApi`'s rule). Reasons through `tasteReason`.
3. `fromFollows`: `followedReleases(pool, follows, { now, days: 90, hidden, limit: 20 })` from `data/feed.ts`: titles of the pool matching a follow of `signals.follows` (person in `cast`, `series`, `studio`, `director`; follows of another content kind ignored) released within the last 90 days, newest first, hidden ones left out, each with its follow.
4. One R5 call for the summaries of recommendations, `fromFollows` and the titles reasons name.
5. Ordering of recommendations with subtitles first (none in M8), the library's order kept within each.
6. `latest` = R4 `latest` without hidden ids; `chart` = R4 `chart` (`[]`).

`data/feed.ts` (new, shared) holds steps 2 and 5, `followedReleases`, and `similar`, as functions that take their input lists: `MockApi` passes its fixture follow releases (`FEEDS[kind].fromFollows`, unchanged, so the demo's 关注的新作 shelf keeps its two titles whatever today's date is) and keeps its chart; `HttpApi` passes the pool and `followedReleases`. `TitleDetail.similar` is `similarTo(id, { limit: SIMILAR_LIMIT, exclude: hidden })` over the pool, reasons through `similarityReason`, summaries through R5; `[]` when the title is not in the pool.

The signals never leave the client.

### 3.9 Search semantics (R7, and R6's live lookup)

1. **What is read live.** The values of `keyword`, `person`, `series`, `director`, `studio`, `genre`, `code` and `similarTo` tokens, each once whatever name it goes by. A list is one source's answer to one question: a page of a person, series, director, studio or genre (`GET /works?source=&category=`) where the source has one, otherwise a search for a word (`POST /search`, one source per call), for at most 8 words. A list belongs to the thing and not to the name used, so every name reads on in the same lists (`lists.ts`). A negated value is read too, up to 8 pages: what it finds is left out.
2. **How far.** Each list is read until the request has what it shows (`offset + limit`, at least 48, at most 1000). A page that fails is asked for again by the next request, which begins again at the first page when upstream has forgotten the place (a change of language clears its cursors). The same request made again is answered from what is known. What is `shown` counts as had: when its lists are forgotten they are read past it again, so that the answer has as many new titles as were asked for. The items are absorbed; the ids of the titles they became are the list's hits. (Upstream's `keywords` field is not used: it merges every keyword's items into one list and counts `limit` across all of them, so it cannot say which word found what.)
3. **Matching** on the index (pool rules of §3.4), every token, `negated` inverting:
   - `keyword`: the folded value (`foldText` of `@jfox/subtitle-core`) is in the code, a name, a cast member, series, studio, director or a genre; or the title is among the hits of the value.
   - `code`: `sameCode` (canonical keys equal; a variant never makes another title).
   - `person`, `series`, `director`, `studio`, `genre`: equality on the field; when the field is unknown (empty cast, `null` series…), being among the hits of the value counts.
   - `kind`: equality (`live-action` only in M8). A non-negated `kind` token wins over `query.kind`.
   - `releasedFrom`, `releasedUntil`, `minRuntime`, `maxRuntime`: as `MockApi` (unknown values never match).
   - `hasSubtitles`, `subtitleLanguage`, `dialogue`: no title has subtitles before M9, so they match nothing (and, negated, everything).
   - `similarTo`: as `MockApi`: anchors are titles whose series, id, code, name, cast, director or studio equals the value; a title matches when it shares a non-null series or director with an anchor.
   - `shown`, the titles a list shows already, are among the hits of every value that is wanted: they were found for it before, perhaps further down than the sources were read since. What is negated, and years, lengths, codes and kinds, still leave them out.
4. **Order:** `newest` (default; `releaseDate` descending, unknown last, then id); `relevance` exactly as `MockApi`'s `relevance()` (6 / 4 / 2 / 1 points, +0.5 with subtitles), ties newest; `dialogue` falls back to newest (no subtitles). In every order what is `shown` comes first, in its order, and what is new after it: 显示更多 never puts a title between others. The backend remembers no order; a list that is opened anew sends no `shown`.
5. **Total, offset, limit** after matching; `limit: 0` gives the total only.
6. **People, series, directors, studios and genres** go by any of their names (`entities.ts`):
   - A label of a title is of the name before its brackets: `佐藤桜 (はな)` is 佐藤桜, not another はな.
   - A source is asked for the page it has of somebody; the names (at most three) are searched for when no source has one. A page answered `NOT_FOUND` is forgotten until a source shows it again; one with nothing on it stays known and is asked again after 30 s. In both cases its source is searched for the names in the same request.
   - A title found by the names of a person whose cast is not known must have one of them in its own name: one in characters anywhere, one in Latin letters as whole words. A single Latin word (`Hana`) counts, and is searched for, only when there is no better name.

`apps/ui/src/data/mock/search.ts` (`matches`, `relevance`) is the reference for these semantics; the conformance suite checks them on both implementations (§8).

### 3.10 Zero sources (first run)

`getSources()` → `[]`; R4 → `{ latest: [], chart: [] }` and an empty features pool, so `getHomeFeed` → all lists empty; `searchTitles` → `{ titles: [], total: 0 }` (no live search: no source); `getTitle(code)` → `null`; `getStreams` of an unknown title → `not-found`. Nothing is sent anywhere. The UI shows the first-run state (change list, Home and Find).

---

## 4. The stable play address

### 4.1 Stream ids and `Stream` mapping

For each item of upstream `media-choices` (`{ id, label, quality, format, preferred, mediaAuthorization, mirrorAuthorizations }`):

- `id` = `<source>~<b64u(workId)>~<b64u(chapterId)>~<b64u(choiceKey)>`, `b64u` = base64url of UTF-8 without padding, `choiceKey` = `JSON.stringify([label, quality ?? null])` (upstream's own grouping key, `catalog.ts` `mediaChoices`). Deterministic: the same stream has the same id in every session and after a restart, so `?stream=`, progress and per-stream subtitle offsets keep working. At most 1024 characters.
- `sourceId` = source key; `sourceName` = `manifest.name`.
- `quality` = the plugin's `label` trimmed to 40 characters; a label that is only a resolution (`720P`) is written `720p`; with no label, `${quality}p`.
- `alignment` = `{ state: 'unknown', offsetMs: 0, confidence: null }` (no subtitles before M9).
- `durationMs` = the work's `duration_seconds × 1000`, or `null`.
- `playback` = `{ url: '/api/v1/jfox/play/<id>', mimeType: format === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4' }` (upstream gives `format: 'hls'` for HLS and nothing for MP4).
- Order: preferred first, then numeric quality descending, then HLS before MP4, then source order, then label.

Upstream `media-choices` is used and not the reader's `mediaChoices[]`: a second token from a reader choice plays the preferred stream instead of the chosen one (`packages/core/README.md`, upstream defect 6); `media-choices` authorisations refresh their own stream. A metadata-only source answers `media-choices` with 422 and is never asked.

### 4.2 Resolving R9

Per (session, streamId) the route keeps `{ authorization, issuedAt, tokensIssued, token, stale }`. Concurrent hits of the same (session, streamId) share one resolution (single flight): Chromium may ask the play address several times at once.

1. Parse the id. 404 unless: it parses, its source passes `isSourceKey` and is installed and not browser-mode, `(source, workId)` is a work in `jfox.sqlite`, and `chapterId` is that work's `chapter_id` or `'_'`. A crafted id therefore never makes a plugin look up an unknown work. A disabled source: 409 `CONFLICT` (`source-disabled`).
2. A token is cached and not stale: inner `POST /api/v1/media/:token/renew` (extends to now + 2 h, never asks the plugin). 200: answer 307 to `/api/v1/media/<token>`. 404: drop it, go on.
3. An authorisation is cached (from R8's response for this session, or from step 4 earlier): inner `POST /api/v1/media/tokens { source, resourceKey, authorizationId }`. Upstream's first token of an authorisation plays the address the plugin gave when the authorisation was made; each further token asks the plugin again (`videos()`) for a fresh address. So when `tokensIssued` is 0 and the authorisation is older than 30 s, JFox asks for two tokens and keeps the second (the first may carry a signed address that has already expired at the site); otherwise one. 200: cache, 307. 404 (authorisation expired: 60 min unused, 30 min after each token): drop it, go on.
4. Inner `GET /works/:s/:w/media-choices/:chapter` (a source call), pick the item whose `choiceKey` matches (none: 404), take its authorisation (`issuedAt` now), then step 3 once more. Upstream errors map by §2.2 (needs-verification → 409 `VERIFICATION_REQUIRED`, other source errors → 503).

### 4.3 Renewal, seeking, switching, recovery, revocation

- **Renewal.** A token lives 2 hours and every media read moves the end to 2 hours from then (`media.ts`); a playing token never expires. Each hit of the play address renews too.
- **Seeking.** MP4: the element follows the 307; range requests go to `/api/v1/media/<token>` (206) or, if Chromium asks the play address again, get a renewed redirect (one media-bucket inner call). HLS: hls.js loads the play address once; every playlist, key and segment address in the rewritten playlist is `/api/v1/media/<token>?resource=<id>`, so seeking never touches the play address.
- **Switching stream.** Another stream id is another play address; the UI's player already carries the position into the new clock.
- **Recovery from an expired origin address.** Upstream's media proxy does not refresh an expired signed address by itself (`packages/core/README.md`, item 5): a media read answers 502 `AUTH` while the token stays valid. Signed addresses can expire during playback (the mock signs for 60 s by default, real CDNs for minutes), for playlists, keys and segments alike. JFox therefore watches answers of `GET|HEAD /api/v1/media/:token` with an `onResponse` hook added in the `configure` stage: a status ≥ 400 other than 416 (a range past the end) and 499 (the reader went away) for a token JFox issued marks that cache entry `stale`. The next hit of the play address skips step 2 and asks for a new token on the same authorisation (step 3, `tokensIssued` > 0), which calls `videos()` once and yields a fresh address, exactly the recovery the core README prescribes. The UI retries automatically after a media error with the same play address and the position kept; its retry budget is one, and it is restored once the stream has played 30 s since the last recovery, so every expiry window gets its own recovery and a stream that fails at once still stops after one retry (change list).
- **Revocation.** Disabling, updating, rolling back or uninstalling a source makes upstream revoke every token and authorisation of that source (`sourceWrite`: `media.revokeSource`, `catalog.revokeSource`). JFox drops its session caches for the source in the same request. The play address then answers 409 `CONFLICT` (disabled) or 404 (removed); the media URL of an old token answers 404. A session that ends (12 h, or logout) takes its tokens with it; the next request gets a new session and the play address resolves again.

---

## 5. Sources: add, update, enable, check, remove

### 5.1 Inspect (R17)

1. Validate the address (`https:`, no credentials, no port, no fragment, ≤ 2048 chars) or 400. The UI already turns `plugins.example/list` into `https://…` and refuses credentials (`screens/sources/logic.ts`).
2. Inner `POST /api/v1/source-packages/repository { url }` → `{ url, entries, failures }` (`url` is the canonical address used from here on). `BLOCKED`, `PRIVATE_ADDRESS`, `NETWORK`, `TIMEOUT`, `HTTP` (a non-2xx answer) → `{ status: 'problem', problem: 'unreachable' }`. `BAD_REQUEST`, `INVALID_MANIFEST`, `PARSE`, `CONFIG` 413 (an index over 2 MiB) → `unreadable`. Zero entries and zero failures → `empty`. More than 16 entries and failures together → `too-large` (owner decision 3).
3. Inner `GET /api/v1/sources` for what is installed (key, version, `candidate.sha256`, `manifest`); the registry record's `origin` in-process.
4. Per index entry, without a preview when the answer is known:
   - installed with the same SHA-256 → `installed` (hosts and permissions from the installed manifest, `current` = its version);
   - installed from another origin (`origin.repository ?? origin.url` is not the canonical address, or there is no origin) → `rejected`, `rejection: 'other-repository'`: a repository never replaces a source that came from somewhere else;
   - `minAppVersion` above `PLUGIN_COMPATIBILITY_VERSION` (0.16.1) → `incompatible`, `requires: null` (the plugin's compatibility version is not a JFox version, so no number is shown).
   Each key in `failures` (`INVALID_ENTRY`, `DUPLICATE_SOURCE`) → a `rejected` row (`rejection: 'checks'`, `id` and `name` = the key, `version: ''`, no hosts or permissions), so nothing in the index disappears without a trace.
5. Every other entry needs a candidate. JFox reuses the one it holds for (canonical address, key) when the index entry's SHA-256 and version are unchanged, the installed version still equals the candidate's `currentVersion`, and its `expiresAt` is more than 60 s away. Otherwise inner `POST /api/v1/source-packages/repository-preview { url, key }`, at most 4 at a time. Upstream downloads the exact bytes (≤ 8 MiB), checks them against the index's SHA-256, inspects the manifest in the sandboxed runner and cross-checks key, version, `minAppVersion`, `metadataOnly`. 200 with `currentVersion: null` → `new`; with a current version → `update`. `INVALID_MANIFEST` (a digest mismatch or a manifest that does not match its entry) and `PARSE` → `rejected`, `rejection: 'checks'`; `INCOMPATIBLE` → `incompatible`. `RATE_LIMITED` (upstream holds at most 24 candidates, each for 15 minutes), `NETWORK`, `TIMEOUT`, `HTTP`, `CANCELLED`: the whole inspection answers `{ status: 'problem', problem: 'unreachable' }` (retryable: candidates already made are kept and reused by the next try), never `rejected` or `hash-mismatch`. The candidate (`candidateId`, `sha256`, `version`, `currentVersion`, `expiresAt`, `manifest`) is kept in memory under (address, key) until it expires or is installed.
6. Repository verdict. When at least one entry is `new` or `update`: `{ status: 'ok', repository: { address, plugins } }`, plugins in index order (failures after them). Otherwise the first that holds: every entry `installed` → problem `installed`; no entry `rejected` → `incompatible`; no entry `incompatible` → `hash-mismatch`; else `ok` (the dialog then lists them with nothing to install).

`PluginPreview` from a manifest (§5.4 for `hosts` and `permissions`): `id` = key, `name`, `role` (`metadata` iff `metadataOnly`), `version`, `provides`, `hosts`, `permissions`, `requires: null`, `state`, `current`, `added`, `rejection`. `added` (for `update` only, else `null`): `hosts` = `derive(new manifest).hosts` minus `derive(installed manifest).hosts`, `permissions` likewise, with the new manifest from the candidate and the installed one from `GET /sources`.

Against the mock repository at stage 1 this gives: `jfoxmock` new (video; hosts `cdn.jfox-mock.test`, `cdn2.jfox-mock.test`, `site.jfox-mock.test`; permissions `verification`), `jfoxmock-browser` new (permissions include `browser`), `jfoxmock-gate` new (permissions include `browser`, `verification`, `session`), `jfoxmock-meta` new (metadata, no permissions), `jfoxmock-min015` new (video, feed only, no `videos`), `jfoxmock-future` incompatible, `jfoxmock-badsha` rejected (`checks`). At stage 2 (`POST /state {"repoStage": 2}` on the mock's control port) with 0.0.1 installed: `jfoxmock` `update`, `current: '0.0.1'`, `added: { hosts: ['img.jfox-mock.test'], permissions: ['browser'] }`. Six inspections in a row within a minute still preview every entry (candidates reused).

### 5.2 How updates and new domains are shown

The install dialog lists an `update` plugin with its old and new version and, separately, the hosts and permissions it adds (`added`), so a new domain is never hidden among the old ones. Nothing changes until the user confirms; confirming installs with `expectedCurrentVersion` set, and upstream refuses it if the installed version changed meanwhile (409 `CONFLICT`). While `capabilities.browserSources` is false, a plugin (new or update) whose permissions include `browser` is listed with its reason and is not installable (`installable()` in the UI leaves it out; R18 refuses it with 409), because it could not work before M6.

### 5.3 Install (R18) and enable

1. `ids`: 1 to 16, unique. Every id must be in the last inspection of that address (canonical) in state `new` or `update`, and pass the browser rule of §5.2; otherwise 409 before anything is installed.
2. Inner `GET /api/v1/sources`. For each id: when the installed version is no longer the candidate's `currentVersion` → 409. When its candidate has expired or expires within 60 s: one inner `POST /source-packages/repository` for the address (once per request) and, when the index still lists the same SHA-256 and version, inner `repository-preview` for a new candidate (its manifest, being the same bytes, is the one the user confirmed); otherwise 409. A preview refused for capacity (`RATE_LIMITED`) → 503.
3. New plugins first, then updates, each in index order: inner `POST /api/v1/source-packages/install { source, candidateId, expectedSha256, expectedVersion, expectedCurrentVersion, confirmed: true, requestKey }` (`expectedCurrentVersion` `null` for new, `current` for an update).
4. On the first failure, undo what this request did, in reverse order: an applied update is rolled back with inner `POST /api/v1/sources/:key/update { action: 'rollback', requestKey }` (upstream keeps the previous script on disk and restores it; core `sources.test.mjs`), a new plugin is removed with inner `DELETE /api/v1/sources/:key { requestKey }`. Then 409 `CONFLICT` (the failure was a conflict) or 503 `UNAVAILABLE`. If an undo step itself fails: 500 `INTERNAL` with `details.undo` naming the sources left changed (logged). So `installPlugins` is all or nothing, updates included.
5. Inner `GET /api/v1/sources`; answer the installed and updated sources mapped (§5.4); drop session caches for them; emit `sources`.

Upstream installs a plugin enabled. Enabling and disabling afterwards is R13.

### 5.4 Mapping an upstream source to `Source`

Input: an item of upstream `GET /api/v1/sources` (`{ source, manifest, installed, enabled, version, candidate: { sha256, … } }`), the registry record (in-process, for `origin`) and the health store.

| `Source` field | Value |
| --- | --- |
| `id` | `source` (the plugin key) |
| `name` | `manifest.name` |
| `role` | `'metadata'` iff `manifest.metadataOnly`, else `'video'` |
| `enabled` | `enabled` |
| `health`, `problem`, `checkedAt` | health store; a manifest that declares `network.mode`, `imageNetwork.mode` or `media.mode` `'browser'` is `error` / `unsupported` while `capabilities.browserSources` is false, whatever was observed; no row: `unknown`, `null`, `null` |
| `provides` | `streams` if `capabilities.videos`; `codes` if `metadataOnly` or `capabilities.metadataSearch`; `cast` and `series` if `capabilities.detail` or `capabilities.metadataDetail`; `stills` if `capabilities.thumbnails` or `capabilities.metadataDetail`; `charts` if `capabilities.rankings` |
| `address` | `origin.repository` of the registry record, else `origin.url`, else `null` |
| `version` | `version`, else `manifest.version` |

`derive(manifest)` (JFox's own pure function, `desktop/app/src/jfox/permissions.ts`; the same manifest fields upstream's `permissionChanges` reads) gives `hosts` and `permissions` for `PluginPreview`:

- `hosts`: `domains`, `media.domains`, `imageNetwork.domains`, `navigationDomains`, `frameDomains`, `account.loginDomains`, `chat.domains`, `media.referrerDomains`; unique, sorted.
- `permissions`: `browser` if `network.mode`, `imageNetwork.mode` or `media.mode` is `'browser'`; `verification` if `network.mode` is `'auto'` or `'browser'`, or the manifest declares `network.confirmation` or an `account`; `session` if it declares an `account`; `storage` if `account.localStorageKeys` is not empty. In the order `browser`, `verification`, `session`, `storage`.

### 5.5 Health and check

The health store is written by every source call (§2.2) and by R14. R14 probes once: a video source with `capabilities.feed` → `GET /api/v1/works?source=<key>&feed=<defaultFeed or first feed>&limit=1`; a metadata source that declares `search` or `metadataSearch`, when the index holds a code of one of its works (the newest such) → `POST /api/v1/search { query: <that code>, source, scope: 'metadata', limit: 1 }`; anything else (no feed, or a metadata source with no known code) → health stays as it is, or `unknown` without a row, with `checkedAt` now. No probe is made with an invented query. A change of health emits `sources`.

**Needs-verification in M8.** A source that needs verification shows `health: 'needs-verification'`; calls that only it could answer reject `needs-verification`; `verifySource` rejects `unavailable` and the UI offers no window. When the site lets the user through again (on the mock: the test switches the new `challengeApi` flag off, "as a site would"), `checkSource` sets it back to `ok`. The plan's "a needs-verification error leads to the window and back" is checked in M8 up to the Sources screen and back (§9 BACKEND, e2e); the window half moves to M7.

### 5.6 Remove (R16)

Inner uninstall; the source's works leave the index; titles left without works become orphans (§3.4); session caches dropped; emit `sources`.

---

## 6. Api selection, the profile and demo data

`apps/ui/src/lib/apiMode.ts` (UI), pure and tested:

```ts
export type ApiMode = 'http' | 'demo' | 'mock';
export interface ApiModeInput {
  /** `window.jfoxDesktop` as read by `desktopShell()`; a `?shell=` preview reads `shell: 'preview'`. */
  readonly bridge: DesktopBridge | null;
  /** `/__jfox/env.json` answered `{ backend: 'jfox', version: 1 }` (asked only without the electron bridge). */
  readonly servedByJfox: boolean;
  /** `localStorage['jfox.demo']`. */
  readonly demoFlag: string | null;
  /** A preview switch is set (`readPreviews` is not empty). */
  readonly preview: boolean;
  /** `__JFOX_PREVIEWS__`: false in `pnpm build --release`. */
  readonly development: boolean;
}
export function selectApiMode(input: ApiModeInput): ApiMode {
  if (input.bridge?.shell === 'electron') return input.development && input.demoFlag === '1' ? 'demo' : 'http';
  if (input.servedByJfox && !input.preview) return 'http';
  return 'mock';
}
```

- **Detecting a page served by JFox.** Without the electron bridge, on an `http:`/`https:` page with no preview switch, `main.tsx` asks `GET /__jfox/env.json` (`cache: 'no-store'`, 1.5 s timeout) before rendering and accepts only status 200 with exactly `{ backend: 'jfox', version: 1 }` (Vite's dev server may answer unknown paths with `index.html`). Any other outcome: not served by JFox. In M8 the gate keeps every page but the app window out, so this path is dormant until M10 serves the same bundle to phones; it is unit-tested now.
- **`http`** (packaged app, `pnpm app:dev`, later the phone): `new HttpApi({ fetch: window.fetch.bind(window), events: browserEventStream, csrfToken: readCsrfCookie })` on the page's own origin; no preview switch is read for the Api.
- **The profile in http mode.** `openProfile(mode, storage)` in `lib/apiMode.ts` returns the user store's key and starting state: `http` → key `jfox.profile`, initial `EMPTY_USER_STATE`. When `jfox.profile` does not exist yet, it takes only `preferences` from an existing `jfox.user` (if they validate), then removes `jfox.user` and `jfox.mock` from that origin: before M8 every build seeded them with the demo viewer (favourites, follows and history of `JFX-*` titles) on this same origin, and `initial` applies only to an absent key, so reading them would start the real app with demo data. `mock` keeps today's keys; `demo` uses `jfox.demo.user` and `jfox.demo.mock`.
- **`mock`** (`pnpm dev`, `pnpm shots`, a file:// build, a `?shell=darwin` preview whose bridge says `shell: 'preview'`): exactly today's `MockApi` set-up with the preview switches.
- **`demo`** (development builds only): Settings, 关于, a quiet 演示数据 switch (a `Row` with a `Toggle`), shown when `isDesktopShell()` is true (the `?shell=` preview included, so its shot works) and the build is a development build; it writes `localStorage['jfox.demo'] = '1'` (or removes it) and reloads. In demo mode the UI runs `MockApi` with the demo sources and the seeded demo viewer on the demo keys above, so nothing mixes with the real profile; the five app-lock methods and `watch('app-lock')` go to an `HttpApi`, so the real passcode still guards the app (`lib/demoApi.ts`). The sidebar shows 演示数据 quietly (an idle `StatusDot` and the words, under the wordmark) when `selectApiMode` returned `'demo'`, not when the flag is merely stored. `pnpm build --release` compiles the switch and the mode out with the preview switches (`__JFOX_PREVIEWS__`), as `docs/FRONTEND.md` requires ("no fixtures that answer for a backend"); whether a release build should offer it is owner decision 12.

A launch flag was rejected: a packaged build deliberately reads nothing from the command line or the environment (`desktop/app/src/options.ts`).

---

## 7. Where code lives

### 7.1 Decision: `apps/ui/src/data/http` (not `packages/api-client`)

This deviates from the plan's `ui_adapter` section, which puts HttpApi in a backend-owned `packages/api-client` and says the backend team writes nothing under `apps/ui`. The gate at the top of this spec applies.

- **One source of truth for the types without moving them.** The contract is `apps/ui/src/data/api.ts` and `apps/ui/src/data/types/` (the lead's). `HttpApi` imports them exactly as `MockApi` does. A library under `packages/` may not import from `apps/` (every `packages/*` is dependency-free; only `subtitle-sync` imports another package), so `packages/api-client` would force the whole contract, its helpers and its `@jfox/subtitle-core` type imports into a package, rewriting the lead's files for no gain.
- **Shared code with `MockApi`.** Recommendations (`data/recommend.ts`, new `data/feed.ts`) and request reading (`data/interpret.ts`) are used by both implementations; next to each other they share them without a copy.
- **The desktop side never imports UI code at runtime.** It needs the types (a generated snapshot, §7.3) and, for one test runner, a bundle of the suite (§8).
- **Same checks as the rest of the UI:** root `pnpm typecheck`, `lint`, `test` (vitest already covers `apps/*/src/**/*.test.ts`). Nothing under `apps/ui/src` imports a `node:` module (the UI's tsconfig has `types: ["vite/client"]`).
- `HttpApi` takes its platform services as parameters (`fetch`, an event-stream factory, `csrfToken`, `now`), so the same code runs in the window, in vitest with a fake, and in Node against the running core.
- Ownership follows (§9): CLIENT writes `apps/ui/src/data/http`, `conformance` and the contract tooling in `desktop/`; `docs/FRONTEND.md` line 47 ("`desktop/` … none of these commands touch it, and neither should you") gets the exception for those CLIENT files (UI's edit, §10 item 13).

### 7.2 Files

```
apps/ui/src/data/
  api.ts, types/            the contract (Appendix B changes)
  feed.ts                   shared ranking for MockApi and HttpApi (§3.8)        new
  http/
    HttpApi.ts              class HttpApi implements Api                        new
    transport.ts            fetch, timeouts, JSON, CSRF header, envelope → ApiError   new
    errors.ts               §2.2 mapping table                                   new
    events.ts               watch() over server-sent events, reconnect, re-fire  new
    cache.ts                features pool (deltas) and vocabulary by revision; one recommender per kind   new
    wire.ts                 Appendix C                                           new
    index.ts                export { HttpApi, type HttpApiOptions }              new
    *.test.ts               vitest with a fake fetch                             new
  conformance/
    suite.ts                the cases and the Check interface (§8)               new
    worlds.ts               ConformanceWorld type, MockApi worlds                new
    conformance.test.ts     runs the suite on MockApi (vitest, Check over expect) new
    node.ts                 entry bundled by desktop: { conformanceCases, HttpApi }  new
desktop/app/src/jfox/       routes, title service, storage, health, streams, lock, events, permissions (BACKEND)
desktop/app/src/contract/   generated snapshot of the UI's contract + index.ts (CLIENT)
desktop/app/shared/         generated: @jfox/codes and @jfox/subtitle-core for Node (BACKEND, git-ignored)
```

### 7.3 The types snapshot check

- `desktop/scripts/lib/declarations.mjs` (CLIENT): `emitDeclarations({ repoRoot, entries, outDir, paths })` runs desktop's `typescript` 5.9.3 with a generated tsconfig (`moduleResolution: 'Bundler'`, `module: 'ESNext'`, `declaration`, `emitDeclarationOnly`, `removeComments`, `strict`, `skipLibCheck`, `paths: { '@jfox/*': ['packages/*/src/index.ts'] }`) and rewrites every module specifier of the emitted `.d.ts` files to NodeNext ESM form: relative ones to the emitted file (`./types` → `./types/index.js`, `./titles` → `./titles.js`), `@jfox/<name>` to the relative path of `packages/<name>/src/index.js` in the output tree. Output mirrors repository paths under `outDir`.
- `desktop/scripts/contract-snapshot.mjs [--write | --check] [--ui-root <dir>]` (CLIENT): entries `apps/ui/src/data/api.ts` and `apps/ui/src/data/http/wire.ts`; output `desktop/app/src/contract/ui/` (the emitted declarations of the type graph reachable from the two entries), plus `desktop/app/src/contract/ui/SNAPSHOT.json` = `{ typescript: '5.9.3', sources: { '<repo path>': '<sha256>' … } }`. `--write` replaces the tree. `--check` emits into `desktop/.tmp/contract-check/` and fails when any emitted `.d.ts` differs byte for byte (so comments and function bodies never fail it); it prints the differing declaration files, and, as a diagnostic only, the source files whose hash differs from `SNAPSHOT.json`, then `run pnpm contract:snapshot in desktop/ and review the diff`. The snapshot is committed, so a change of the UI's types shows up as a diff in `desktop/`.
- `desktop/app/src/contract/index.ts` (CLIENT, hand-written): `export type * from './ui/apps/ui/src/data/types/index.js'; export type * from './ui/apps/ui/src/data/http/wire.js'; export type { ApiErrorCode } from './ui/apps/ui/src/data/api.js';`. BACKEND imports types from `../contract/index.js` (with `import type`; `verbatimModuleSyntax` enforces it). Runtime helpers declared there (`playableKey`…) are never called from desktop code.
- `pnpm check:contract` in `desktop/` runs the check and is part of `pnpm verify`. `desktop/test/contract.test.mjs` copies `apps/ui/src/data` and `packages/subtitle-core/src` to a temporary root, runs `--check --ui-root <tmp>` (passes), edits a comment and a function body (still passes), changes one field type in `types/system.ts` (fails, naming the emitted file), adds a member to `wire.ts` (fails).

### 7.4 Root libraries in the backend

`desktop/scripts/build-shared-libs.mjs` (BACKEND): for `@jfox/codes` and `@jfox/subtitle-core`, esbuild 0.25.12 (desktop's) bundles `packages/<name>/src/index.ts` to `desktop/app/shared/<name>/index.js` (ESM, `platform: 'neutral'`, `target: 'es2023'`), and `emitDeclarations` writes its declarations beside it. `desktop/app/src/jfox/libs.ts` re-exports what the backend uses (`normalizeCode`, `parseCode`, `foldText`). Built by `pnpm build:shared`, by `prepare()` in `app/scripts/lib.mjs` when missing, before `build:packages` in `verify`, and staged into `app.asar` at `jfox/app/shared/` by `build-release.mjs`. `@jfox/recommend` is not needed server side (§3.8).

### 7.5 hls.js for the UI

The shell serves `/__jfox/vendor/hls/hls.min.js` and `/__jfox/vendor/hls/hls.worker.js` in every build (today: development only). Packaged: the two files and the package's `LICENSE` are copied into `app.asar` at `jfox/vendor/hls/` (not the `hls.js` package, which stays out of the archive as `check-release` already requires); `shell.ts` points `hlsDir` there when packaged. `desktop/NOTICE` says hls.js 1.7.5 (Apache-2.0) is served to the UI in every build and shipped with its licence. The UI loads the script on first need (CSP `script-src 'self'`) and passes `workerPath: '/__jfox/vendor/hls/hls.worker.js'` (`worker-src 'self'`). No new npm dependency anywhere.

---

## 8. The conformance suite

One suite, `apps/ui/src/data/conformance/suite.ts`, runner-agnostic and free of Node imports:

```ts
/** Assertions, supplied by the runner: vitest builds it on `expect`, the Node runner on `node:assert/strict`. Each throws an Error on failure. */
export interface Check {
  ok(value: unknown, message?: string): asserts value;
  /** Deep, strict equality. */
  equal(actual: unknown, expected: unknown, message?: string): void;
}
export interface ConformanceWorld {
  readonly name: string;
  readonly api: Api;
  /** A repository with at least one installable video plugin and one installable metadata plugin. */
  readonly repository: string;
  /** An https address nothing answers at. */
  readonly unreachableRepository: string;
  /** A title the repository's video plugin plays: its canonical code and another spelling of it. */
  readonly playable: { readonly code: string; readonly typed: string };
  /** HTTP world only: follows a stream's play address and checks what answers (status, type, a range). */
  readonly probePlayback?: (stream: Stream) => Promise<{ status: number; contentType: string; ranged: boolean; mediaOnly: boolean }>;
  /** Makes the sites refuse with their check, and lets the user through again. */
  readonly verification: { require(): Promise<void>; clear(): Promise<void> };
}
export interface ConformanceCase { readonly id: string; readonly name: string; run(world: ConformanceWorld, check: Check): Promise<void> }
export function conformanceCases(): readonly ConformanceCase[];
```

The suite's own helper `rejectsWith(check, promise, code)` awaits a rejection and checks that it is an `ApiError` with that code; every case uses it for every rejection it provokes. Cases run in order and share the world's state.

**Worlds.**

| World | Where | Set-up |
| --- | --- | --- |
| `mock` | vitest, `conformance.test.ts` | `new MockApi({ now, syncMs: 0, sources: 'none', capabilities: all true })`, repository `SAMPLE_REPOSITORIES.found`, unreachable `SAMPLE_REPOSITORIES.offline`, playable `{ code: 'JFX-204', typed: 'jfx00204' }`, `verification` = `api.setChallenge(true / false)` |
| `mock-m8` | vitest | the same with `capabilities: all false`, `chart: false` (what the M8 backend reports) |
| `http` | `pnpm test:conformance` in `desktop/` | BACKEND's `startTestBackend()` (mock source, fresh user data), `HttpApi` over Node's `fetch` with a cookie jar (gate cookie, `hp_session`) that adds `Origin` on writes, an event stream over `fetch` streaming; repository `mock.repositoryUrl`, unreachable `https://unknown.jfox-mock.test/index.json` (a name the mock's router refuses; `other.jfox-mock.test` must not be used, it answers and counts as an undeclared-host contact), playable `{ code: 'MOCK-101', typed: 'mock101' }`, `probePlayback` with `redirect: 'manual'`, `verification` = mock control `POST /state {challengeApi: true|false}`; `Check` over `node:assert/strict` |

**Cases.**

| Id | Case | Worlds |
| --- | --- | --- |
| C01 | `getCatalog`: `kinds` non-empty, `client` `computer`, `capabilities` has the four booleans | all |
| C02 | fresh start: `getSources()` is `[]`; `getStreams` of the playable title resolves `[]` or rejects `not-found`; `getHomeFeed`: `latest` empty (and `chart` empty where the world reports no chart) | all |
| C03 | `inspectRepository('not an address')` rejects `invalid`; the unreachable address gives problem `unreachable` | all |
| C04 | `inspectRepository(repository)`: `ok`; every plugin has a known `state`, permissions from the known set, `hosts` non-empty when `new`; one `new` video and one `new` metadata plugin; `added` is `null` unless `update`; `current` is `null` when `new`; `rejection` is non-null exactly when `rejected`; inspecting twice more gives the same answer | all |
| C05 | `installPlugins` with an id the inspection did not list rejects `invalid` and installs nothing | all |
| C06 | `installPlugins(installable)`: resolves the installed sources, enabled, roles as previewed; `getSources()` lists them; `watch('sources')` fired; inspecting again shows them `installed` | all |
| C07 | `getTitle(typed)` finds the playable title; `code` is the canonical code; `getTitle(detail.id)` gives the same id; `getTitles([typed, 'no-such-title'])` gives one summary with that id; `getTitles([])` is `[]`; `getTitle('no-such-title')` is `null` | all |
| C08 | `searchTitles` with a `code` token in another spelling finds exactly that title; negated, it is absent; `limit: 0` gives the total and no titles; `offset`/`limit` pages add up to the total | all |
| C09 | `searchTitles` sort `newest`: release dates do not increase; a `person` token from the detail's cast: every result has that person or unknown cast | all |
| C10 | `interpretRequest(typed)`: a `code` token with the canonical value; `spans.length === tokens.length`; `text` echoed | all |
| C11 | `getStreams({ titleId })`: non-empty; ids unique and identical on a second call; every `sourceId` is an enabled video source; `playback` is `null` (mock) or a same-origin `/api/v1/jfox/play/` URL with `video/mp4` or `application/vnd.apple.mpegurl`; `getStreams({ titleId: 'no-such-title' })` rejects `not-found` | all |
| C12 | `probePlayback` of an MP4 stream: 307 then 206 `video/mp4` on a range; of an HLS stream: 307 then a playlist whose every URI starts `/api/v1/media/` | http |
| C13 | `setSourceEnabled(video, false)`: `enabled` false; `getStreams` has none of its streams; the earlier play address no longer plays (http); `true` again restores both; `watch('sources')` fired | all |
| C14 | `setSourceEnabled('no-such-source', true)` and `removeSource('no-such-source')` reject `not-found` | all |
| C15 | `getHomeFeed` with empty signals: arrays, no recommendation, `latest` non-empty and of the kind; with a favourite: no recommendation is a favourite, in progress or hidden, every reason kind is known; `fromFollows` titles match their follow | all |
| C16 | `getTitle(id, { hidden: [x] })`: `similar` at most 8, never the title itself, never `x` | all |
| C17 | subtitles: with `capabilities.subtitles` false, `searchSubtitles`, `getSubtitleLibrary`, `syncSubtitleLibrary`, `importSubtitles`, `removeImportedSubtitles`, `restoreImportedSubtitles` reject `unavailable` and `getSubtitlePackage` resolves `null`; true: they resolve, the interface's own search of lines is answered and one line more than `MAX_LINE_HITS` is `invalid`, one language can be removed by itself, and what was removed or replaced can be put back | all |
| C18 | phone: with `capabilities.phoneAccess` false, `getPhoneAccess()` is the off state and the four writes reject `unavailable`; true: `getPhoneAccess` resolves | all |
| C19 | `verifySource`: with `capabilities.verificationWindow` false rejects `unavailable`; true resolves a `Source` | all |
| C20 | needs-verification: `verification.require()`; `checkSource(video)` → `needs-verification`, `watch('sources')` fired; `getStreams` of the playable title rejects `needs-verification`; `searchTitles` for a word nothing matches rejects `needs-verification`; `verification.clear()`; `checkSource` → `ok`; `getStreams` resolves again | all |
| C21 | `removeSource` of every installed source that provides `streams`: gone from `getSources`; `getStreams` of the playable title `[]`; `getTitles([id])` still names the title; `watch('sources')` fired | all |
| C22 | app lock: initial `enabled: false`; `setAppLock('12')` rejects `invalid`; `setAppLock('2580')` → enabled, unlocked, length 4; `lockApp` → locked and `watch('app-lock')` fired; `unlockApp('0000')` stays locked; `unlockApp('2580')` unlocks; `verifyAppLock('2580')` true; `setAppLock('1357', '0000')` rejects `invalid` | all |
| C24 | inputs at the edges of what the routes take: a word of 300 characters, `limit: 2016`, empty and over-long ids | all |
| C25 | `getNames`: groups of two names or more, each name once; a person of the playable title is found by each of theirs, the same titles | all |
| C26 | `searchTitles` with `shown`: in every order those come first, at their places, and the rest follow in the order asked for; an unknown id is left out, `limit` counts them, and what a negated token excludes goes | all |
| C23 | throttle (last): `verifyAppLock('2580')` (a right one resets the count), then five wrong ones resolve `false`, the sixth rejects `throttled` with `retryAfterMs > 0`; `getAppLock().retryAfterMs > 0` | all |

What each world proves beyond the shared cases: http proves the routes, the play address and the error path against the real core; mock-m8 proves that `MockApi` previews the M8 states (capabilities off, no chart, needs-verification) the way the backend produces them.

---

## 9. Work packages and sequencing

Three packages with disjoint files. "Reads" may be read, never edited. When something in another package's file is needed, ask its owner; the lead arbitrates. The lead keeps `apps/ui/src/data/recommend.ts`, `interpret.ts`, `codes.ts`, `alignment.ts`, `filters.ts`, `packages/*`, the plan and this spec.

### Sequencing

1. **Day 1, first half: phase 0, CLIENT and UI together** (blocking the others' compilation, nothing else). CLIENT: Appendix B applied to `api.ts`, `types/` and `mock/context.ts`; `MockApi` adapted until it compiles and its tests pass; `wire.ts` (Appendix C); `declarations.mjs`, `contract-snapshot.mjs`, the generated snapshot and `contract/index.ts`. UI, in the same half day: Appendix D (`screens/sources/format.ts` and `screens/sources/messages.ts`), without which the widened unions do not compile. Signal: root `pnpm typecheck`, `pnpm test`, `pnpm lint` pass, and `node scripts/contract-snapshot.mjs --check` passes in `desktop/` (the `check:contract` script line is BACKEND's and may land later).
2. **Day 1, in parallel:** BACKEND first adds the mock's `challengeApi` flag and `desktop/packages/core/test/challenge-api.test.mjs`, which proves that upstream classifies the challenge on a JSON call: with the flag on, `GET /works?source=jfoxmock&feed=latest` and `GET /works/jfoxmock/m101/media-choices/<chapter>` answer 409 `CLOUDFLARE`. If upstream reports anything else, BACKEND changes the mock's challenge answer (mock-owned, never a vendored file) until it does, and tells the lead before R14's mapping is built on it. Then storage, identity, the shared-libs build, the router skeleton with J4 and the route table split (typing against this spec until the snapshot lands). UI: `apiMode.ts`, the hls engine, demo mode and the capability plumbing (after phase 0 for types).
3. **Day 3-4:** BACKEND routes complete; CLIENT runs `pnpm test:conformance`; UI checks screens in `pnpm app:dev --mock`.
4. **Day 5-6:** BACKEND's e2e suite, the manual checklist, every existing shot rerun and diffed, fixes.

### BACKEND package

Files owned: `desktop/app/src/jfox/**` (new); `desktop/app/src/backend.ts`, `shell.ts`, `shell-hooks.ts`, `routes.ts`, `static-files.ts`, `settings.ts`, `harness.ts`, `debug-routes.ts`; `desktop/app/scripts/lib.mjs`, `desktop/app/scripts/test.mjs`; `desktop/app/test/jfox/**` (new); `desktop/app/test/in-app/m8.test.mjs` (new), `window.test.mjs`, `shell.test.mjs`, `debug-page.test.mjs`, `helpers.mjs`; `desktop/packages/core/test/challenge-api.test.mjs` (new); `desktop/scripts/build-shared-libs.mjs` (new), `build-release.mjs`, `check-release.mjs`; `desktop/package.json`, `desktop/.gitignore`, `desktop/README.md`, `desktop/NOTICE`; `desktop/tools/mock-source/**`; `desktop/app/shared/**` (generated).

Reads: this spec; `apps/ui/src/data/**`; `desktop/app/src/contract/**` and `desktop/scripts/lib/declarations.mjs` (CLIENT's); `packages/codes`, `packages/subtitle-core`; `desktop/backend/**` and `desktop/packages/core/**` except the one new test (never edited); `scripts/lint-policy.mjs` (never weakened).

Contract: §2 (every route, envelope, codes, budgets, J4, audiences, source-route split), §3, §4, §5, S1; response types from `desktop/app/src/contract/index.ts`.

Work:
1. `jfox.sqlite` (§3.4) at `<userData>/jfox.sqlite`: `BackendOptions.jfoxDatabase`, opened before `createCore`, closed in `stop()`; migrations keyed by `meta.schema`; the codes re-key of §3.2 at start.
2. Router: `registerJfoxRoutes(app, hooks, services)` in the `extend` stage; services are bound after `createCore` resolves (routes registered during `buildApp` must not reach `core` before that). Error helpers producing upstream's envelope; §2.2 translation (no upstream code passes through); per-route `bodyLimit`; route deadlines.
3. `shell-hooks.ts`: `route(app, method, url, handler, { audience })` and `routesFor(audience)`; `inner(app, request, reply, { budget })` with `DELETE`; `sessionOf(request, reply)`; J4 and `setLockCheck`; the `onResponse` stale hook of §4.3 (≥ 400 except 416 and 499), added in `configure`; `createShellHooks({ …, debug })`.
4. `routes.ts`: `SOURCE_ROUTES` split out of `OUTSIDE_ROUTES`, `new RouteTable({ debug })`; `['GET', '/api/v1/works/:source/:workId/content']` added to `INTERNAL_ROUTES`; `shell.test.mjs` updated for both builds (debug on: source routes outside; off: internal, and an outside caller gets 404).
5. Title service (§3: filter, identity, codes re-key, fields, change log, deltas), search with per-word hits (§3.9), stream service and play route (§4: single flight, known-work check, two-token rule), cover and still routes (§3.6), sources and repositories (§5: candidate reuse, origin check, `derive`, undo), health store (§2.2, §5.5), lock (R19-R23, async scrypt), events (R24) with an in-process topic bus (`sources`, `app-lock`) separate from cache invalidation.
6. `build-shared-libs.mjs` (also writes the SHA-256 of each bundle beside it) and `libs.ts` (§7.4); `prepare()` builds shared libs when missing and, for `pnpm test:app --only m8`, always rebuilds the UI (`scripts/build.mjs` at the root; it writes only `apps/ui/dist`).
7. `static-files.ts`: S1 `/__jfox/env.json`; `/__jfox/vendor/hls/{hls.min.js,hls.worker.js}` in every build; `/__jfox/debug/` stays development-only. `build-release.mjs` stages `app/shared/**` and `vendor/hls/` (the two files and `LICENSE`); `check-release.mjs` asserts all three are in `app.asar`, that `node_modules/hls.js` is not, that the packaged window requested `/api/v1/jfox/catalog` with 200 (CDP `Network.responseReceived`), and that a packaged build answers 404 to an outside `GET /api/v1/sources`. `NOTICE`: the hls.js line of §7.5.
8. Mock source: a `challengeApi` flag (boolean, default false, reset by `POST /reset`, listed by `GET /state`): while on, every `/api/*` request on `site` answers the case-9 challenge page (403, `cf-mitigated: challenge`, title `Just a moment...`). A second repository index (`https://repo.jfox-mock.test/other/index.json`) that lists its own `jfoxmock` build, for the other-repository test. Whatever the update-rollback test needs (for example a stage with two updates). Tests in `cases.test.mjs`; README table rows.
9. `desktop/package.json` scripts, exactly:
   - `"build:shared": "node scripts/build-shared-libs.mjs"`
   - `"contract:snapshot": "node scripts/contract-snapshot.mjs --write"` and `"check:contract": "node scripts/contract-snapshot.mjs --check"` (CLIENT's script)
   - `"test:jfox": "node scripts/electron-node.mjs app/test/jfox/run.mjs"`
   - `"test:conformance": "node scripts/electron-node.mjs app/test/conformance/run.mjs"` (CLIENT's runner)
   - `verify`: insert `pnpm run check:contract` after `lint`, `pnpm run build:shared` before `build:packages`, and `pnpm run test:jfox && pnpm run test:conformance` at the end.
   `.gitignore`: `app/shared/`.
10. Test harness `desktop/app/test/jfox/harness.mjs`, exported for CLIENT with exactly this shape:

```js
/**
 * Starts the mock source (route P) and the backend (app/dist/backend.js) on a free loopback
 * port with fresh user data, gate and internal secrets, no UI build, debug routes off.
 * Runs under Electron-as-Node (scripts/electron-node.mjs).
 * @returns {Promise<{ origin: string, gate: string, mock: import('../../src/dev-mock.js').DevMock,
 *                      backend: import('../../src/backend.js').Backend, stop(): Promise<void> }>}
 *   gate: the cookie pair 'jfox_gate=<secret>'; stop(): backend, mock, user data removed.
 */
export async function startTestBackend() {}
```

   `run.mjs` runs the files through `tools/mock-source/src/test-run.mjs` (own work dir and process group; fails on leftovers), like `packages/core/test/run.mjs`.
11. e2e `desktop/app/test/in-app/m8.test.mjs` (suite name `m8` in `app/scripts/test.mjs`), inside the app started with `--jfox-mock`, mock `streamTtlSeconds: 40` set through the control port before step 1. Actions go over JFox's own HTTP routes from the test (allowed); the window is observed with `helpers.inPage` expressions that read, plus `video.play()` and `video.currentTime = <n>` on JFox's own player (allowed by the reviewed `helpers.mjs` exemption; no click, no form write, no new exemption):
    1. R17 on the mock repository: states as listed in §5.1; R18 with `jfoxmock` and `jfoxmock-meta`.
    2. Window `#/sources`: both rows by name; R13 off then on: the row's state text follows within 5 s (events reach the UI).
    3. Window `#/find?q=mock101`: a result with code `MOCK-101`. `#/title/MOCK-101`: name カラーバーの午後 and four streams.
    4. Window `#/play/MOCK-101?stream=<HLS 720P id>`: after `video.play()`, `readyState ≥ 3`, `currentTime` advances, `videoWidth` 1280, `currentSrc` starts `blob:` (hls.js over MSE), `video.error` null; then `video.currentTime = 45` in the playing stream: within 10 s `currentTime` advances past 45 with `readyState ≥ 3`. `?t=30`: paused near 30 s (±1 s) with `readyState ≥ 2`. `?stream=<MP4 360p id>&t=10`: plays, `videoWidth` 640.
    5. Expiry: play the HLS stream, wait 45 s (past the TTL), `video.currentTime = 90`: within 15 s playback continues past 90 and `video.error` is null (recovery through the play address when a signed address had expired).
    6. Mock `challengeApi` on; R14 → `needs-verification`; window `#/sources` shows 需要验证 and no verification action; `#/title/MOCK-102` shows the needs-verification state with the link to Sources. `challengeApi` off, R14 → `ok`; `#/play/MOCK-102` plays.
    7. `window.test.mjs`: the app starts with `--jfox-mock`; before its shots the test installs `jfoxmock` and `jfoxmock-meta` through R17/R18 over HTTP (gate cookie), so the shots of `MOCK-101` (instead of `JFX-204`) show the title and not a not-found page.

Acceptance (all in `desktop/`):
- `pnpm vendor:verify && pnpm lint && pnpm build:shared && pnpm typecheck:packages && pnpm build:packages`
- `pnpm test:jfox`: per-route tests including: identity (MOCK-101 from `jfoxmock` and `jfoxmock-meta` is one title with two works; `mock101` and `MOCK-00101` resolve to it; an uncoded work gets a `~` id; superseding keeps the old id resolvable and an exact superseded id answers the canonical title; a later list without a code does not move it back; a short explicit label still becomes a code; a changed codes hash re-keys through `superseded_by`); the absorb filter (a mock item whose `mediaKind` is not `video` is not absorbed); field precedence; revision, `since`, R2 deltas (`changes` with upserted and removed, `full` after pruning); orphans; every search rule of §3.9, including per-word hits (two words that match different mock titles, each attributed to its own word) and the word cache (a second identical search sends nothing to the mock: its log shows no new `/api/search`); details asked only of sources that declare them (with `jfoxmock-min015` installed, R6 and R8 leave its health unchanged and never call its `detail`); R4 never writes health (challenge on, R4, challenge off, R14 → `ok`, R4 → still `ok`) and answers empty when every feed fails; covers per session (session B gets 404) and 404 without a stored cover address; stills (one `content` call serves every index); streams (four for `m101`, ids stable across sessions; a crafted id for an unknown work answers 404 without a plugin call); R9 (307, HEAD, range 206 through the redirect, HLS playlist only `/api/v1/media/` URIs, a second hit renews without a `videos()` call, concurrent hits make one resolution, an authorisation older than 30 s gets two tokens, `POST /signatures/expire` on the mock then a new hit plays again, a 416 does not mark the stream stale, disabled source 409, removed 404); sources mapping and `derive` for every mock manifest; inspect states and problems (`unreachable`, `unreadable` for a plugin script URL, `installed`, stage-2 `update` with `added` exactly `{ hosts: ['img.jfox-mock.test'], permissions: ['browser'] }`, a port or fragment → `invalid`, a failures entry listed as `rejected`); six inspections in a row within a minute all preview correctly; a `jfoxmock` from the second index is `rejected` (`other-repository`) and R18 refuses it; install all or nothing (a request mixing `jfoxmock` and `jfoxmock-future` installs nothing; a browser plugin refused with 409; a failing second update leaves the first rolled back to its old version; an expired candidate is renewed when the bytes are unchanged); health from `challengeApi` and from `jfoxmock-browser` (`unsupported`); verify 422; lock rules and persistence across a restart (starts locked), enforcement (423 on R6 and, with debug on, on upstream's `GET /api/v1/sources`; 200 on R1, R19-R24 and `/api/v1/media/*`), scrypt hash and verify under Electron-as-Node; the `'computer'` audience list; events delivery and close on stop; bodies (R16 without a body → 204; a 2 MiB body → 400); and the budget table (`hooks.innerCalls()` deltas, plugin requests from the mock's log) plus the 2,400/429 double-pass check.
- `pnpm test:mock`, `pnpm test:core:electron` (including `challenge-api.test.mjs`) still pass.
- `pnpm test:app --only shell,window,debug-page,m8` passes.
- `pnpm verify` passes. `pnpm release:mac && pnpm check:release` passes.

### CLIENT package

Files owned: `apps/ui/src/data/api.ts`, `apps/ui/src/data/types/**`, `apps/ui/src/data/mockApi.ts`, `apps/ui/src/data/mock/**`, `apps/ui/src/data/fixtures/system.ts`, `apps/ui/src/data/fixtures/feed.ts`, `apps/ui/src/data/mockApi.test.ts`, `apps/ui/src/data/mockBackend.test.ts`, `apps/ui/src/data/feed.ts` (+ `feed.test.ts`, new), `apps/ui/src/data/http/**` (new), `apps/ui/src/data/conformance/**` (new); `desktop/scripts/lib/declarations.mjs` (new), `desktop/scripts/contract-snapshot.mjs` (new), `desktop/app/src/contract/**` (generated + `index.ts`), `desktop/test/contract.test.mjs` (new), `desktop/app/test/conformance/**` (new).

Reads: this spec; all of `apps/ui/src` (notably `data/recommend.ts`, `data/interpret.ts`, `data/codes.ts`, the lead's, unchanged); BACKEND's `desktop/app/test/jfox/harness.mjs` and `desktop/app/src/dev-mock.ts`.

Contract: Appendix B (applied verbatim), Appendix C, §1 (behaviour of every method, including the (d) rows), §2.1 (bodies, CSRF), §2.2 mapping, §3.8, §6 (`HttpApi` options), §7, §8.

Work:
1. Phase 0 (first, with UI's Appendix D): Appendix B; `MockApi` until it compiles and its existing tests pass: `capabilities` option (default all true) returned by `getCatalog` and obeyed (false: the (d) behaviours of §1, `verifySource` rejects `unavailable`, `installPlugins` refuses `browser` plugins); `PluginPreview.current`, `added`, `rejection`; states `update` and `rejected`; problems `unreadable` and `too-large`; `addSource` removed.
2. Then the rest of `MockApi`: `HomeFeed.latest` (the kind's eight newest fixture titles by release date when at least one enabled video source exists, else `[]`); `chart` option (default true; false gives `chart: []`); `challenge` option and `setChallenge(on)` (Appendix B): while on, `checkSource` of an enabled source finds `needs-verification`, `getStreams` rejects `needs-verification` and marks the sources it would have asked, `searchTitles` rejects `needs-verification` when nothing in the catalogue matches; off, a check finds a source the challenge marked `ok` again; the `unsupported` sources scenario (one demo video source `error` / `unsupported`); streams for any enabled video source (demo sources keep exactly today's streams; any other installed video source gets one `1080p` stream of its own) so the suite passes on the mock; new sample repositories in `fixtures/system.ts`: `update` (a newer `video-a` adding host `cdn2.video-a.example` and permission `browser`, plus one `rejected` plugin with `rejection: 'checks'`) and `big` (problem `too-large`), never shown in the interface. Existing mock tests updated, not deleted, except the `addSource` tests in `mockApi.test.ts`, which go with the method.
3. `data/feed.ts`: §3.8 steps 2 and 5, `followedReleases`, `similar`, moved out of `mock/catalog.ts`, taking their input lists; `MockApi` uses it with its fixture follow releases and chart.
4. `HttpApi` (§1, §2, §3.8): `new HttpApi({ fetch, events, base = '', now = Date.now, csrfToken = () => null })` where `fetch(input: string, init: RequestInit): Promise<Response>` and `events(url: string, handlers: { onMessage(data: string): void; onOpen(): void; onError(): void }): { close(): void }`. Timeouts (`AbortSignal.timeout`): 30 s default; 60 s R6, R7, R8; 120 s R17, R18 (each above the route's server deadline). Writes with a body send `content-type: application/json`; R16 sends neither body nor `content-type`; every non-GET request sends `x-csrf-token` when `csrfToken()` returns a value. `getTitles([])` answers `[]` locally; more than 2000 ids go in ordered chunks. Features pool merged from R2 deltas; one recommender per kind, replaced when the revision changes. No access to `window` or `document` inside the class.
5. Unit tests (vitest, fake fetch): every row of the §2.2 mapping (`INTERNAL_ERROR` and `LOCKED` → `unavailable`); a failed fetch, a timeout and a non-JSON body map to `unavailable`; R2 `full`, `changes` and `unchanged` merged correctly; R3 `since` caching; three revisions leave one recommender; the CSRF header present only when the hook returns a token; the DELETE request has no `content-type`; `getTitles` chunking; one event stream for many listeners, closed after the last, every listened topic re-fired after a reconnect; the (d) methods make no request; play URLs are passed through untouched.
6. Snapshot tooling (§7.3) and `desktop/test/contract.test.mjs`.
7. Suite and worlds (§8); `conformance.test.ts` runs `mock` and `mock-m8` with a `Check` built on `expect`; `desktop/app/test/conformance/run.mjs` bundles `apps/ui/src/data/conformance/node.ts` with desktop's esbuild (`@jfox/*` aliased to `packages/*/src/index.ts`) into `desktop/.tmp/conformance/`, starts `startTestBackend()`, builds the `http` world and runs every case with `node:test` and a `Check` built on `node:assert/strict`, through `tools/mock-source/src/test-run.mjs`.

Acceptance:
- Root: `pnpm typecheck`, `pnpm lint`, `pnpm test` (including `apps/ui/src/data/http/*.test.ts`, `feed.test.ts`, `conformance/conformance.test.ts`), `pnpm build`.
- `desktop/`: `pnpm check:contract`; `node --test test/contract.test.mjs` (also in `pnpm test`); `pnpm test:conformance` green on all cases of the `http` world (needs BACKEND's routes).

### UI package

Files owned: `apps/ui/src/main.tsx`, `apps/ui/src/App.tsx`, `apps/ui/src/data/ApiContext.tsx`, `apps/ui/src/shell/**`, `apps/ui/src/screens/**` (including every `shots.json`, `messages.ts` and `screens/sources/format.ts`), `apps/ui/src/components/**`, `apps/ui/src/state/**`, `apps/ui/src/lib/**` (including `preview.ts`, `platform.ts`, new `apiMode.ts`, new `demoApi.ts`), `apps/ui/src/i18n/**`, `apps/ui/src/design/**`, `docs/FRONTEND.md`.

Reads: this spec (§10 is its brief); `apps/ui/src/data/**` (CLIENT's and the lead's); `desktop/app/src/static-files.ts` (the hls paths, S1).

Contract: Appendix D (phase 0); §10 in full; §1 (what each method does under `HttpApi`); §6; §4.3 (retry budget); FRONTEND.md design rules (no sentences that explain features, one primary per view, zh-CN through `messages.ts`).

Work: Appendix D on day 1, then everything in §10.

Acceptance:
- Root: `pnpm typecheck`, `pnpm lint`, `pnpm test` (new `lib/apiMode.test.ts` for `selectApiMode`, `openProfile` (a demo-seeded `jfox.user` is not read in http mode, its preferences are kept, the old keys are removed) and the env probe; `screens/sources/repository.test.ts` for `installable(found, capabilities)`; the player's retry budget (one retry, restored after 30 s of playback); the profile re-key), `pnpm build`, `pnpm build --release` (previews and demo mode compiled out), `pnpm shots` including the new states (§10 item 12), and every existing shot rerun and diffed, each difference explained.
- `desktop/`: `pnpm app:dev --mock`: the manual checklist below; `pnpm test:app --only m8` green (shared with BACKEND).
- Manual checklist, once, by a developer, by hand, mock only: on #/sources paste the mock repository address, see the dialog (hosts, permissions, the browser plugins not installable, `future` incompatible, `badsha` rejected), confirm; toggle JFox Mock off and on; Find `mock101`; open MOCK-101; play the HLS 720P stream, seek with the band, switch to MP4 720p; set the mock's `challengeApi` (control port) and press 立即检查: 需要验证; open a title only that source plays: the state with the way to Sources; clear the flag, 立即检查, play. Turn on 演示数据 in Settings: the demo appears with its marker; turn it off: back to the real app with its own (empty) profile.

---

## 10. Change list for the UI team

Applies when phase 0 has landed (Appendix D is the UI's part of it). Ordered by dependency.

1. **Contract changes (Appendix B).** New: `Capabilities` and `Catalog.capabilities`; `HomeFeed.latest`; `SourceProblem` `unsupported`; `SourcePermission` `browser`; `PluginState` `update` and `rejected`; `PluginPreview.current`, `added`, `rejection`; `RepositoryProblem` `unreadable` and `too-large`. Removed: `Api.addSource`. `MockApiOptions.capabilities`, `chart`, `challenge`; sources scenario `unsupported`; `MockApi.setChallenge`.
2. **Api selection and the profile (§6).** `lib/apiMode.ts` (`selectApiMode`, `openProfile`, the env probe) and `main.tsx`: `http` builds `HttpApi` over `window.fetch`, an `EventSource` adapter and a `hp_csrf` cookie reader; user store on `jfox.profile`; `mock` keeps today's code; `demo` (development builds only) per §6 with `lib/demoApi.ts` delegating the five lock methods and `watch('app-lock')` to an `HttpApi`. `isDesktopShell()` keeps meaning "inside Electron" (layout); who may manage stays `useIsComputer()`.
3. **Capabilities.** `CatalogProvider` keeps `capabilities` (a catalogue that cannot be read grants none); `useCapabilities()` in `shell/CatalogContext.tsx`. A false capability removes its feature from view; nothing is simulated:
   - `phoneAccess`: Phone leaves the sidebar and tab bar (and `PhoneWaiting` is not rendered); `#/phone` shows a page `EmptyState` (icon `phone`, title 手机访问暂不可用, no action).
   - `subtitles`: Subtitles keeps local playback with the user's own files (it needs no Api) and hides sync status, schedule, recent updates and the import drawer; Find hides its 台词 tab; Title hides import in `SubtitleInfo`; the band shows 暂无字幕 as it already does for titles without subtitles.
   - `verificationWindow`: Sources shows the state 需要验证 and no 打开验证窗口 action.
   - `browserSources`: see item 7.
4. **Playback.** New `state/hlsEngine.ts`: loads `/__jfox/vendor/hls/hls.min.js` once (script element; CSP allows `'self'`) and returns `window.Hls`. In `CataloguePlayer`: for `mimeType` `application/vnd.apple.mpegurl` use hls.js when `Hls.isSupported()` (`workerPath: '/__jfox/vendor/hls/hls.worker.js'`; `loadSource(url)`, `attachMedia(element)`), else native when `canPlayType` says so, else the clock's `unsupported` error; MP4 stays `element.src = url`. A fatal hls.js error becomes the clock's `network` error (add `VideoElementClock.fail(code)`); destroy the hls instance on stream change and unmount. **On a media error, retry automatically** with the same play address and the position kept (the backend re-resolves the stream, §4.3): one retry, restored once the stream has played 30 s since the last recovery; a failure with no retry left shows today's error state. When `getStreams` rejects `needs-verification`: a page `EmptyState` 来源需要验证 with the primary action 查看来源 (`href.sources()`), local playback quiet beside it.
5. **Covers.** `Cover` and `Backdrop`: when an `imageUrl` fails to load (`onError`: 404 when a source is off or has no cover), draw what `palette: null` draws today; never a broken image.
6. **Home.** First run (no enabled source): the page leads with `EmptyState` 还没有来源, primary 添加来源 (`href.sources()`), instead of 还没有可以推荐的. New shelf `latest` (来源上新) after the recommendations: `Shelf` from 4, else `TitleList`. Lead: being watched, else the first recommendation, else the chart's first, else `latest[0]` with the kicker 来源上新.
7. **Sources.** `installable(found, capabilities)` in `screens/sources/repository.ts`: `new` and `update` plugins, minus those whose permissions include `browser` while `browserSources` is false. `InstallDialog`: `update` shows `current` → `version` and, as its own list, the added hosts and permissions (`added`), title 更新这个来源？ when it is the only one; `rejected` reads 校验没通过 (`rejection: 'checks'`) or 已从另一个仓库安装 (`'other-repository'`); a browser plugin while unsupported reads 需要更新版本的 JFox; a row with `version: ''` shows no version. Rows keep using `useSourceList` (it already reloads on `watch('sources')`). (Problem and permission words: Appendix D.)
8. **Find.** A search that rejects `needs-verification`: section `EmptyState` 来源需要验证 with the action 查看来源; with no enabled source, empty results offer 添加来源 instead of the usual empty text. Lines tab per item 3.
9. **Title.** Streams area: rejects `needs-verification` → `Notice tone="attention"` 来源需要验证 with 查看来源; `[]` with no enabled source → 添加来源; `[]` otherwise → today's text. Stills come as same-origin images; nothing else changes.
10. **Profile re-key.** When `getTitle(id)` answers a title whose `id` differs from the one asked (a code as typed, a superseded id), the screen calls a new `UserStore.rekeyTitle(from, to)`, which moves every entry keyed by that title to the answered id: `favourites`, `hidden`, and the `progress`, `history` and `subtitleOffsets` entries whose `playableKey` names it (merging with entries already under the new id: the newer wins), once.
11. **Settings.** 关于: 演示数据 `Toggle` (development builds, desktop shell only, §6). The lock rows already use `throttled` and `retryAfterMs` (FRONTEND.md second review).
12. **Previews and shots.** New switches in `lib/preview.ts`: `?backend=m8` (`MockApi` with every capability false and `chart: false`), `?sources=verify` (`challenge: true`), `?sources=unsupported` (the `unsupported` scenario). `shots.json` states: `home-first-run` (`?backend=m8&sources=none&seed=empty#/`), `home-latest` (`?backend=m8&seed=empty#/`), `sources-update` (the `update` sample repository in the dialog), `sources-rejected`, `sources-browser-unsupported` (`?backend=m8`), `sources-needs-verification` (`?backend=m8&sources=verify#/sources`), `sources-unsupported` (`?backend=m8&sources=unsupported#/sources`), `title-needs-verification` (`?backend=m8&sources=verify`, a title page), `find-needs-verification` (`?backend=m8&sources=verify`, a query nothing matches), `phone-unavailable` (`?backend=m8#/phone`), `subtitles-unavailable` (`?backend=m8#/subtitles`), `settings-demo` (`?shell=darwin#/settings`). Every existing shot rerun and diffed.
13. **Strings.** Every new string in the screen's `messages.ts` (zh-CN; English where the screen has English). The wording above is the proposal; the lead may change it within the design rules.
14. **FRONTEND.md.** Data section: `HttpApi`, Api selection, the profile key, capabilities, demo data (development builds), `latest`, removed `addSource`, the new states and preview values; Desktop shell section: the hls engine path; line 47: the CLIENT files under `desktop/` (§7.1) are the one exception to "neither should you".

Nothing changes for: routes, `useAsync`/`useWatched`, local playback, the lock screen, the Library (unknown titles already render as bare cards).

---

## 11. Decisions for the lead and the owner

For the lead (blocking where marked):

- **L1 (blocking CLIENT).** Approve §7.1's deviation from the plan by committing this revision, and update the plan's `ui_adapter` ownership note (HttpApi under `apps/ui/src/data/http`, written by CLIENT; the contract tooling in `desktop/`).

For the owner (not blocking M8):

1. **Charts.** 本周榜单 needs a source with rankings (upstream `GET /rankings`). M8 shows none. Which metadata source, if any, should supply it?
2. **Multi-part works and series.** M8 treats every title as a film and plays a multi-chapter work's first chapter. Show parts (CD1, CD2) as episodes?
3. **Large repositories.** More than 16 plugins answers `too-large` (upstream keeps at most 24 previews alive at once). Allow choosing plugins one by one instead?
4. **Browser-mode plugins before M6.** M8 lists them and does not install them. Allow installing them ahead of M6 (they would show `unsupported` until then)?
5. **Metadata enrichment.** M8 loads cast and series only when a title is opened or searched. Fetch them in the background for titles seen in lists (rate-limited), at the cost of more requests to sources?
6. **User state location.** Favourites and progress stay in the window's localStorage. Move them to `jfox.sqlite` when the phone arrives (M10) so both share them?
7. **Upstream source routes in development builds.** They stay outside there because the debug page calls them. Move the debug page onto JFox routes so they can be internal in every build?
8. **Biometric unlock** (Touch ID) for the app lock: `biometrics` is `false`.
9. **Freshness and load.** Detail refresh after 24 h, word cache 10 min, stream list 10 min, 20 results per word and source (5 for a code lookup). Adjust?
10. **Name language.** A title's name is filed under the plugin's declared language (`ja` when absent). Translated names (zh) would need a metadata source that provides them.
11. **Codes read from page titles.** A work without a code gets one from its title only for labels already known. Stricter (never) or looser?
12. **Demo data in release builds.** M8 offers 演示数据 in development builds only. Ship it in Settings of the release build?
13. **Media refresh in upstream.** JFox recovers expired origin addresses through the play address (§4.3), with a short stall each time a signed address expires during playback. Patching upstream's catalog so the media proxy refreshes by itself would remove the stall for hls.js segment requests; it changes a vendored file through the patch mechanism.
14. **Which plugin categories are live action.** M8 absorbs video works of every category except `anime`. Narrow it (for example to `jav` and `adult`), or keep animation for a later second content kind?

---

## 12. Rejected review points

Every blocker and major point of the review is resolved above. No defect the review found is disputed; the proposed fixes below were rejected as written, in whole or in part, and resolved otherwise:

- **"Record the lead's approval of the deviation in the spec."** No approval has been given, so none is recorded. The deviation is a gate instead (top of the spec, L1): the lead's commit of this revision is the approval, and the plan is the lead's document, so its `ui_adapter` note is the lead's edit, not a package's. FRONTEND.md line 47 is UI's edit (§10 item 14).
- **R9 for a stale authorisation: "fetch media-choices again, or ask for a token twice".** Twice: it costs the same single `videos()` call and creates one extra token instead of a new authorisation per choice and mirror.
- **"R8 answers 422 browser-source, or remove that row".** Removed. A browser-mode source cannot be installed through JFox in M8 (R18 refuses it; upstream's install routes are internal in packaged builds), so a 422 would only ever reach a development build; R8 skips such sources and their row says `unsupported`.
- **MockApi needs-verification "when every enabled video source that could answer has health needs-verification".** Emulated with a challenge flag instead (`setChallenge`, `?sources=verify`), because the backend rejects on what the site answers during the call, not on stored health (R8 asks a source whatever its last check said). Rejecting on stored health would also turn today's demo, where `video-b` is stored as needs-verification, into a different preview.
- **"Under ?backend=m8, one demo source with error/unsupported."** A separate preview value, `?sources=unsupported`, so `?backend=m8` alone leaves the sources of the other M8 shots as they are.
- **Absorb filter.** Accepted, and narrowed further: category `anime` is left out too, since an animation plugin's works would otherwise be filed as live-action films (owner decision 14).

---

## Appendix A: upstream behaviour M8 relies on

Read at the vendored commit `5b382d3` (paths under `desktop/backend/apps/api/src` unless stated), confirmed by `desktop/packages/core/test/*.test.mjs` where noted.

- Fastify is created with `bodyLimit: 16 MiB` (`index.ts`); JFox routes set 1 MiB for themselves.
- Rate limiter (`index.ts`, onRequest hook): key `ip + ':' + bucket`; buckets `login` (session login/unlock), `media` (path starts `/api/v1/media` or `/api/v1/offline/`), `read` (GET, HEAD, or `/api/v1/search`), `write` (everything else); limits 15, 12,000, 2,400, 600 per minute.
- Error handler (`index.ts`): host error codes to statuses (`VERIFICATION_REQUIRED`, `CLOUDFLARE`, `CONFIG` 409; `UNSUPPORTED`, `INCOMPATIBLE`, `INVALID_MANIFEST` 422; `BLOCKED` 403; `AUTH`, `LOGIN_REQUIRED` 401; `TIMEOUT` 504; `RATE_LIMITED` 429; `CANCELLED` 499; others 502); an unexpected error is 500 `INTERNAL_ERROR`; `causeCategory` is `source` for host errors, `network` for low-level ones, never `not_found` (which only the shell's J2 refusal uses); a `verificationId` is issued only for `/search`, `/works`, `/works/:s/:w`, `/works/:s/:w/chapters`; errors with `publicError: true` keep their own `statusCode`, `code`, `details`.
- Sessions (`session.ts`): local mode creates a session for a cookie-less request; cookie `hp_session` is the session id; 12 h lifetime; media grants and authorisations are bound to it. `hp_csrf` (not HttpOnly, `SameSite=Strict`) is checked against `x-csrf-token` in server mode only.
- `catalog.invoke` answers `UNSUPPORTED` 422 for any method whose capability the manifest does not declare; a search naming only sources that cannot answer is 422 too.
- `catalog.persistWork`: a work's `mediaKind` is the plugin's, else the stored one, else `manifest.type`; `cover` (the site's address) is stored in upstream's `works` row and kept 30 min in memory.
- `GET /sources` items come from `SourceOperations.available()`: `{ source, manifest, installed, enabled, version, availableVersion, candidate: { manifest, version, sha256, permissions } }`; no origin (the registry record has `origin: { url, repository?, official? }`).
- Source writes (`sourceWrite`) revoke the source's media tokens and catalog authorisations before acting, and need a `requestKey`. `POST /sources/:key/update { action: 'rollback', requestKey }` reinstalls the previous script, which stays on disk (`source-operations.ts`; core `sources.test.mjs`, "Upstream's rollback returns to the previous script").
- `SourcePackages` (`source-packages.ts`): `publicUrl` refuses any address that is not `https:` or carries credentials, a port or a fragment (`BLOCKED` 403); the index is at most 2 MiB (`CONFIG` 413) and a script at most 8 MiB; a non-2xx download is `HTTP` 502; `parseSourceRepository` returns `{ entries, failures }` with `INVALID_ENTRY` and `DUPLICATE_SOURCE` failures; `preview` refuses with `RATE_LIMITED` 429 once 24 candidates are alive; a candidate lives 15 minutes and only an install removes it earlier; `repository-preview` downloads the index again for each entry; install needs `confirmed: true` (else `CONFIRM_REQUIRED`), the live `candidateId` (else `NOT_FOUND`), and matching `expectedSha256`, `expectedVersion`, `expectedCurrentVersion` (else `CONFLICT`); it accepts a key installed from another origin.
- `source-host` `permissionChanges(previous, next)` derives permission strings from manifest fields only (`domains`, `media.domains`, `imageNetwork.domains`, `navigationDomains`, `frameDomains`, `account.loginDomains`, `chat.domains`, `media.referrerDomains`, the three modes, `account`, capabilities); `network-mode:browser` is one string.
- `POST /search` (`catalog.searchKeywords`): `keywords` (1-8) are searched and merged into one de-duplicated list with no record of which keyword found an item; `limit` counts across all keywords and sources; upstream pages up to 20 rounds per (source, keyword) until it holds `limit` items, in a 20 s budget; scope `metadata` without `source` asks metadata-only sources only; `sources` restricts video sources; per-source statuses in `sources[]`, or in `details.sources` of the error when every source failed (core `sources.test.mjs`).
- `GET /discovery`: each enabled feed source's default feed, page 1; the whole result, statuses included, cached 10 min in memory and 30 min on disk (a source write clears only memory); when every feed fails the route throws instead of answering 200 (`catalog.ts`, `index.ts`).
- `GET /works/:s/:w/chapters` loads the detail when it has no chapter rows.
- `GET /works/:s/:w/media-choices/:chapter`: loads the media options fresh on every call; an HLS master split into variants (`720P`, `360P`), MP4 streams after; `format: 'hls'` or absent; each with its own `mediaAuthorization`, refreshing its own stream; the reader's choices share one refresh that returns the preferred stream (core `media.test.mjs`, upstream defect).
- `POST /media/tokens`: the first token of an authorisation uses the address the plugin gave when the authorisation was made; each further token calls `videos()` again. `POST /media/:token/renew` extends without asking the plugin. Tokens: 2 h, extended on every read. Expired origin addresses answer 502 `AUTH` on read and are not refreshed by the proxy (core README items 4-6).
- `GET /works/:s/:w/content` (`content-routes.ts`): thumbnails and images of the last detail load, each with a fresh image authorisation on every call, usable at `/media/direct/:authorizationId`; memory only; `CONFIG` 409 for a disabled source.
- `catalog.presentWork(work, sessionId)` returns `coverAuthorization.directUrl` for an enabled source with a stored or remembered cover address; its refresh loads the detail; `catalog.work(source, id)` reads the stored work.
- `content-model.ts` `publicMetadata`: the work fields upstream keeps and presents (`actors`, `workCode`, `releaseDate`, `uploaded`, `director`, `studio`, `publisher`, `duration`, …; `tags` with namespaces).
- `source-host` `challenge.ts` `responseChallenge`: `cf-mitigated: challenge` marks a challenge (`CLOUDFLARE`); whether the JSON path of the mock plugins reaches it is what BACKEND's day-1 core test proves.
- Mock source (`desktop/tools/mock-source`): titles `m101`-`m112`, codes `MOCK-101`-`MOCK-110`, `TEST-201`, `TEST-202`; repository at `https://repo.jfox-mock.test/index.json` with the seven entries of §5.1; stage 2 update delta `added: ['network-mode:browser', 'network:img.jfox-mock.test'], removed: ['network-mode:auto']`; streams per title: HLS master (360p/720p AES-128), MP4 720p, MP4 360p through cdn → cdn2; signed stream addresses live `streamTtlSeconds` (default 60); pages of 5; control port with `/state`, `/signatures/expire`, `/log`.

## Appendix B: contract change set to `apps/ui/src/data` (phase 0, CLIENT)

`types/feed.ts`:

```ts
/**
 * What this build can do. A capability that is false is left out of the
 * interface (or shown as unavailable), never simulated.
 */
export interface Capabilities {
  /**
   * Sources whose plugins load the site's pages in a browser page (milestone
   * M6). False: such plugins are listed and not installable, and an
   * installed one is `error` with problem `unsupported`.
   */
  readonly browserSources: boolean;
  /**
   * A source's own verification page, shown on this computer for the user to
   * complete by hand (M7). False: `verifySource` rejects `unavailable`.
   */
  readonly verificationWindow: boolean;
  /**
   * The subtitle library: sync, packages, line search, imports (M9). False:
   * those methods reject `unavailable`, and `getSubtitlePackage` resolves
   * `null`.
   */
  readonly subtitles: boolean;
  /**
   * Phones and tablets on the home network (M10). False: `getPhoneAccess`
   * resolves the off state with no devices and `canManage: false`; the other
   * phone methods reject `unavailable`.
   */
  readonly phoneAccess: boolean;
}

export interface Catalog {
  readonly kinds: readonly ContentKind[];
  readonly client: 'computer' | 'device';
  readonly capabilities: Capabilities;
}

export interface HomeFeed {
  readonly recommendations: readonly Recommendation[];
  readonly fromFollows: readonly FollowedRelease[];
  readonly chart: readonly ChartEntry[];
  /**
   * The newest titles on the sources' own front pages, in source order, each
   * title once, at most 24. Not personal; hidden titles are left out.
   */
  readonly latest: readonly TitleSummary[];
}
```

`types/system.ts`:

```ts
/** Why a source's last check failed. `unsupported`: it needs a way of loading the site this version of JFox does not have. */
export type SourceProblem = 'unreachable' | 'timeout' | 'blocked' | 'outdated' | 'unsupported';

/**
 * What a plugin asks to be allowed to do, beyond contacting its hosts.
 * `browser`: loads the site's pages in a page the user does not see.
 */
export type SourcePermission = 'verification' | 'session' | 'storage' | 'browser';

/**
 * `new`: would be installed. `update`: a newer version of an installed one.
 * `installed`: already here, this version. `incompatible`: needs a newer
 * app. `rejected`: cannot be installed from here (see `PluginRejection`).
 */
export type PluginState = 'new' | 'update' | 'installed' | 'incompatible' | 'rejected';

/**
 * Why a plugin is `rejected`. `checks`: its download or its entry in the
 * repository's list failed the checks (digest, manifest). `other-repository`:
 * a source with this id is already installed from another repository, which
 * this one may not replace.
 */
export type PluginRejection = 'checks' | 'other-repository';

export interface PluginPreview {
  readonly id: string;
  readonly name: string;
  readonly role: SourceRole;
  /** `''` when the repository's entry could not be read. */
  readonly version: string;
  readonly provides: readonly SourceCapability[];
  readonly hosts: readonly string[];
  readonly permissions: readonly SourcePermission[];
  readonly requires: string | null;
  readonly state: PluginState;
  /** The installed version, for `update` and `installed`; `null` otherwise. */
  readonly current: string | null;
  /** For `update`: the hosts and permissions this version has and the installed one has not. `null` otherwise. */
  readonly added: { readonly hosts: readonly string[]; readonly permissions: readonly SourcePermission[] } | null;
  /** Set exactly when `state` is `rejected`. */
  readonly rejection: PluginRejection | null;
}

/**
 * Why a repository cannot be installed from. `unreachable`: nothing answered,
 * or the check could not finish now (try again). `unreadable`: what answered
 * is not a plugin repository. `hash-mismatch`: nothing in it matches the
 * repository's own list. `incompatible`: it needs a newer app. `empty`: no
 * plugin in it. `installed`: everything in it is installed already.
 * `too-large`: more plugins than one confirmation can show.
 */
export type RepositoryProblem =
  | 'unreachable'
  | 'unreadable'
  | 'hash-mismatch'
  | 'incompatible'
  | 'empty'
  | 'installed'
  | 'too-large';
```

`api.ts`: remove `addSource`. Document on `installPlugins`: "Installs the `new` plugins and applies the `update`s of a repository (ids from `inspectRepository`), all or nothing: when one fails, those already installed by the call are removed and those already updated are rolled back." Document on `getStreams`: "Rejects `not-found` for an unknown title, `needs-verification` when every source that could play it asks for verification." Document on `searchTitles`: "Rejects `needs-verification` or `unavailable` only when the sources could not be asked and nothing known matches." Document on `getTitle`: "The answer's `id` may differ from the one asked (a code as typed, an id that was superseded): it is the title's canonical id."

`mock/context.ts`:

```ts
export type SourcesScenario = 'demo' | 'none' | 'error' | 'unsupported';

// MockApiOptions gains:
  /** What this build can do; missing members are true. */
  readonly capabilities?: Partial<Capabilities>;
  /** The weekly chart (default true). False: `chart` is empty, as under the M8 backend. */
  readonly chart?: boolean;
  /** Start with the sites asking for verification, as after `setChallenge(true)` and a check of every enabled source. */
  readonly challenge?: boolean;
```

`mockApi.ts`, on the class `MockApi` (not on `Api`):

```ts
  /**
   * Stands in for a site's human check (the mock source's `challengeApi`).
   * While on, a check of an enabled source finds `needs-verification`,
   * `getStreams` rejects `needs-verification`, and `searchTitles` does when
   * nothing known matches. Off: a check finds the sources the challenge
   * marked `ok` again.
   */
  setChallenge(on: boolean): void;
```

## Appendix C: `apps/ui/src/data/http/wire.ts`

As it was written for M8. The types of the routes added since (R3b to R3e, R4b, R6b, R25 and later), the parameters and cursors of R4 and the topic `names` are in the file itself.

```ts
/*
 * The wire contract of the desktop backend's JFox routes (/api/v1/jfox/*).
 * One definition for both sides: HttpApi imports it, and desktop/ type-checks
 * its routes against the generated snapshot of it (pnpm check:contract).
 * Types only: no runtime values.
 */
import type {
  ApiTopic,
  AppLockStatus,
  Catalog,
  ChartEntry,
  ContentKind,
  RepositoryCheck,
  Source,
  Stream,
  TitleDetail,
  TitleQuery,
  TitleSearchResult,
  TitleSummary,
} from '../types';

/** Upstream's error envelope; every JFox route answers errors in it. */
export interface ErrorEnvelope {
  readonly error: {
    readonly code: string;
    readonly messageKey: string;
    readonly retryable: boolean;
    readonly requestId: string;
    readonly operation?: string;
    readonly causeCategory?: string;
    readonly details?: Readonly<Record<string, unknown>>;
  };
}

/** S1 GET /__jfox/env.json: present only on a page served by JFox. */
export interface BackendEnv {
  readonly backend: 'jfox';
  readonly version: 1;
}

/** R1 GET /api/v1/jfox/catalog */
export type CatalogResponse = Catalog;

/** One title of the features pool: what @jfox/recommend and the follow shelf need. */
export interface TitleFeaturesWire {
  readonly id: string;
  readonly cast: readonly string[];
  readonly series: string | null;
  readonly studio: string | null;
  readonly director: string | null;
  readonly genres: readonly string[];
  /** ISO date, YYYY-MM-DD. */
  readonly releaseDate: string | null;
  readonly hasSubtitles: boolean;
}

/**
 * R2 GET /api/v1/jfox/catalog/features?kind=&since=
 * `full`: the whole pool. `changes`: what changed after `since` (upserted
 * titles replace or join the pool; removed ids leave it). `unchanged`: `since`
 * is the current revision.
 */
export type FeaturesResponse =
  | { readonly revision: number; readonly kind: ContentKind; readonly mode: 'unchanged' }
  | {
      readonly revision: number;
      readonly kind: ContentKind;
      readonly mode: 'changes';
      readonly upserted: readonly TitleFeaturesWire[];
      readonly removed: readonly string[];
    }
  | { readonly revision: number; readonly kind: ContentKind; readonly mode: 'full'; readonly titles: readonly TitleFeaturesWire[] };

/** R3 GET /api/v1/jfox/catalog/vocabulary?kind=&since= */
export type VocabularyResponse =
  | { readonly revision: number; readonly unchanged: true }
  | {
      readonly revision: number;
      readonly unchanged: false;
      readonly people: readonly string[];
      readonly series: readonly string[];
      readonly directors: readonly string[];
      readonly studios: readonly string[];
      readonly genres: readonly string[];
      readonly codeLabels: readonly string[];
      readonly kinds: readonly ContentKind[];
    };

/** R4 GET /api/v1/jfox/home?kind= */
export interface HomeResponse {
  readonly latest: readonly TitleSummary[];
  readonly chart: readonly ChartEntry[];
}

/** R5 POST /api/v1/jfox/titles/summaries */
export interface SummariesRequest {
  /** 1 to 2000 ids or codes as typed. */
  readonly ids: readonly string[];
}
export interface SummariesResponse {
  readonly titles: readonly TitleSummary[];
}

/** R6 GET /api/v1/jfox/titles/:id. `similar` is added by HttpApi. */
export type TitleDetailWire = Omit<TitleDetail, 'similar'>;
export interface TitleResponse {
  readonly title: TitleDetailWire | null;
}

/** R7 POST /api/v1/jfox/titles/search */
export type SearchRequest = TitleQuery;
export type SearchResponse = TitleSearchResult;

/** R8 GET /api/v1/jfox/titles/:id/streams?episode= */
export interface StreamsResponse {
  readonly streams: readonly Stream[];
}

/** R12 GET /api/v1/jfox/sources */
export interface SourcesResponse {
  readonly sources: readonly Source[];
}

/** R13 POST /api/v1/jfox/sources/:id/enabled */
export interface EnabledRequest {
  readonly enabled: boolean;
}

/** R13, R14 */
export interface SourceResponse {
  readonly source: Source;
}

/** R17 POST /api/v1/jfox/repositories/inspect */
export interface InspectRequest {
  readonly address: string;
}
export type InspectResponse = RepositoryCheck;

/** R18 POST /api/v1/jfox/repositories/install */
export interface InstallRequest {
  readonly address: string;
  /** 1 to 16 distinct plugin ids from the last inspection of `address`. */
  readonly ids: readonly string[];
}
export interface InstallResponse {
  readonly sources: readonly Source[];
}

/** R19, R21, R22, R23 */
export type LockResponse = AppLockStatus;

/** R20 POST /api/v1/jfox/lock/verify, R22 POST /api/v1/jfox/lock/unlock */
export interface PasscodeRequest {
  readonly passcode: string;
}

/** R20 */
export interface VerifyResponse {
  readonly ok: boolean;
}

/** R21 POST /api/v1/jfox/lock/passcode */
export interface SetPasscodeRequest {
  readonly passcode: string | null;
  readonly current?: string;
}

/** R24 GET /api/v1/jfox/events: the data of each `change` event. */
export interface ChangeEvent {
  readonly topic: ApiTopic;
}
```

## Appendix D: phase-0 edits to UI files (UI, day 1, with CLIENT's Appendix B)

Appendix B widens four unions that UI code indexes or switches over exhaustively; root `pnpm typecheck` fails until these land.

`apps/ui/src/screens/sources/format.ts`:
- `PROBLEMS` gains `unsupported: 'sources.problem.unsupported'` (TS7053 otherwise: `PROBLEMS[source.problem]`).
- `PERMISSIONS` gains `browser: 'sources.permission.browser'` (TS7053 otherwise: `PERMISSIONS[permission]`).
- `describeCheckProblem` gains `case 'unreadable': return { tone: 'error', text: t('sources.add.error.unreadable') };` and `case 'too-large': return { tone: 'error', text: t('sources.add.error.tooLarge') };` (TS2366 otherwise: the switch has no default and a declared return type).

`apps/ui/src/screens/sources/messages.ts` (both catalogues; wording may be changed by the lead within the design rules):

| Key | zh-CN | en |
| --- | --- | --- |
| `sources.problem.unsupported` | 需要更新版本的 JFox | needs a newer JFox |
| `sources.permission.browser` | 在后台网页中加载站点 | load the site in a background page |
| `sources.add.error.unreadable` | 这个地址不是来源仓库 | This address is not a source repository |
| `sources.add.error.tooLarge` | 这个仓库里的来源太多 | This repository has too many sources |

Nothing else in UI-owned code needs to change for phase 0: `InstallDialog` compares `plugin.state` with single values and `installable()` keeps its signature until §10 item 7.
