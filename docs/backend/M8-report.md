# M8 release report

Final verification of milestone M8 (JFox routes, title service and the UI adapter), against `docs/backend/M8-spec.md` revision 2. Run on 2026-12-14 between 17:21 and 17:43 (CST) on the working tree of `main` at `66865c4` plus uncommitted changes. Mock source only; nothing contacted a real site, repository or CDN. Nothing was committed.

## Verdict

The M8 code itself passes every check I ran, with one flaky test (below). The packaged app works on the real backend, starts with zero sources and opens no connection beyond 127.0.0.1.

**But the tree is not an M8-only tree, and the packaged app built from it should not ship as M8.** While I worked, another agent (running in Antigravity, not one of the M8 engineers) was still building M6 and M7 (the browser transport and visible verification windows) in the same files. That work is wired into the shell, and it changes what the app does:

- `desktop/app/src/shell.ts` hard-codes `capabilities: { browserSources: true, verificationWindow: true }`. The packaged app's `GET /api/v1/jfox/catalog` answers exactly that (checked in the packaged app, below). The spec says all four are false under M8 (§0, §1 row 1).
- So the window offers 打开验证窗口 on a source that needs verification (`desktop/.tmp/shots/m8/18-sources-needs-verification.png`), and R18 installs browser-mode plugins. Those are M6/M7 features. Their own suite (`pnpm test:app --only browser`) fails 3 of 10 tests.
- `app/test/in-app/m8.test.mjs` steps 7 and 8 were rewritten to expect the M6/M7 behaviour: a browser plugin installs and runs, and Sources offers 打开验证窗口. The M8 end-to-end suite therefore no longer checks the M8 states in spec §9 step 6: 需要验证 shown with no verification action, and a browser plugin refused.
- `desktop/scripts/lint-policy.mjs` has a new `EXEMPT` entry: `backend/apps/browser-worker/src/protocol-session.ts`, rule `cdp-debugger`. It is not in `66865c4`. The M8 hard rules forbid new exemptions for anything that touches a source page.
- The same agent edited `backend/apps/browser-worker/src/network-executor.ts` (a vendored file under patch P4) and `scripts/upstream/patches.mjs` at 17:39:59, after the release was built. `pnpm vendor:verify` still passed at 17:41.

The lead needs to decide (see "For the lead" at the end) before committing anything from this tree. I did not revert or change any of that work.

## What M8 delivers

- **JFox routes** `/api/v1/jfox/*`, R1 to R24 (spec §2.3). They cover the catalogue, features pool, vocabulary, home, title summaries, title, search, streams, the play address, covers, stills, sources, repository inspect and install, the app lock and the event stream. Each route has an audience (`computer` for R13-R18 and R21), a 1 MiB body limit, an inner-call budget and upstream's error envelope with JFox's own codes. Upstream's source routes are internal in packaged builds. J4 lock enforcement is in place.
- **Title service** in `<userData>/jfox.sqlite`:
  - identity by canonical code, `~source~b64` ids for works without a code, superseded ids that keep resolving, and re-keying when the codes library changes;
  - field precedence across works, a change log with R2 deltas, orphans and source health;
  - search with per-word live hits and a 10-minute word cache;
  - the bounds and invalidation rules the fix round added.
