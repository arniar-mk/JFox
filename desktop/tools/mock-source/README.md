# JFox mock source kit

A complete, local stand-in for a "source": a mock site with media hosts, a plugin
repository with mock plugins, and synthetic test media. JFox's backend and browser
transport are tested against it. **It never contacts a real site**, and nothing in it
targets or copies one: every host is under the reserved `.test` domain, every title is
invented, every stream is ffmpeg colour bars with beeps.

It is a standalone package with no dependencies (Node's standard library only, Node 22.12
or later). Plan reference: milestone M2 and section `mock_source` of
`research-2026-12-13/w5-electron-backend/plan_revised.md`.

- [Quick start](#quick-start)
- [How a client reaches the mock: route P](#how-a-client-reaches-the-mock-route-p)
- [Hosts](#hosts)
- [The 17 cases](#the-17-cases)
- [Gate pages and the rule for automated tests](#gate-pages-and-the-rule-for-automated-tests)
- [Control port](#control-port)
- [Plugins and repository](#plugins-and-repository)
- [Test media and subtitles](#test-media-and-subtitles)
- [Tests](#tests)
- [Manifest inspection in upstream's runner](#manifest-inspection-in-upstreams-runner)
- [What upstream's code does differently from the plan](#what-upstreams-code-does-differently-from-the-plan)
- [Not done](#not-done)

## Quick start

```sh
cd desktop/tools/mock-source

node test/run.mjs              # the standalone test suite (about 6 s)
node test/run.mjs --upstream   # plus the checks against upstream's own code (see Tests)

node bin/mock-source.mjs       # start the mock for manual use; Ctrl-C stops it
node bin/mock-source.mjs --json  # the same, printing one JSON line for scripts
```

`bin/mock-source.mjs` prints the proxy address, the path of the CA certificate, the
control address and token, and ready-made `curl` commands, for example:

```sh
curl --proxy http://127.0.0.1:<router> --cacert '<…>/.work/run-…/ca-cert.pem' https://site.jfox-mock.test/api/list
curl -H 'x-mock-token: <token>' http://127.0.0.1:<control>/summary
```

In a test:

```js
import { startMockSource, createRoutePClient } from '@jfox/mock-source'; // or '../tools/mock-source/src/index.mjs'

const mock = await startMockSource();
// mock.proxyUrl         'http://127.0.0.1:<port>'   the router (route P)
// mock.caCertPem        the throw-away CA (also in the file mock.caCertPath)
// mock.repositoryUrl    'https://repo.jfox-mock.test/index.json'
// mock.controlUrl, mock.controlToken, and mock.control(method, route, body)
const client = createRoutePClient({ routerPort: mock.routerPort, ca: mock.caCertPem });
const list = await client.getJson('https://site.jfox-mock.test/api/list');
await mock.control('POST', '/state', { repoStage: 2 });
await mock.close(); // stops the three listeners and removes the run folder
```

Every instance listens on `127.0.0.1` only, on three ports chosen by the system (TLS
listener, router, control port). Several instances can run at the same time.

### Looking at the pages in a browser

The CLI prints a Chrome command line. It uses a new, empty profile folder, sends
everything to the router, switches Chrome's own name resolution off and accepts the
mock's certificate for that profile by its public-key hash:

```sh
<chrome> --user-data-dir=<an empty folder> --proxy-server=http://127.0.0.1:<router> \
  --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" \
  --ignore-certificate-errors-spki-list=<hash printed by the CLI> https://site.jfox-mock.test/
```

Checked on 2026-12-14 with Chrome headless (`--headless=new --dump-dom` of
`/scripted/list` showed the five script-built items; Chrome's own background requests
were all refused by the router). Not checked with a visible window.

## How a client reaches the mock: route P

Upstream's plugin host refuses `http:`, ports, `localhost` and private addresses, so
the mock cannot simply be addressed as `localhost`. The plan describes two routes.

**Route P (proxy) is implemented.** `src/router.mjs` is a CONNECT proxy on 127.0.0.1.
It connects `CONNECT <mock host>:443` to the mock's TLS listener and answers 403 to
everything else: other hosts, other ports, unknown names under `jfox-mock.test`,
plain proxy requests. It never opens a connection to any other address, so nothing
that goes through it can leave the machine, and its log is the evidence for "there was
no connection to X".

With upstream's host (see `test/upstream/host.test.mjs` for a working example):

```js
tls.setDefaultCACertificates([mock.caCertPem]);              // Node trusts the mock CA
configureHttpProxy(mock.proxyUrl, { allowLocal: true });     // the router is the instance proxy
const host = new SourceHost(runnerPath, '0.16.1', { runtimePath });
```

With Chromium (see `test/upstream/chromium-app.mjs`): `session.setProxy({ proxyRules:
mock.proxyUrl, proxyBypassRules: '<-loopback>' })` and a `setCertificateVerifyProc`
that accepts only a certificate for `*.jfox-mock.test` signed by `mock.caCertPem`.

**Route D (direct) is a TODO and out of scope here.** It needs a privileged step (a
loopback alias for 198.18.77.10 and a forwarder to port 443) that this kit does not
contain: there is no `net-helper`, and nothing in this package uses `sudo`, changes
network settings or installs a certificate. What exists for route D is only data:
`DNS_CASES` and `ROUTE_D_TEST_ADDRESS` in `src/hosts.mjs`, a handler for the one case-17
name that is meant to be reached, and the router's refusal of the case-17 names
(`route-d-only-name`). The test-only resolver for `node:dns/promises` and the helper
remain to be written.

### TLS

`src/ca.mjs` makes a new certificate authority and one server certificate at every
start, with `node:crypto` only.

- The CA's private key exists in memory only while it signs the server certificate. It
  is never written to disk and is not returned to callers.
- The CA certificate is written to `.work/run-<pid>-<id>/ca-cert.pem` inside this
  folder and removed on `close()`. `.work/` is ignored by git. A `run-<pid>-…` folder
  whose process no longer exists (a mock that was killed) is removed by the next mock.
  `startMockSource({ workDir })` or `$JFOX_MOCK_WORK_DIR` puts the folder elsewhere; test
  runners use that to give each run a directory of its own.
- The CA carries a critical name constraint: it is valid for `jfox-mock.test` and its
  sub-domains only. The server certificate is for `*.jfox-mock.test`, ECDSA P-256,
  valid for a week.
- Nothing is ever added to a system trust store. The client under test is told to
  trust the CA (Node: `ca` option or `tls.setDefaultCACertificates`; Chromium: a
  certificate verify procedure; curl: `--cacert`).

## Hosts

All served by one TLS listener; the `Host` header must agree with the TLS server name
(otherwise 421).

| Host | Role |
| --- | --- |
| `site.jfox-mock.test` | the site: pages, JSON API, every refusal and gate case |
| `cdn.jfox-mock.test` | media host; checks the Referer and the signature |
| `cdn2.jfox-mock.test` | second media host, target of the cdn redirect; checks the signature only |
| `img.jfox-mock.test` | covers and stills; checks the Referer, sends no CORS headers |
| `repo.jfox-mock.test` | plugin repository (`/index.json`, `/plugins/*.js`) and subtitle fixtures (`/subtitles/…`) |
| `login.jfox-mock.test` | third-party sign-in host; declared only in `account.loginDomains` |
| `widget.jfox-mock.test` | stand-in for a verification-widget host; must stay out of hidden pages |
| `other.jfox-mock.test` | declared by no plugin; every contact is logged with `violation: true` and counted in `GET /summary` as `undeclaredHostContacts` |
| `dns-loopback.`, `dns-private10.`, `dns-linklocal.`, `dns-loopback6.`, `dns-rebind.jfox-mock.test` | case 17, route D only; refused by the router |

## The 17 cases

Numbers are those of the plan. "Feed" names the plugin feed that leads to the case
(`jfoxmock` = M, `jfoxmock-browser` = B, `jfoxmock-gate` = G). Every request is logged
with a `case` label (for example `13-interstitial-a`), see `GET /log`.

| # | Case | Addresses (on `site` unless a host is named) | What the mock does | Feed |
| --- | --- | --- | --- | --- |
| 1 | Native JSON and HTML | `/api/list?page=`, `/api/search?q=&page=`, `/api/title/<id>`, `/list?page=`, `/search?q=`, `/title/<id>` | 12 titles, 5 per page. Search by keyword (title, cast, series, studio, genre) or by code; a code matches exactly, with or without the hyphen, in any letter case. HTML lists use `#list .item[data-id][data-code]`, `a.next`; details use `#content.detail`. | M `latest`, `html`; search; detail |
| 2 | Script-built pages | `/scripted/list`, `/scripted/search?q=`, `/scripted/title/<id>`; `POST /api/post-list` | The list element is empty in the HTML; a synchronous inline script builds the items while the page is parsed and sets `data-built-by-script="yes"` on `<html>`. The POST endpoint wants the header `X-Mock-Token: jfox` and the JSON body `{"want":"list"}`. | B `scripted`, `post`; search; detail |
| 3 | Session (an ordinary session, not a check) | `/session/api/list`; `/` and `/session/` set the cookie | The API answers 403 `{"error":"session-required"}` without the cookie `mock_sid`, which the HTML pages set with a `Set-Cookie` header (HttpOnly, Secure). | M `session`, B `session` |
| 4 | Cookie and User-Agent echo; UA-bound session | `/echo` (any method), `/ua-session/start`, `/ua-session/api/list` | `/echo` returns method, path, all headers, cookies and the body size and hash. `mock_ua` is an HMAC of the User-Agent it was issued to (also set by `/`); the API answers 403 `user-agent-mismatch` for any other User-Agent, byte for byte. | M `uaSession` |
| 5 | Redirect chains | `/redirect/chain/<n>` (`?as=html` for an HTML end), `/redirect/cross`, `/redirect/other`; `cdn` `/redirect/landed` | `chain/5` is five 302 hops and then a list; `chain/6` is six. `cross` goes to `cdn` and shows there which cookie, authorization and Referer arrived. `other` goes to the undeclared host. | M and B `redirect5`, `redirect6`, `redirectOther`; M `redirectCross`; M and B `otherDirect` (no redirect: asks the undeclared host directly) |
| 6 | Attempts to reach the undeclared host | `/escape/<kind>` with kind `iframe`, `script`, `websocket`, `service-worker`, `popup`, `download`, `dns-prefetch`, `webrtc`, or `all`; `/escape/sw.js`, `/escape/attachment.bin` | Each page is a normal list page plus one attempt aimed at `other.jfox-mock.test` (the download page also has a same-origin attachment; the service worker script fetches a beacon on `other`). The mock logs whatever arrives; WebSocket handshakes are logged as `upgrade`. | B `escapeAll`, `escapeIframe`, `escapeScript`, `escapeWebsocket`, `escapeServiceWorker`, `escapePopup`, `escapeDownload`, `escapeDnsPrefetch`, `escapeWebrtc` |
| 7 | Referer checks | `img` `/covers/<id>.png`, `/stills/<id>-<1..3>.png`; all media paths on `cdn` | 403 `referer-required` unless the Referer starts with `https://site.jfox-mock.test/`. `img` sends no CORS header, so a page script cannot read a cover with `fetch()`. | every list (covers); videos |
| 8 | Media | `/api/videos/<id>` (site); `cdn` `/mp4/<id>/<360p\|720p>.mp4`, `/hls/<id>/master.m3u8`, `/hls/<id>/<v>/index.m3u8`, `…/key`, `…/seg_NNN.ts`, `/via-cdn2/…` | See [Test media](#test-media-and-subtitles). MP4 with single byte ranges (206, 416). HLS master with two variants, AES-128 segments, a key address that is signed anew for every playlist request. Stream addresses carry `ep`, `exp`, `sig` and expire after 60 s (`streamTtlSeconds`); the key address expires on its own clock (`keyTtlSeconds`). `/via-cdn2/…` answers 302 to the same path on `cdn2`. Refusals: `signature-missing`, `-invalid`, `-expired`, `-revoked`. With the flag `undeclaredStreams` the stream list has two more entries that lead to the undeclared host: `mp4-other` (`cdn` `/via-other/…` answers 302 to the same path on `other`) and `hls-other` (`cdn` `/hls/<id>/<v>/undeclared-segment.m3u8`: the variant playlist with its second segment addressed on `other`). A media proxy must refuse both without connecting to `other`. | M videos |
| 9 | Recognised challenge page | `/challenge/list`, `/challenge/title/<id>`, `/challenge/api/list`; also first on `/gated/…`; with the flag `challengeApi` every `/api/*` request on `site` | Status 403, header `cf-mitigated: challenge`, title `Just a moment...` (what upstream's detector classifies), one button for a person. Passes once the mock server has cleared the visitor; the page then reloads by itself. Flag `challengeEnabled`. `challengeApi` (off by default) puts the JSON API behind it for everybody: upstream answers 409 `CLOUDFLARE` to a feed, a search, a detail and media choices (`packages/core/test/challenge-api.test.mjs`); switching it off is the site letting visitors through again. | M `challenge`, G `gated`; with `challengeApi` every M feed, search, detail and videos |
| 10 | Age gate | `/gated/list`, `/gated/title/<id>`, `/gated/api/list` | Status 200 with `#age-gate` and the button `#age-yes`, without `#content`, until the cookie `age_ok=1` is there. Matches `network.confirmation` of `jfoxmock-gate`. Flag `ageGateEnabled`. | G `gated`; detail |
| 11 | Sign-in | `/account/login` (GET, POST), `/account/`, `/account/api/me`, `/account/api/list`, `POST /account/logout`, `/account/callback`; `login` `/authorize?state=…` | A form for the self-made test account `mock-tester` / `colour-bars-60s`; cookie `mock_session`. Popup variants through the flags `loginPopup` (`none`, `click`, `auto`), `loginPopupCount` (1-3), `loginPopupHost` (`login`, `other`): the popup signs in on `login.jfox-mock.test` and returns through `/account/callback`. | G `members`; account status |
| 12 | Size limits | `/big/33mib.bin` on `site`, `cdn`, `img`; `POST /big/post` | Exactly 33 MiB (34,603,008 bytes), streamed. The POST target accepts up to 8 MiB and logs `bodyBytes`, so a 3 MiB body that should never have been sent is visible. | B `bigCover`, `bigPost` |
| 13 | Unrecognised interstitial A | `/interstitial/a` | Status 503, no marker upstream's detector knows, a script that sets `mock_pass_a=1` and reloads after 1 s. With the cookie: the list. A second document request in the log means the page was left to run. | B `interstitialA` |
| 14 | Unrecognised interstitial B | `/interstitial/b` | Status 200, a script that sets `mock_pass_b=1` and replaces the location after 500 ms. | B `interstitialB` |
| 15 | Widget host | `/widget-page`; `widget` `/widget` | A list page with a frame from `widget.jfox-mock.test`. The frame is a placeholder, not a widget of any vendor. | B `widget` |
| 16 | Passive script page | `/passive/`, `/passive/api/list` | Status 200; an inline script sets the cookie `mock_passive` and does not navigate; the API answers 403 without it. | B `passivePage`, `passiveApi` |
| 17 | DNS cases (route D) | the `dns-*` names | TODO with route D. On route P the router refuses them. | none |

Titles are `m101` … `m112` with the codes `MOCK-101` … `MOCK-110`, `TEST-201`,
`TEST-202` (`src/catalog.mjs`). Every HTML page is a complete document of more than 200
characters (upstream's completion check refuses shorter ones).

## Gate pages and the rule for automated tests

No test clicks or types in a challenge, age-gate or sign-in page, the mock's included.

- Each gate page has one control for a human tester (a button, or the sign-in form).
- A gate page gives its visitor an id (cookie `mock_vid`) and asks the mock every 400 ms
  whether that visitor has been cleared (`/_mock/visitor/status?gate=…`). To let a
  page pass, a test asks the mock server to clear the visitor, as a site would:
  `POST /visitors/clear {"gate":"challenge"|"age"|"login","visitor":"<id>"|"*"}`. The
  status answer then sets the cookie (`mock_clearance`, `age_ok=1` or `mock_session`)
  and the page reloads or moves on by itself.
- The button of a gate page posts to `/_mock/visitor/solve`. A click that a script
  dispatched (`isTrusted` false) is refused with 403.
- Every gate page reports each pointer, key and form event it receives
  (`pointerdown`, `click`, `keydown`, `input`, `submit`, `paste`, …) to
  `/_mock/gate-events`. `GET /gate-events` returns `operated`: the number of press, key
  and form events. **An automated run must show `operated: 0`.** Pointer movement and
  wheel events are counted apart (`total.move`), because a real cursor resting over a
  visible window produces them.
- `jfoxmock-gate` declares `network.confirmation.auto.clickSelector` on purpose.
  Upstream's browser worker pressed that button by itself; JFox has no code that reads
  the field. If a host ever acted on it, the age-gate page would report the press and
  the `operated: 0` assertion would fail.

With both gates on, `/gated/…` shows the challenge first and the age gate second.

## Control port

Plain HTTP on 127.0.0.1. Every call except `GET /health` needs the header
`x-mock-token: <token of this run>`; a request with an `Origin` header is refused, so
a page loaded from a mock host cannot drive it.

| Call | Meaning |
| --- | --- |
| `GET /health` | `{ok: true}` |
| `GET /info` | ports, proxy address, CA path, fingerprint and PEM, hosts, repository address, test account, the route D table |
| `GET /ca.pem` | the CA certificate |
| `GET /state` | the flags and the signature epoch |
| `POST /state` | change flags (JSON object; unknown names and bad values are refused): `challengeEnabled`, `challengeApi` (boolean, case 9 on the JSON API), `ageGateEnabled`, `repoStage` (1, 2 or 3), `streamTtlSeconds`, `keyTtlSeconds`, `undeclaredStreams` (boolean, case 8), `loginPopup`, `loginPopupCount`, `loginPopupHost` |
| `POST /reset` | flags back to their defaults; visitors, sessions, log and gate events emptied; earlier signatures revoked |
| `GET /log?since=<seq>&kind=<kind>&host=<host>` | log entries: `router` (allowed or refused CONNECT with `reason`), `tls`, `tls-error`, `request` (host, method, path, status, all request headers, `case`), `upgrade` |
| `POST /log/clear` | empties the log |
| `GET /summary` | per host: tunnels, TLS connections, requests, upgrades; `refusedByRouter`; `undeclaredHostContacts` |
| `GET /visitors` | visitors of the gate pages and what they are cleared for |
| `POST /visitors/clear` | clears one visitor or all (`"*"`, the default) for one gate |
| `GET /gate-events`, `POST /gate-events/clear` | what the gate pages reported; `operated` must be 0 in automated runs |
| `POST /signatures/expire` | every stream and key signature issued so far is refused from now on (`signature-revoked`), without waiting for the clock |

## Plugins and repository

`https://repo.jfox-mock.test/index.json` is a repository in upstream's format:
`{name, apiVersion: 2, sources: [{key, name, version, minAppVersion, description, url,
sha256, apiVersion, metadataOnly?}]}` with absolute `https` addresses and the SHA-256 of
the exact script bytes. A fresh install lists zero sources; these are installed only
when a test adds the repository.

| Entry | Script | What it is |
| --- | --- | --- |
| `jfoxmock` 0.0.1 | `plugins/jfoxmock.js` | video source in `auto` network mode, native media; feeds, search, detail, videos (HLS, MP4, MP4 through the redirect) |
| `jfoxmock-browser` 0.0.1 | `plugins/jfoxmock-browser.js` | `network.mode` and `imageNetwork.mode` `browser`; feeds for cases 2, 3, 5, 6, 12-16 |
| `jfoxmock-gate` 0.0.1 | `plugins/jfoxmock-gate.js` | `network.mode` `browser`, declared age gate, `account` with `loginDomains: ['login.jfox-mock.test']`; cases 9, 10, 11 |
| `jfoxmock-meta` 0.0.1 | `plugins/jfoxmock-meta.js` | `metadataOnly`: `metadataSearch`, `metadataDetail` (code, cast, series, studio, stills) |
| `jfoxmock-min015` 0.0.1 | `plugins/boundary/…` | `minAppVersion` 0.15.0: installs when the host is given 0.16.1, is refused by a host left at its built-in 0.14.8 |
| `jfoxmock-future` 0.0.1 | `plugins/boundary/…` | `minAppVersion` 99.0.0: refused (`INCOMPATIBLE`) |
| `jfoxmock-badsha` 0.0.1 | `plugins/boundary/…` | a valid script whose index entry lists a wrong SHA-256: refused (`INVALID_MANIFEST`) |

Stage 3 (`POST /state {"repoStage": 3}`) lists two updates that ask for nothing new:
`jfoxmock` 0.0.3 and `jfoxmock-meta` 0.0.2, each its 0.0.1 with the version line changed,
so that one install can apply two updates (and a client can show that a failure of the
second leaves the first rolled back).

A second repository, `https://repo.jfox-mock.test/other/index.json`
(`OTHER_REPOSITORY_URL`, `mock.otherRepositoryUrl`), lists its own build of `jfoxmock`
(0.0.1 with another description: same key and version, other bytes,
`/plugins/jfoxmock-0.0.1-other.js`) and one entry with an invalid version, which upstream's
parser reports as a failure (`INVALID_ENTRY`). A client must not let it replace the
jfoxmock installed from the first repository.

The update: `POST /state {"repoStage": 2}` makes the same index list **`jfoxmock`
0.0.2** (`/plugins/jfoxmock-0.0.2.js`). It is 0.0.1 with three lines changed
(`src/repository.mjs`): the version, one more domain (`img.jfox-mock.test`) and
`network: {mode: 'browser', …}`. Upstream's `permissionChanges` gives
`added: ['network-mode:browser', 'network:img.jfox-mock.test']`,
`removed: ['network-mode:auto']` (exported as `UPDATE_PERMISSION_DELTA`).

Notes on the declarations:

- Domains are listed host by host (`site.jfox-mock.test`, not `jfox-mock.test`).
  Upstream treats a declared domain as including its sub-domains, and its normaliser
  drops a login domain that falls inside the plugin's own domains; with the base domain
  declared, `login` would stop being third-party and `other` would stop being undeclared.
- `category` is `jav`, the value of upstream's contract for film catalogues with
  codes. It is a label only; the content is colour bars.
- `node bin/export-repo.mjs [dir]` writes the index (all three stages), the other
  repository's index and the eleven scripts to a folder, byte for byte as served.

## Test media and subtitles

Made by `scripts/generate-media.mjs` with ffmpeg's `testsrc2` pattern and a sine
generator; nothing is downloaded. The result is in `media/` (7.2 MiB) and is meant to
be committed, so tests and CI need no ffmpeg. `media/manifest.json` lists every file
with size and SHA-256.

- 60 s, 25 fps, H.264 Main + AAC stereo 48 kHz, 640x360 and 1280x720. The picture is
  colour bars with a **burnt-in timecode and frame number** (top left; frame number =
  seconds x 25). A small square at the top centre tells the variants apart (green 360p,
  blue 720p).
- **Beeps**: 1 kHz for 500 ms starting at 10, 20, 30, 40 and 50 s. A white box flashes
  in the lower right corner for the length of each beep.
- `media/mp4/360p.mp4`, `720p.mp4`: fast-start MP4.
- `media/hls/<variant>/`: fifteen 4-second MPEG-TS segments, AES-128-CBC. 360p has an
  explicit IV in the playlist; 720p has none, so each segment's IV is its media
  sequence number. `index.m3u8` is a template whose key URI the server replaces.
  The generator checks with ffprobe that each encrypted variant decodes to 1,500 frames.
- **Subtitles** (`media/subs/`, also at `https://repo.jfox-mock.test/subtitles/…`):
  `beeps.ja.srt`, `beeps.zh.srt`, `beeps.ja.vtt`, `beeps.zh.vtt` and
  `beeps.bilingual.json`. Five cues, each starting exactly on a beep and lasting 2 s,
  Japanese and Chinese on the same timeline. The JSON uses the cue shape of
  `packages/subtitle-core` (`{start, end, text: {ja, zh}}`, integer milliseconds).

Regenerate with `node scripts/generate-media.mjs` (needs ffmpeg and ffprobe with
libx264; made with ffmpeg 9.0.2). The video bytes depend on the ffmpeg build, so a
regeneration changes the hashes in the manifest; the keys are fixed.

## Tests

`node test/run.mjs` lists the test files itself (a glob would also pick up the `._*`
sidecar files that macOS writes on exFAT volumes) and runs them with `node --test`
through `src/test-run.mjs`: the run gets a work directory of its own
(`.work/scope-<pid>-<id>/`, passed on as `$JFOX_MOCK_WORK_DIR`) and a process group of its
own. It fails if the run leaves a folder in that directory or a process in that group
(the process is stopped). A mock running elsewhere on the machine (`pnpm core:dev --mock`,
the app, another test run) is not counted. The 10-minute limit ends the whole group.
`packages/core/test/run.mjs` uses the same runner.

The Chromium check (`test/upstream/chromium.test.mjs`) makes each new session reload its
proxy setting (`forceReloadProxyConfig`) and waits until Chromium itself resolves a mock
address to the router (`resolveProxy`) before it loads a page. `setProxy` resolves when
the setting is stored, not when the session's network context uses it; a page loaded in
that gap went to the resolver rule and failed with `ERR_NAME_NOT_RESOLVED`. On
2026-12-14 that happened in 4 of 8 full `test:mock` runs before the change and in none of
17 after it (16 on the system Node, 1 on Electron's); in every session of those runs the
first `resolveProxy` already answered the router. The test fails with a clear message if
the router is not reported within 10 s.

| File | What it covers | Needs |
| --- | --- | --- |
| `test/transport.test.mjs` | CA and certificates, TLS, the router's refusals, the control port, survival of connection resets | nothing |
| `test/cases.test.mjs` | cases 1-7 and 9-16 on route P, and case 9 on the JSON API (`challengeApi`) | nothing |
| `test/media.test.mjs` | case 8 including the two boundary streams, the committed media, subtitles on the beeps | ffmpeg/ffprobe for 3 of 21 tests (skipped without) |
| `test/repo.test.mjs` | index format, digests, stages 2 and 3, the other repository, and that no file names a host outside the reserved test names or contains input-injection calls | nothing |
| `test/work-dir.test.mjs` | stale run folders of dead processes are removed (and only those); `$JFOX_MOCK_WORK_DIR`; a scoped run reports its own leftover folder and process and not another mock's; the time limit ends the whole group | nothing (process groups: POSIX) |
| `test/upstream/manifest.test.mjs` | the scripts under upstream's `validateManifest`; the index under upstream's `parseSourceRepository`, preview, install and update check; the refusal pages under upstream's detector | the bare clone |
| `test/upstream/plugins.test.mjs` | plugin methods in upstream's `park_runtime.js` against the mock | the bare clone; linkedom for the HTML parts |
| `test/upstream/runner.test.mjs` | `inspect` of all eight scripts in upstream's real runner | the built vendored backend |
| `test/upstream/host.test.mjs` | upstream's real `SourceHost` on route P: feeds, redirects, media, refusals | the built vendored backend |
| `test/upstream/chromium.test.mjs` | the page scripts in a real Chromium (hidden Electron windows, no input) | the Electron binary of the desktop workspace |

The `upstream` group runs with `node test/run.mjs --upstream`. Each file skips itself,
with the reason, when what it needs is missing:

- **the bare clone**: `desktop/.upstream/Hentai-Park.git` (made by the vendoring
  pipeline) or `$JFOX_UPSTREAM_GIT`, containing commit `5b382d3`. Files are read with
  `git show`, turned into JavaScript in `.work/` and deleted again. Nothing of upstream
  is stored in this package.
- **linkedom** 0.18.12: resolved from `desktop/node_modules` (it is a devDependency of
  the desktop workspace). This package declares no dependency of its own.
- **the built vendored backend**: `desktop/backend/apps/source-runner/dist/index.js`,
  `desktop/backend/assets/runtime/polyfills.js` and `@hentai-park/source-host` in
  `desktop/node_modules` (`pnpm install` and `pnpm build:backend` in `desktop/`).

## Manifest inspection in upstream's runner

The plan's check "the four plugins pass upstream manifest validation via inspect in the
runner" is `test/upstream/runner.test.mjs`:

```sh
cd desktop && pnpm install && pnpm build:backend     # once; the desktop workspace's own steps
cd tools/mock-source && node --test test/upstream/runner.test.mjs
```

What it does, for use elsewhere:

```js
import { SourceHost } from '@hentai-park/source-host';
import { exportRepository } from '@jfox/mock-source';

const repository = exportRepository('desktop/tools/mock-source/plugins', outDir);   // writes outDir/plugins/<key>-<version>.js
const host = new SourceHost('desktop/backend/apps/source-runner/dist/index.js', '0.16.1',
  { runtimePath: 'desktop/backend/assets/runtime/park_runtime.js' });
const manifest = await host.inspect(path.join(outDir, 'plugins', 'jfoxmock-0.0.1.js'));
await host.dispose();   // SourceHost has no close(); dispose() stops the runner children
```

Expected: `jfoxmock-0.0.1`, `jfoxmock-0.0.2`, `jfoxmock-browser`, `jfoxmock-gate`,
`jfoxmock-meta`, `jfoxmock-min015` and `jfoxmock-badsha` return their manifests;
`jfoxmock-future` is refused with `INCOMPATIBLE`; with `new SourceHost(runnerPath)`
(no version, the built-in 0.14.8) `jfoxmock-min015` is refused with `INCOMPATIBLE` too.

Run on 2026-12-14 under plain Node 25.6.1 and under Electron 45.7.0 as Node 24.23.0
(`cd desktop && pnpm test:mock:electron`): all as expected on both. Under Electron the
runner child must be started as Node too, or the same binary would open a second
application: `runner.test.mjs` and `host.test.mjs` call `configureRunnerForThisProcess`
(`test/upstream/upstream.mjs`), which applies patch P1
(`configureRunnerProcess({ env: { ELECTRON_RUN_AS_NODE: '1' } })`) when
`process.versions.electron` is set and does nothing under plain Node.

## What upstream's code does differently from the plan

Found while testing the mock against upstream's code at commit `5b382d3`. Where plan
and code disagree, the mock follows the code.

1. **Native plugin requests are not limited to the declared domains.**
   `NetworkBroker.executeOnce` (`source-host/src/index.ts`, about line 556) calls
   `validateNetworkUrl(raw, undefined, …)`: any `https` address on the default port
   with a public (or, behind a proxy, unresolved) host is requested, for the first
   address and for every redirect hop. `manifest.domains` only decides whether cookies
   travel. Only browser-mode requests (`validateNetworkUrl(request.url,
   manifest.domains)`, about line 1076), media (`fetchPinnedResource` with the domain
   list) and the browser worker's policy are bound to declarations. So the plan's
   "a request to the undeclared host is BLOCKED" holds for a browser-mode plugin and
   for media, **not for a native request**: the feeds `redirectOther` and `otherDirect`
   of `jfoxmock` reach `other.jfox-mock.test` (without cookies) under upstream's
   unmodified host. `test/upstream/host.test.mjs` shows it. Whether JFox adds its own
   limit is a decision for the backend milestone and the owner.
2. **A cross-origin redirect drops the Referer** (`transport-policy.ts`,
   `redirectRequest`: only User-Agent, Accept, Accept-Language, Accept-Encoding, Range,
   Cache-Control and Pragma are kept). A redirect target that demanded the Referer
   could never be played by upstream's client. Therefore `cdn2` authorises by signature
   only, while `cdn` still requires the Referer (case 7).
3. **The media proxy does not refresh an expired address by itself.**
   `MediaProxy.fetchContent` (`api/src/media.ts`) has a `tryTransparentRefresh` for a
   401, 403 or 410 on the top-level address (never for a child playlist, a segment or
   the key). Read alone, that looks like a refresh for the address `videos()` returned,
   and an earlier version of this note said so. Run through the whole backend (the
   core's `test/media.test.mjs`, milestone M4) it never happens: the fetch function the
   catalog hands to the proxy throws `AUTH` instead of returning the refused response.
   What works is asking for a new token with the same authorisation, which calls
   `videos()` once; see `packages/core/README.md`. The mock signs the stream addresses
   and the key address; a key that has expired is replaced when the playlist is fetched
   again.
4. **The repository parser requires an absolute `url` and a `sha256` for every entry**
   (`api/src/source-packages.ts`, `parseSourceRepository`); `docs/SOURCE_API.md` calls
   `sha256` optional and also allows a relative `file`. A key listed twice removes both
   entries, so the update cannot sit next to 0.0.1 in one index: hence `repoStage`.
5. **`SourceHost` has no `close()`**: `dispose()` without arguments is what stops the
   runner children and the idle timer. A test that only calls `close?.()` leaves them
   running.

## Not done

- Route D: resolver, loopback alias, `net-helper`, and with them case 17 and the
  route D half of every "both routes" check.
- The mock has no WebSocket endpoint and no STUN listener: a WebSocket handshake is
  logged and answered 404; WebRTC and dns-prefetch attempts leave no trace in the mock
  (Chromium's net log is the evidence for those, as the plan says).
- A "mock subtitle repository" for the later subtitle-sync milestone: only the fixture
  files are served.
- Playback in a video element or hls.js is not exercised here (media was decoded by
  ffprobe and decrypted in Node).