- **Stable play address** `/api/v1/jfox/play/<streamId>`. It answers 307 to a session-bound media token. Concurrent hits share one lookup, and the two-token rule handles authorisations older than 30 s. A media error marks the stream stale, so the next hit recovers it with a fresh address.
- **Source add flow**: inspect with hosts, permissions, states and what an update adds; confirmation; an all-or-nothing install with rollback; enable, check and remove; the browser rule; a one-off health check after install.
- **HttpApi** in `apps/ui/src/data/http/` (spec §7.1 deviation, lead decision L1). **MockApi** is aligned with the M8 backend.
- **One conformance suite** (`apps/ui/src/data/conformance/`, 24 cases). It runs on MockApi in two worlds (all capabilities on, and M8's) and on HttpApi against the real backend with the mock source.
- **Contract snapshot check** (`pnpm check:contract`). `desktop/test/contract.test.mjs` proves it fails when the UI's types or the wire types change, and passes on comment or function-body changes.
- **UI**:
  - Api selection: HttpApi in the app window, MockApi elsewhere, and 演示数据 in development builds only;
  - the profile under `jfox.profile`, re-keyed when an answered id differs from the one asked;
  - capabilities, hls.js in every build, play retry, and the new first-run, no-source, needs-verification and latest states;
  - the change list written into `docs/FRONTEND.md`.
- **Preload bridge**: unchanged, as the spec says (`{ shell, platform, version }`).

## Checks and results

The tree changed during the run (see Verdict). The root checks ran on `apps/ui` as it still is: no file under `apps/ui/src` changed after 17:27. The desktop gates were run again at 17:41 on the latest tree.

| Check | Where | Result |
| --- | --- | --- |
| `pnpm typecheck` | root | exit 0 |
| `pnpm lint` | root | exit 0 |
| `pnpm test` | root | exit 0; 117 files passed, 2 skipped; 2160 tests passed, 6 skipped. Skipped: the measurement and report suites behind `JFOX_MEASURE` and `REPORT`, and one examples case that runs only in the no-subtitles world. Includes the conformance suite on the `mock` and `mock-m8` worlds |
| `pnpm build --release` | root | exit 0; `assets/app-Qdiv93ub.js`, the same hash the packaged app serves |
| `pnpm build` | root | exit 0 (run last, so `apps/ui/dist` holds a development build) |
| `pnpm shots` | root | exit 0; 336 images, no page errors. Compared with the previous set (17:13-17:16): 60 differ, and all are noise. Pixel boxes of each difference are in `scratchpad/m8/release/shots-pixdiff.txt`. 50 are a clock text of about 15 x 10 px (library, phone and subtitles screens: 昨天 17:13 and the like), 8 are a 1 px wide text caret (sources-hash and sources-invalid in both viewports; sources-unreachable, sources-too-large, kit-focus and find-removed-all on the phone), and 2 are identical pixels with a different encoding. No intended change, because no UI file changed between the two runs |
| `pnpm verify` | desktop | exit 0 (17:27-17:28): vendor:verify PASS; lint-policy PASS; check:contract (18 declaration files match); typecheck (7 projects); build:backend; `test` 95/95; `test:electron` 95/95; check:runner 6/6; build:shared; build:packages; test:core 85 pass + 7 todo of 92; test:core:electron the same; test:jfox 122/122; test:conformance 24/24 |
| desktop gates again on the latest tree | desktop | 17:41: vendor:verify, lint, check:contract, typecheck, typecheck:packages all exit 0; test:conformance 24/24; test:jfox **exit 1 (120/122), then 122/122 in four reruns** (see flaky test below) |
| `pnpm test:conformance` (HttpApi side) | desktop | 24/24 twice (17:28 and 17:41), C01-C24 |
| `pnpm test:mock` | desktop | exit 0; 150/150 |
| `pnpm test:app` (default suites) | desktop | **exit 0, but not a pass.** The in-app run died during the new `browser` suite: the app's GPU process and network service were terminated and the app exited 0 without its result line. So soak and m8 never ran, and every browser test and two debug-page tests failed. `app/scripts/test.mjs` still printed `PASS in-app suites … no result line; exit 0` and "all 8 checks passed". That pass-on-exit-0 rule is in `66865c4` too: a pre-existing defect of the harness. The run was split up and rerun as the next three rows |
| `pnpm test:app --only m8 --no-launch-checks` | desktop | exit 0; 12/12, including HLS 720p through hls.js with a seek, `?t=30` paused, MP4 360p, a source off and on, recovery after the signed addresses expired (40 s TTL), needs-verification and back, 演示数据 on and off, zero undeclared host contacts, no page error. 27 captures in `desktop/.tmp/shots/m8/`. Steps 7 and 8 now assert M6/M7 behaviour (see Verdict) |
| `pnpm test:app --only shell,debug,window,soak` | desktop | exit 0; 51/51 in-app tests and 8/8 launch checks. Soak: 120 s of HLS, event-loop delay p99 2.21 ms, 3012 frames, 0 dropped. The two debug-page tests that failed in the first run passed here, but the browser-worker files had changed at 17:32:26 between the two runs, so this does not show whether they are flaky |
| `pnpm test:app --only browser --no-launch-checks` (M6/M7, not M8) | desktop | exit 1; 7/10. Failing: the scripted list (0 !== 5), redirects (redirect6 answered 200), interstitial rules (502 where 409 was expected). In-progress work of the other agent |
| `pnpm release:mac` | desktop | exit 0, built into `desktop/release/` (no copy there was open: `pgrep -fl 'release/mac-arm64/JFox.app'` found nothing; the owner's running copy is a separate bundle at `/Applications/JFox.app` and was not touched). Outputs: `release/mac-arm64/JFox.app` (270.3 MB) and `release/JFox-0.1.0-arm64.dmg` (127.6 MB), Electron 45.7.0 / Chromium 156.0.8078.129 / Node 24.23.0. Built at 17:38 from the tree before the other agent's 17:39 edits |
| `pnpm check:release` | desktop | exit 0; 28/28 (startup self-tests, listening only on 127.0.0.1, UI build inside the app, R1 200, upstream's source list 404 and JFox's 200, local playback with subtitles, no socket leaves 127.0.0.1 idle or after playback, clean quit, nothing left) |

**Flaky test.** `app/test/jfox/events.test.mjs`, "sources and app-lock arrive as change events". R18 answered 409 CONFLICT right after a successful R17 within 141 ms, and the next test timed out as a consequence. It happened in 1 of 6 runs of `pnpm test:jfox` today, while the other agent's Electron app and plugin runners were running at the same time. The 90 s inspection deadline cannot explain it. The cause is not found: R18 returned 409 with no details, and the run printed nothing else. BACKEND should run the file in a loop with the 409's reason logged.

## The packaged app

Checked by `pnpm check:release` and by one more launch of `release/mac-arm64/JFox.app` on a throw-away `--user-data-dir` with a DevTools port. That launch only read the app: two routes, the Settings text and two screenshots. Result: `scratchpad/m8/release/packaged/packaged-probe.json`.

- **Real backend by default.** The window is in HttpApi mode: it asks `/api/v1/jfox/lock`, `/events`, `/catalog`, `/catalog/features`, `/sources` and `/home`, all 200.
- **Zero sources.** `GET /api/v1/jfox/sources` gives `{ "sources": [] }`. Home shows 还没有来源 with 添加来源 (`docs/morning/m8/packaged-first-run.png`). localStorage is empty.
- **Contacts nothing.** Every socket of every app process is on 127.0.0.1, idle and after playback. Listening sockets: app server and DevTools port only.
- **Demo data, as spec §6 says.** It is not in the release build: Settings › 关于 has no 演示数据 (`packaged-settings-about.png`), the archive contains no `jfox.demo` key, and `#/_kit` says 没有这个页面. In a development build it works: m8 e2e step 9 turns it on and off, with the sidebar marker and a separate profile. MockApi and its fictional fixtures are still inside the release UI bundle (`plugins.example`, `JFX-204`). They are reachable only when the bundle is opened outside the app (file://, `mock` mode by `selectApiMode`), which the spec allows.
- **Not M8.** R1 answers `browserSources: true, verificationWindow: true` (see Verdict).
- The mock source cannot be attached to a packaged build: `readLaunchOptions` ignores every switch when packaged. So the end-to-end run below used the development app.

The packaged window opened on screen twice, briefly, once for `check:release` and once for the probe. Both closed on their own quit path.

## End-to-end captures

In `docs/morning/m8/`, taken from the development app started as `pnpm app:dev --mock --background` starts it, plus a DevTools port (`scratchpad/m8/release/capture.mjs`). JFox's own window was driven only by `location.hash`, by `fetch` to JFox's own routes from the page (R17 and R18, as the m8 suite does), and by `play()` on JFox's own `<video>`. No click, no key, no form write. Every capture was looked at.

| File | What it shows |
| --- | --- |
| `first-run.png` | Home on zero sources: 还没有来源, 添加来源; no Phone destination (capability off) |
| `first-run-sources.png` | Sources on zero sources, with the address field |
| `sources-preview-r17.json` | The real R17 answer for `https://repo.jfox-mock.test/index.json`. It matches spec §5.1: `jfoxmock` new (3 hosts, `verification`), `-browser` new (`browser`, `verification`), `-gate` new (`browser`, `verification`, `session`), `-meta` new (metadata), `-min015` new, `-future` incompatible, `-badsha` rejected (`checks`) |
| `sources-preview-mockapi.png` | **Not the real backend.** The install dialog needs the address typed into the form, which is not navigation, so this is the MockApi shot of the same dialog (`pnpm shots`, `sources-preview-desktop.png`) |
| `sources-installed.png` | JFox Mock 正常，刚刚检查过 (the check after install) and JFox Mock Info 还没检查过 (a metadata source with no known code) |
| `home-real.png` | The lead from 来源上新 (MOCK-101 カラーバーの午後), covers through the cover route, the 来源上新 shelf |
| `find-by-code.png` | `#/find?q=mock101`: read as 番号 MOCK-101, one result |
| `title-real.png` | MOCK-101 with cast, series, studio, director, genres, stills through the still route, and its streams (720p and others) |
| `player-real.png` | HLS 720p playing through hls.js (`blob:` source, 1280 wide, about 4.7 s in) |
| `player-real-paused.png` | `?t=30`: paused at 30 s with the controls in view |
| `player-switched-mp4.png` | A stream switch by address to MP4 720p, playing at 21 s from the play address |
| `packaged-first-run.png`, `packaged-settings-about.png` | The packaged app on a fresh profile (above) |

Also seen in that run:
- the HLS stream played past 46 s after a seek to 45 s;
- R18 answered `jfoxmock` ok with a check time and `jfoxmock-meta` unknown with none (D13);
- R8 answered four streams (720p HLS, MP4 720p, 360p HLS, MP4 360p);
- the page reported no exception and no console error.

## Not proven

- **The install dialog on the real backend**, and the spec §9 manual checklist (paste, confirm, toggle by hand, seek with the band, switch with the player's own menu, 立即检查). Both need clicks and typing in the window. The window half of "a needs-verification error leads to the window and back" belongs to M7.
- **An M8-only build.** No check ran on a tree without the other agent's M6/M7 changes, so no result above proves M8 with all four capabilities false in the backend. The `mock-m8` conformance world and the `?backend=m8` shots cover those states on MockApi only.
- The first full `pnpm test:app` did not finish its suites (see the table). Every suite was then run on its own.
- **Route D**, the direct pinned connection (7 `todo` tests in `test:core`). These were there before M8.
- **D10 with two playable sources** (the mock has one). Tested at the mechanism level only.
- **Real sites.** Nothing was checked against one, by rule. Gate G1 (the owner's check) has still not run.

## Remaining defects

From the review, after the two fix rounds:

1. **D15, minor, UI (lead decision).** With subtitles off, the absence is repeated:
   - the title page shows 暂无字幕 twice (对白分布 and 字幕; visible in `title-real.png`);
   - cards and rows repeat it;
   - the player keeps four controls that cannot work: previous line, next line, subtitle settings and the lines panel (`player-real-paused.png`).
   Spec §10.3 chose to keep the band's note.
2. **D12, second half, major, backend (owner decision 5).** Cast, series and genres reach the index only when a title is opened or searched. Right after adding sources, '試験 花子' is read as two keywords. The negation half is fixed.
3. **D1, remaining gap, minor, backend and client.** Two windows whose inspections both succeed with different bytes: R18 installs from the newer one. An opaque per-inspection token would close it. It needs `wire.ts` and the contract snapshot.
4. **D7, partly, minor, backend.** A second DELETE that reaches upstream while the first is still removing the source answers 409 CONFLICT instead of 404.
5. **D9 follow-up, minor, UI and client.** This one is new from the fix. R6 now rejects with 409 `VERIFICATION_REQUIRED` or 503 when an unknown code's lookup failed. But TitleScreen and the catalogue player show the generic 出错了 / 重试 for a failed `getTitle`, not 来源需要验证 / 查看来源. MockApi cannot produce this case, and no conformance case covers it. The `Api.getTitle` doc needs the same update. **Done 2026-12-22**: both screens say 来源需要验证 / 查看来源, and MockApi rejects `getTitle` the same way while the challenge is on.
6. **D10, minor, backend.** Proven at the mechanism level only (above).

New in this verification:

7. **Blocker for an M8 release:** M6/M7 work wired into the tree. Capabilities are true, 打开验证窗口 is offered, browser plugins install, the browser suite fails 3/10, and the m8 suite asserts M6/M7 behaviour (see Verdict).
8. **Policy, for the lead:** the new `cdp-debugger` exemption for `protocol-session.ts` in `scripts/lint-policy.mjs`. Also, its CDP allow-list does not check the inner command of `Target.sendMessageToTarget` when Chromium accepts `flatten` (the pass-through at `protocol-session.ts:207`, as of 17:39:55). Only the emulated branch checks it (line 191). This is M6 code, not M8, but it touches source pages.
9. **Test harness, pre-existing, minor.** `app/scripts/test.mjs` (`record('in-app suites …', run.code === 0, …)`) counts an in-app run as passed when the app exits 0 without its `JFOX_APP_SUITES` line. So a run that died part-way reported PASS today. It should require the tally line with `fail: 0`.
10. **Flaky, minor, backend tests.** `events.test.mjs` failed in 1 of 6 runs (above).

Spec amendments the backend engineer listed for the lead, still unapplied:
- R4 writes health from an all-failed discovery answer;
- R6 answers 409/503 when a lookup failed and nothing is known;
- R7 searches negated words live, and negation excludes their hits;
- R17 does not record an answer sent late;
- R18's deadline applies before installs only, with one check per installed source (inner budget 51);
- §3.4 gets the cache bounds and the recovery invalidation;
- R24 is GET only.

The UI engineer's notes for the lead are also open:
- `TitleNotFound` is shared from `screens/title/` with the player;
- a request made only of subtitle conditions becomes empty under M8.

## For the lead

- **Decide how to separate M8 from the M6/M7 work before any commit.** Options:
  - commit M8 with `shell.ts` passing false capabilities and with `m8.test.mjs` steps 7 and 8 as the spec wrote them;
  - or hold the release until M6/M7 pass their own suite and the plan's gate G1 has run.
  The packaged app in `desktop/release/` now advertises M6/M7.
- **Decide on the new lint-policy exemption** (item 8).
- **Fix the harness rule** (item 9) so that a `pnpm test:app` that does not finish cannot pass.

Logs of every run: `/private/tmp/claude-501/s/162035717781/scratchpad/m8/release/logs/` (`summary.txt` has each exit code and time).
