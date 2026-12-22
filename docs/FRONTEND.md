# JFox front end

Web UI for the JFox desktop app (an Electron shell, macOS first; the same UI is opened from a phone's browser on the home network). Version 1 is live action only. Phase 2 may add animation, and the room for it is built and visible in a preview: see "Phase 2".

## Run and check

```
pnpm install         # node_modules and .pnpm-store stay inside the repo (the lead runs it; nobody else needs to)
pnpm dev             # Vite dev server
pnpm typecheck       # tsc: root scripts, then every package and the UI (strict); goes on after a failing project
pnpm test            # vitest: packages/*/test and pure UI logic
pnpm lint            # eslint: rules of hooks, exhaustive deps (also for useAsync), unused code, no Chinese literals in JSX
pnpm build           # apps/ui/dist, opens from file:// (one classic script, base './'); `--check` builds and keeps nothing;
                     # `--release` is the build that ships: preview switches and the demo data compiled out
pnpm shots [name…]   # Chrome: apps/ui/.shots/<name>-desktop.png (1440x900) and <name>-phone.png (390x844)
pnpm shots:webkit [name=hash…]   # the same build in the system WKWebView (the iPhone engine); needs pnpm build
pnpm format <paths>  # prettier (.prettierrc.json) on what you name, and it insists on a path; `format:all` is the lead's
```

**Several people work here at once.** Every command above is safe to run in parallel: `shots` and `build` build into a directory of their own (`build` then swaps the finished result into `dist`). Check and format only what is yours:

```
pnpm format apps/ui/src/screens/<name>          # or packages/<name>; never the whole tree
pnpm exec eslint apps/ui/src/screens/<name>
pnpm exec vitest run apps/ui/src/screens/<name>   # a path filter; packages/<name> likewise
pnpm --filter @jfox/ui typecheck                # the UI is one project: errors under other folders are not yours
pnpm --filter @jfox/<name> typecheck            # one library
```

`pnpm shots` drives headless Chrome over the DevTools protocol (reduced motion, 4000 ms virtual time). No name means every state; `--list` prints them; `pnpm shots x=#/title/JFX-231` shoots any hash. Options: `--full`, `--scale=2`, `--only=desktop|phone`, `--clip=x,y,w,h`. A page that throws or logs `console.error` fails the run. **A screen registers its own states in `screens/<name>/shots.json`**: `{ "title-episodic": "?kinds=all&kind=animation#/title/ani-yoru-no-eki", "find-focus": { "hash": "#/find", "focus": "input" } }`. A state may `scrollTo` (selector) or `scrollY`, then `click`, `hover`, `focus` a selector, `type` text into what has focus, `press` keys (Enter and Space activate a button as typed keys do; each key waits 40 ms for what the last one opened), then `scrollAfter` (a selector an action added) and `wait` (real ms). `only: "desktop"|"phone"` shoots one viewport; `clock: "pause"` stops the page's clock after loading, so a toast stays up and relative times do not drift (by default time runs ahead as fast as it can after the budget). **Every state starts with empty storage**, so a state that changes something (a passcode, an import) never leaks into another. `shots:webkit` reports script errors, sideways scrolling and missing CSS features; its page is hidden, so animations are off and nothing is clicked.

**Preview switches** (`lib/preview.ts`, read once by `main.tsx`; a query string before the hash; compiled out of `pnpm build --release`). A screen never reads the URL for a preview of its own: if the mock cannot be put into a state you need, ask the lead for a switch.

| Switch | Effect |
| --- | --- |
| `?kinds=all` `&kind=animation` | animation on offer (phase 2), and start there |
| `?lock=1` · `?lock=open` | a passcode is set: locked (lock screen) · unlocked (Settings' lock rows) |
| `?lang=zh-CN` · `?lang=es` | another interface language than English, which a new user starts with |
| `?shell=darwin` | laid out as inside the desktop shell |
| `?catalogue=large` · `?catalogue=broken` | the sources hold a hundred titles more, so lists have further pages · the first request for each further page fails |
| `?latency=hold` · `?latency=800` | content calls never answer (loading states) · answer after 800 ms. The shell's catalogue and app lock still answer. |
| `?sources=none` (or `fresh`) · `?sources=error` | a new installation without sources · the demo's five, one failing its check. Default: the demo's five (the demo viewer plays titles, and streams come from sources). |
| `?sources=verify` · `?sources=unsupported` | the sites ask for their human check (`MockApi` `challenge`: a check finds `needs-verification`, playing rejects it, a search that matches nothing known rejects it, the sources' front pages show nothing: no 来源上新) · one demo source `error` / `unsupported` |
| `?sources=off` · `?sources=removed` | the demo's five, every one switched off · no source left after sources had described the catalogue: the titles the viewer keeps are still known (orphans), nothing is found or plays |
| `?backend=m8` | what the desktop backend can do today: every capability off (no browser-mode sources, verification window, subtitle library or phone access) and no weekly chart. The sources stay as the other switches say. |
| `?sync=none\|never\|syncing\|failed\|tampered` | no central subtitle library, only imports (what the desktop app has today) · the library never synced · a real sync of index 318 stuck at 42% (the host stops sending) · every sync failing (the host does not answer) · every sync refused (the host serves an index changed after it was signed) |
| `?phone=off\|empty\|pending\|several\|offline` | phone access off · nothing paired · a phone waiting · phones and tablets, two waiting · no network address |
| `?client=phone` | this browser is a paired phone, not the computer (`Catalog.client`, `PhoneAccess.canManage` are false) |
| `?seed=empty` | nobody: no history, favourites or follows. With `?sources=none` it is a first run (it no longer implies it: `?backend=m8&seed=empty` is nobody with the demo's sources, the 来源上新 lead) |
| `?seed=several` · `?seed=many` | the demo viewer in the middle of two, or five, more films, with a few searches behind them (Home's 接着看 as rows, and as a shelf; the search field's 最近搜过) |

Any switch runs the user store on its own key and the mock in memory only, so a preview never leaks into the real profile. Switches apply to the mock only: the app's window and a page JFox served run on the backend and read none (see "Which Api"). The volume is exFAT: macOS writes `._name` sidecars; every tool ignores them. `desktop/` at the repo root belongs to the backend team and is not part of this workspace: none of these commands touch it, and neither should you. The one exception is the UI contract's tooling, written by whoever owns `data/http` (spec M8 §7.1): `desktop/scripts/lib/declarations.mjs`, `desktop/scripts/contract-snapshot.mjs`, `desktop/app/src/contract/**` (the generated declaration snapshot of `data/api.ts` and `data/http/wire.ts`, and its `index.ts`), `desktop/test/contract.test.mjs` and `desktop/app/test/conformance/**`. A change of the types in `data/` shows up there as a diff (`pnpm contract:snapshot` in `desktop/`).

## Structure

```
packages/subtitle-core/   pure TypeScript, no dependencies: package schema, cue index, search, band, timecode, SRT/VTT, local packages
packages/<name>/          align, codes, query, recommend, subtitle-sync: libraries, each with its own owner, wired in data/ (see "Libraries")
apps/ui/src/
  design/      tokens.css, base.css (reset, in @layer base), materials.module.css, touch.module.css, icons.tsx + icons/<group>.tsx
  components/  primitives and product components: one .tsx and one .module.css each
  shell/       AppFrame, Sidebar, TopBar, TabBar, Backdrop, Page, KindSwitch, CatalogContext, LockScreen, ScreenBoundary
  screens/<name>/   <Name>Screen.tsx, messages.ts (its strings), shots.json (its screenshot states), its own CSS and parts
  data/        api.ts (contract), types/<domain>.ts, mockApi.ts + mock/<domain>.ts, fixtures/, filters.ts, ApiContext.tsx;
               http/ (HttpApi: the desktop backend; wire.ts is the routes' contract), conformance/ (one suite for both),
               feed.ts (ranking shared by both); the libraries' adapters: interpret.ts (query + codes), codes.ts,
               recommend.ts, alignment.ts, mock/library.ts (subtitle-sync)
  state/       userStore.ts, UserStoreContext.tsx, mediaClock.ts, videoClock.ts, hlsEngine.ts, localPlayback.ts
  i18n/        index.ts (t, tKind), format.ts, zh-CN/common.ts and en/common.ts (shared strings)
  lib/         routes, navigation, scrollMemory, kept (a screen's lists on Back), batch (显示更多), openTitle (a cover's way to the title page), hooks, floating, anchor, strip, qr, cover, random, cx, platform, preview, textFile,
               apiMode (which Api, which profile), mockSetup (preview switches → MockApi), demoApi, browserBackend, apiErrors
scripts/       shots.mjs, build.mjs, format.mjs, webkit-shots.swift
```

## Building a screen

**Edit only `screens/<name>/`.** The route, navigation entry and placeholder exist; default-export the component from `<Name>Screen.tsx`. Its strings go in `screens/<name>/messages.ts` (keys start with `<name>.`; a test enforces it), its screenshot states in `shots.json`, a glyph only it needs is drawn there with `<Glyph>`. If you need something shared (an Api field, a token, a primitive), do not patch it locally in a shared file: tell the lead, who owns `data/api.ts`, `data/types/`, `design/` and `components/`.

- Root element: `<Page title? backdrop? actions? width?>` (`shell/Page.tsx`). `backdrop` takes the lead title's `cover` (soft light behind the page; omit for black); `actions` render into the top bar; `width="narrow"` is a 760px column. The player is immersive: it owns the viewport and gets no shell.
- Routes: `#/` · `#/find?q=&f=` · `#/title/:id` · `#/play/:id?t=<seconds>&line=<seconds>&from=start&ep=<episode id>&stream=<stream id>` · `#/play/local` (route `playLocal`: the same player screen, for a file of the user's own; `local` is therefore not a title id) · `#/library` · `#/subtitles` · `#/sources` · `#/phone` · `#/settings` (`#/_kit`: gallery of every component, development builds only: a release build shows 没有这个页面 there). Build links with `href.home() find(q, filters) title(id) play(id, { startMs, lineMs, from, episode, stream }) playLocal() library(tab) …` (`lib/routes.ts`); read with `useRoute()` → `{ name, params, query, path }`, `startTimeFromQuery`, `lineTimeFromQuery`, `fromStartFromQuery`, `episodeFromQuery`, `streamFromQuery`. **Which play link**: 播放 and 继续播放 carry no time (`href.play(id, { episode, stream })`): the player resumes from the progress it keeps (when 记住播放位置 is on) and plays. 从头播放 is `{ from: 'start' }`: from 0, playing. `t` and `line` are for a link to a moment (a band, a line hit), which opens there paused. The player also keeps its line search in `q`, and takes full screen on the document element (a menu portalled to `body` would be invisible in an element's full screen). `startMs` (`t`) is video time; `lineMs` (`line`) is subtitle time (a search hit, a time on the band), which the player turns into video time with the offset of the stream it plays: link to a line with `lineMs`, never with `startMs`. `navigate(to, { replace })`, `goBack(fallback)` (never leaves the app), `<Link to>`. **Scroll**: a new place starts at the top; Back, Forward and a reload put the page where it was left (window and every `Shelf`, `lib/scrollMemory.ts`), as its content arrives, so screens do nothing for it, except to be as long again as they were: what a screen had loaded goes into `useKept(name, initial)` (`lib/kept.ts`), a `useState` that stays with the history entry (in memory; a new visit starts afresh). A horizontal scroller of your own that should come back too gets `data-scroll-memory=""`; a loading skeleton inside `role="status"` is ignored. A screen remounts when the path changes, not the query: keep tabs and filters in the query with `replace: true`. Filter tokens in the URL: `encodeTokens` / `decodeTokens` (`data/filters.ts`).
- Content kind: `useContentKind()` → `{ kind, kinds, setKind }` (`shell/CatalogContext.tsx`). **Never read `preferences.contentKind`**: it may name a kind that is not offered. Pass `kind` to Api queries and to the selectors below; word kind-dependent strings with `tKind`.
- Loading: `useAsync(() => api.x(a), [api, a])` → `{ status: 'loading'｜'ready'｜'error', data, error, refreshing, reload }`; for things that change on their own `useWatched('phone-access', (api) => api.getPhoneAccess(), [])`. `useStable(value)` keeps a derived object's identity while its content is equal. A screen that throws is caught by `ScreenBoundary`; the shell survives.
- **Lists grow when 显示更多 is pressed, never by scrolling.** `MoreButton` under a list, `MoreCard` as the last card of a `Shelf`: `loading`, `failed` (没能载入 and 重试; what was there stays), `onMore`. One press is one batch: `nextBatch` (`lib/batch.ts`) reads on until about two rows are new. What was loaded outlives a source being checked again and a title being kept or followed; only another set of sources starts the list over.
- Desktop shell: an immersive screen has no sidebar, so it keeps its own top left corner clear of the window buttons; the strip across its top is what the window is dragged by. See "Desktop shell".
- **What the build can do**: `useCapabilities()` (`shell/CatalogContext.tsx`, from `Catalog.capabilities`) → `{ browserSources, verificationWindow, subtitles, subtitleSync, phoneAccess }`. A capability that is false takes its feature out of view; nothing is simulated (see "Capabilities").
- **Who may do what is never decided by screen size.** `useIsComputer()` (`shell/CatalogContext.tsx`, from `Catalog.client`) says whether this client is the computer the app runs on; only the computer sets the app up (phone access, sources and their verification window, importing and removing subtitles, the passcode, the proxy, updates). On a phone what it may not do is not shown; where a screen would be empty without it, one line says where to do it (在电脑上导入字幕). `PhoneAccess.canManage` says the same for phone access. `useCompact()` is for layout only. `desktopShell()` only says whether the page runs inside Electron (window buttons, drag strips), not what it may do: a browser on the computer is the computer too.
- **Only what works without the mock ships.** A feature whose Api does not exist yet is left out (or shown as unavailable), not simulated in the screen: no timers that pretend to download, no fixtures that answer for a backend, no preview switches of your own.
- Done means: `pnpm typecheck`, `test`, `lint`, `build` and `shots` pass (errors under other people's folders aside), your `shots.json` covers the states you built (including one episodic and one sparse title where the screen shows titles), keyboard and reduced motion work, no sideways scrolling at 1440x900 or 390x844, and your folder is formatted.

## Design rules (approved direction; do not reinterpret)

Pure black base. White is the only accent: one white primary button per view, the band white on a faint track. Covers are portrait posters, 2:3, everywhere a title is shown; only stills taken from the video are landscape, 16:9. Translucency (`materials.module.css`: `thick` sidebar and tab bar, `regular` capsules and player bars, `thin` round buttons; `composes: regular from '../design/materials.module.css'`) is for chrome only, never for content. System typefaces. No hairline boxes, no boxes in boxes, no decorative shadows, no gradient text, no tag pills, no text-only buttons, no sentences that explain features, no emoji. Colour carries meaning only in the 8px status dot.

| Group | Tokens (`design/tokens.css`) |
| --- | --- |
| Text | `--fg` `--fg-dim` `--fg-faint` `--fg-ghost` (disabled) |
| Surfaces, fills | `--bg` `--surface-1` (panel) `-2` (dialog, menu) `-3` (tooltip) · `--fill-1..5` (rest, hover, selected, pressed) · `--glass-hover/-active` `--capsule-hover/-active` · `--separator` `--edge` `--scrim` `--shadow-float` (floating surfaces only) |
| Accent, band | `--accent` `--on-accent` `--accent-hover/-active` `--focus` · `--band` `--band-track` `--band-played` `--highlight` · `--status-ok/-attention/-error` |
| Type | `--font` `--font-display` `--font-ja` (via `lang="ja"`) · `--text-micro` 11, `-xs` 12, `-sm` 12.5 (secondary lines, times, codes), `-md` 14, `-lg` 15, `-xl` 20, `-2xl` 28, `-display` 44 (32 compact) · `--subtitle-primary/-secondary/-shadow` (over video) |
| Space | `--s-1` 4, `-1h` 6, `-2` 8, `-2h` 10, `-3` 12, `-3h` 14, `-4` 16, `-5` 20, `-6` 24, `-7` 28, `-8` 32, `-9` 36, `-10`, `-12`, `-16` · `--gutter` 18 |
| Radii, controls, motion | `--r-xs` 6, `-sm` 8, `-md` 10, `-lg` 14 (covers), `-xl` 20, `-full` · `--control-sm/md/lg` 28/36/42 · `--dur-fast/-/-slow`, `--ease` (0 under reduced motion; see "Motion") |
| Layout | `--sidebar-w` `--topbar-h` `--tabbar-h` `--page-pad-start/-end` `--page-max` 1560 `--safe-*` `--window-controls-w/-h` (desktop shell) `--z-*` · compact below 860px (`useCompact()`) |

**Touch**: on a coarse pointer (a finger) every control is at least 44 by 44px to the touch. The shared controls do it already (an invisible `::after`, or a taller box for tabs, segments, selects, sliders and menu rows); a control of your own that is drawn smaller gets `composes: target from '../design/touch.module.css';` (it uses `::after`). Text in an input, select or textarea is at least 16px there (`base.css`), or iPhone Safari zooms in on focus. Leave at least `--s-2` between two small controls side by side.

**Motion**: a new place fades in once (`AppFrame`, by the route's path; a changed query does not). Opening a title from its cover moves that cover to the head of the title page: use `TitleLink` for any link that holds a title's `Cover`. Under reduced motion neither happens. Do not animate a screen's root yourself, and nothing there with `transform`: it would become the frame of what is `fixed` inside.

**Type**: `--font` starts with `system-ui` (Chromium, so Electron) and `-apple-system` (WebKit): Latin and digits are SF, with tabular figures under `num`; CJK falls through to PingFang SC.

**Spacing**: margins, paddings and gaps use `--s-*`; half steps only inside a component. Raw px is for fixed geometry (strip heights, icon sizes) and 1–3px optical nudges. **States**: rest, hover, active (slight scale), selected (`--fill-3`, or `--fill-4` for a pressed quiet button; never white), disabled (opacity .38), focus (one 2px white ring from the global `:focus-visible`; a component that wraps an input draws the ring on the wrapper and sets `outline: none` on the input). Text is not selectable by default (it is an app); add class `selectable` to content worth copying. Class `num` gives tabular numerals. Icons: `<Icon name size />` (20 grid, 1.35px stroke at every size); every `icon` prop also takes a component drawn with `<Glyph>`.

## Primitives (`components/`; optional props marked ?)

| Component | Props |
| --- | --- |
| `Button` | `variant?: 'primary'｜'quiet'` `size?: 'md'｜'lg'` `icon?` `trailingIcon?` `href?` `block?` `busy?` `busyLabel?` + button attributes; `aria-pressed` makes a quiet toggle (pass `icon="check"`); `busy` shows a spinner in place of the label, keeps the width and ignores presses |
| `IconButton` | `icon` `label` (name and tooltip) `variant?: 'glass'｜'plain'` `size?: 'sm'｜'md'｜'lg'` `pressed?` `pressedLook?: 'solid'｜'glyph'` `href?` `tooltip?: side｜false` `shortcut?` (the key that does the same, shown after the name in the tooltip). Always the same element whatever `tooltip` is; the tooltip stays away while its menu or popover is open (`aria-expanded`). |
| `Segmented<T>` | `options: {value,label,icon?,disabled?}[]` `value` `onChange` `label` `size?` `glass?` `block?`. A radio group with one tab stop (the chosen option); arrows move and wrap, Home and End go to the ends, disabled options are skipped; the focus ring sits inside the pill. |
| `Tabs<T>` | `tabs: {value,label,count?,disabled?}[]` `value` `onChange` `label` `idBase?` (you render the panel) |
| `Field`, `TextArea` | `label` `hideLabel?` `hint?` `error?` `trailing?` (Field) + input or textarea attributes |
| `SearchField` | `value` `onChange` `onSubmit?` `label` `placeholder?` `hint?` `size?` `glass?` (false on content) `autoFocus?` |
| `Toggle`, `Select<T>`, `Stepper`, `Slider` | `checked onChange label?｜labelledBy?｜id?` (`id` for a `<label htmlFor>`) · `options value onChange` (native menu; sets its own size and colour wherever it sits) · `value onChange label step? min? max? format? decreaseShortcut? increaseShortcut?` · `value onChange label max? step? valueText?` |
| `Menu`, `MenuButton` | `MenuButton`: `label` `items: ({value,label,icon?,detail?,checked?,disabled?}｜'separator')[]` `onSelect(value, anchor)` `icon?`｜`text?` `variant?` `size?` `tooltip?` `side?` `align?` `glass?` (player only) `placeAgainst?` `onOpenChange?`. With `text`, `label` is the setting's name: the trigger is announced "label：text". The row "more" menu is `<MenuButton label={t('action.more')} size="sm" align="end" …>`. `Menu`: the same list with `open onClose anchor placeAgainst?`. Keyboard: Enter, Space, ArrowDown or ArrowUp on the trigger opens; focus lands on the checked item, else the first; arrows, Home, End move; Escape and Tab close and give the focus back to the trigger. |
| `Popover` | `open` `onClose` `anchor` (ref) `label` `side?` `align?` `glass?` `padded?` `placeAgainst?` (a ref to place against instead of the anchor, e.g. the player's control bar) — a small non-modal surface. Focus moves in when it opens: to the checked radio when it holds a group of them (`Segmented`), else to its first control Tab would reach (never an option taken out of the order with `tabindex="-1"`); Tab past the last goes on to what follows the anchor, Shift+Tab before the first back to the anchor; Escape returns focus to the anchor. |
| `Dialog`, `Sheet`, `Drawer` | `open` `onClose` `title` `actions?` `closeButton?` (native `<dialog>`; sheet rises from the bottom, drawer sits on the right and becomes a sheet on a phone). The content has room for focus rings at its edges; a sheet's title starts where its content does. On open the dialog itself takes the focus (no ring anywhere until Tab), unless the content's first control is a text field (a passcode, an address), which keeps it. |
| `Tooltip`, `FloatingTip` | `label side? shortcut?` (hover and keyboard focus, never clipped) · `x y side? variant?: 'label'｜'card'` (follows a point: the line under the pointer on the seek bar) |
| `Token` | `label` `onRemove?` `source?` — interpreted filters only: `describeToken(token, kind)`; `source`: the words of the request it was read from (`剧情片` for 类型：剧情), shown on hover and focus; leave it out when the label says them already |
| `Panel`, `Row` | `title? action? padding?: 'md'｜'none'` (opaque; never nest; `none` clips its rows to the corners) · `title detail? leading? trailing? actions? href?｜onClick? external? flush? selected? disabled?` (`actions` sit beside the link, not in it; `detail` wraps to two lines; `external` opens `href` in the system browser; `flush`: no side padding and full-width lines, for rows outside a panel) |
| `Notice` | `tone?: 'ok'｜'attention'｜'error'｜'busy'｜'idle'` `icon?` (in place of the dot, for a state the user chose: incognito) `title` `detail?` `action?` — said in place, never a coloured banner |
| `MoreButton`, `MoreCard` | `loading` `failed?` `onMore` (`MoreCard` also `ratio`): 显示更多 under a list, and as the last card of a shelf. |
| `EmptyState`, `Skeleton` | `icon? title detail? action? size?: 'page'｜'inline'｜'section'` (`section`: one left-aligned line for one section among several; also failed loads, with a retry `Button`) · `width? height? radius? ratio?`. **The action of a `page` empty state is the view's one primary** (`variant="primary"`; a second action beside it stays quiet); a `section` or `inline` action is quiet. |
| `Progress`, `Spinner`, `StatusDot` | `value: 0..1｜null` · `size? label?` · `tone: 'ok'｜'attention'｜'error'｜'idle'｜'busy'` `label?` |
| `ToastProvider`, `useToast()` | `toast('已收藏')` or `toast({ message, action?, durationMs? })`; pauses while hovered or focused |
| `QrCode`, `CopyField`, `Steps` | `value size? label?` (a real, scannable code, encoded locally) · `value label copiedMessage?` · `steps: ReactNode[]` `done?` |
| `PasscodeInput`, `PasscodeKeypad`, `FileDrop` | `value onChange onComplete? label length? error? disabled?` · the same props for the keys of a phone's passcode screen (3×4, delete at the bottom right), shown only to a coarse pointer: a phone raises no keyboard for a field nobody tapped, so put one under every `PasscodeInput` a phone can reach (the lock screen does) · `onFiles accept?: ['.srt','.vtt'] onReject? label? hint? multiple?` (extensions: `SUBTITLE_EXTENSIONS`, `VIDEO_EXTENSIONS` in `state/localPlayback.ts`) |
| `Avatar`, `Kbd`, `MetaLine`, `Highlight` | `name imageUrl? size? shape?` · children · `items: (node｜{text,numeric?,lang?})[]` `separator?: 'space'｜'dot'` `size?` (skips what is missing) · `text ranges?` |
| `ControlBar`, `ControlBarSpace` | `shape?: 'capsule'｜'panel'` `hidden?` — the player's chrome; with `useAutoHide(playing)` → `{ visible, wake, hold }` |
| `touch.module.css` | `composes: target from '../design/touch.module.css'` — a 44px touch target around a smaller control of your own |

## Product components (`components/`)

| Component | Props and behaviour |
| --- | --- |
| `Cover` | `cover` `seed?` (title id) `ratio?: '2 / 3'｜'16 / 9'｜'1 / 1'` (default `2 / 3`, a poster; `coverRatioFor(kind)`; stills are `16 / 9`) `radius?` `alt?` `eager?` (the page's own large cover: loaded and drawn with the page) `children?` (over the picture: `WatchProgress`). Generated from the palette as a blurred photograph with grain, composed for the frame's shape; no palette: a dim one derived from the id; a real `imageUrl` is blurred while `coverBlur` is on, and one that does not load leaves the generated cover in its place. |
| `DialogueBand` | `band` `durationMs` `size?: 'sm'` 3px `｜'md'` 4px `｜'lg'` 8px `｜'xl'` 36px map for the title page (its playhead is a pin) `｜'seek'` · `positionMs?` `showPlayed?` `emptyLabel?` (暂无字幕) `ticks?` `readout?` (time under the pointer) `label?` · `coverage?` (an episodic title: one segment per episode, lit where it has subtitles) `coverageLabel?` (when lit means something else, e.g. episodes with a hit) · `onSeek?(ms)` makes it a slider (drag, arrows, Page, Home, End; `stepMs?`; 44px to a finger), `onHover?({ timeMs, x, rect }｜null)`. Small sizes merge marks closer than about 1% of the width; `xl` and `seek` are exact. Without subtitles the small sizes draw a dotted track (暂无字幕 after it with `emptyLabel`); `xl` draws a plain quiet track with 暂无字幕 in its middle. |
| `TitleCard`, `TitleCardSkeleton` | `title: TitleSummary` `note?` `meta?` `to?` `coverRatio?` `hideFavourite?`. One look everywhere: a clear cover with a bookmark in its corner, the name on one line, and under it the code, the runtime, 已看完 and the editions (`meta` replaces that line: 还剩 35 分钟). `note`, why the card is there, shows on hover or keyboard focus. How far the title was watched comes from the store. |
| `TitleLink` | `title` `to?` + link attributes: the link around a title's `Cover`. The title page starts with that cover and name while the rest loads, and the cover travels to its place there (`lib/openTitle.ts`). `TitleCard` and `TitleRow` use it. |
| `WatchProgress` | `fraction` `size?: 'sm'｜'md'`: how far a title was watched, a thin bar along the bottom of a cover, with a short scrim. Decorative: say the same in words beside it. |
| `TitleList` + `TitleRow` | list: `ordered?` `label?｜labelledBy?` `endWidth?` (84 for dates; never more than 40% of the row); row: `title` `rank?` `episodeId?` (the row is about this episode: its progress, not the title's) `saysWatched?` (the row says itself how far it was watched: only the bar is drawn) `trailing?` `lead?` (replaces the code: an episode's label) `detail?` (replaces the cast column: a fact, a reason) `subtitles?` (the band to draw: an episode's) `actions?` `to?`. A 40x60 portrait thumbnail (44x66 where the row folds). Rows fold in narrow containers. |
| `EpisodeList` + `EpisodeRow` | `episode` `to` `progress?: { positionMs, completed }` `current?` `actions?` — label (`formatEpisode`), name (at least 8em), the episode's own band, runtime; folds below 720px. |
| `LineList` + `LineRow` | `startMs` `text` `languages?` `ranges?` `unclear?` `current?` `context?` `href?｜onClick?` — a line of dialogue with search hits marked. The time column is a fixed 58px (`--line-time` to change it), so lines start at one edge. |
| `SectionHeader` | `title action? level? id?` |
| `Shelf` | Pages horizontally through four cards at a time. Pass `renderHeader` to put paging controls in the heading. The controls are for a pointer: a finger moves the shelf, so it is not shown any. Otherwise `coverRatio?` (default `16 / 9`) centres the arrows over the covers. On a phone it folds into two rows; `singleRow` keeps it to one (the stills of a title). |
| `Grid` | Wraps results onto new rows using the same columns as `Shelf`. For other content, `minColumn?` sets a minimum width in pixels and fills the available space. |

Home, Find, Library and title details share the catalogue spacing in `design/tokens.css`. Both cover orientations use four columns (`--catalog-columns`), with 22px between columns, 32px between rows and 42px between sections. Below 1000px the column and section gaps shrink to 18px and 36px. At 680px and below cards use two columns, with gaps of 16px, 22px and 30px respectively. Each shelf page then has two rows of two.

Home places a featured title beside today's top five. A featured title keeps its original rank in the chart. With more than one film unfinished the lead is the latest and the others follow under it (接着看, at most 12): each goes on playing, and none of them appears again further down. Short sets of recommendations, similar titles or favourites use compact rows. See `screens/home/layout.ts` for the order and deduplication of the home sections.

## Data: `Api` (`data/api.ts`; types in `data/types/`; `MockApi` in `data/mock/`; `HttpApi` in `data/http/`)

`useApi()` is the only way out. Two implementations answer it the same way (`data/conformance/` runs one suite on both): `HttpApi`, over the desktop backend's routes (`/api/v1/jfox/*`, `data/http/wire.ts`), and `MockApi`, the demo. Methods are async, reject only with `ApiError` (`'not-found'｜'invalid'｜'unavailable'｜'needs-verification'｜'throttled'`; a `throttled` one carries `retryAfterMs`), return `null` for "no such thing"; times are ms.

| Method | Returns |
| --- | --- |
| `getCatalog()` | `{ kinds, client, capabilities }` (`kinds` never empty; `client: 'computer'｜'device'`: read it with `useIsComputer()`; `capabilities`: read them with `useCapabilities()`) |
| `getHomeFeed({ kind, signals })` | `{ recommendations: {title, reason}[], fromFollows: {title, follow}[], chart: {rank, title}[], latest: TitleSummary[] }`; `signals = selectSignals(state)`; phrase with `describeReason`. Recommendations are @jfox/recommend's ranking of the kind's titles for these signals (the chart is its popularity ranking), what has subtitles first; none when nothing personal speaks for any (the chart says it already). `latest`: the newest titles on the sources' own front pages (来源上新), at most 24, not personal; the backend has no chart yet (`[]`) |
| `getTitle(id, { hidden? })` / `getTitles(ids)` | `TitleDetail｜null` (adds studio, director, genres, stills, `episodes`, `similar`: @jfox/recommend's six most like it, never a `hidden` one) / `TitleSummary[]`. An id may be a code as typed (`jfx204`, `JFX-00204`). **The answer's `id` may differ from the one asked** (a code as typed, an id the backend has superseded): it is the title's own; a screen that asked by another calls `useCanonicalTitle(asked, answered)`, which moves the profile's entries (`UserStore.rekeyTitle`) |
| `getStreams({ titleId, episodeId? })` | `Stream[]`: `sourceName` `quality` `alignment { state, offsetMs, confidence }` `durationMs` `playback: { url, mimeType }｜null` (null in the mock; with the backend a same-origin play address, `/api/v1/jfox/play/<id>`, MP4 or HLS). Rejects `not-found` for an unknown title, `needs-verification` when every source that could play it asks for its human check |
| `interpretRequest(text)` → `searchTitles({ tokens, kind?, sort?, limit?, offset? })` | `Interpretation`: `tokens: FilterToken[]` (keyword, kind, code, person, series, director, studio, genre, releasedFrom/Until, max/minRuntime, subtitleLanguage, hasSubtitles, dialogue, similarTo; any of them `negated: true`, 不要演员甲; a `code` may carry the `variant` glued to it, `JFX-204-C`: `sub`), `spans` (`spans[i]`: where in `text` `tokens[i]` was read from), `sort` (an order said in words: 最新, 对白最多; else `null`), `ignored` and `remainder` spans. Nothing typed is dropped: what no rule knows is a keyword → `{ titles, total }`; a `kind` token wins over `kind`; `sort: 'relevance'｜'newest'｜'dialogue'` (default newest); `limit: 0` asks for the total only. A code matches however it is written (`JFX-00204` is `JFX-204`) |
| `searchSubtitles({ text, languages?, titleId?, episodeId?, titleIds?, kind?, limit? })` | `{ hits: {title, episodeId, episodeNumber, cueIndex, startMs, endMs, text, ranges}[], total }`; `titleIds` limits it to the titles a set of tokens matched |
| `getSubtitlePackage(ref)` · `getSubtitleLibrary()` `syncSubtitleLibrary()` · `importSubtitles({ target, filename, content, language })` `removeImportedSubtitles(target)` | `SubtitlePackage｜null` · `{ state, progress, titleCount, sizeBytes, lastSyncedAt, indexRevision, failure: {reason: 'offline'｜'unavailable'｜'rejected', at}｜null, lastSync: {added, updated}｜null, recent[], imported: {target, title, language, cueCount, filename, importedAt}[] }` (a sync that fails rejects and leaves `state: 'error'`; `added`, `updated` count titles) · `{ cueCount, diagnostics }` |
| `getSources()` `setSourceEnabled` `inspectRepository(address)` `installPlugins(address, ids)` `removeSource` `checkSource(id)` `verifySource` | `Source`: `role` `enabled` `health: 'ok'｜'needs-verification'｜'error'｜'unknown'` `checkedAt` `provides` `address` `version` `problem: 'unreachable'｜'timeout'｜'blocked'｜'outdated'｜'unsupported'｜null` (`unsupported`: it loads its site in a way this build has not, 需要更新版本的 JFox). `inspectRepository` installs nothing: `{ status: 'ok', repository: { address, plugins: PluginPreview[] } }` or `{ status: 'problem', problem: 'unreachable'｜'unreadable'｜'hash-mismatch'｜'incompatible'｜'empty'｜'installed'｜'too-large', requires }`. `PluginPreview.state: 'new'｜'update'｜'installed'｜'incompatible'｜'rejected'`, with `current` (the installed version), `added` (an update's new hosts and permissions) and `rejection: 'checks'｜'other-repository'`; permissions now include `browser`. `installPlugins` installs the `new` ones and applies the `update`s, all or nothing; which ids can go is `installable(found, capabilities)`, which the dialog starts with chosen is `chosenAtFirst` (all of them but a video plugin that provides no streams), and what goes is `confirmation(found, capabilities, chosen).ids` (`screens/sources/repository.ts`). Each installed source is checked once as it goes in: a video source is `ok` (or `needs-verification`) with `checkedAt`; a metadata source with nothing it knows to ask for stays `unknown`, `checkedAt: null`. Switching a source on or off checks nothing. A check that had nothing to ask leaves `unknown` with a `checkedAt` (状态不明，…检查过). The backend takes an `https` address without credentials, port or fragment (`readAddress`, `screens/sources/logic.ts`: `invalid`, `insecure`, `port`). `addSource` is gone: nothing installs without the preview. |
| `getPhoneAccess()` `setPhoneAccessEnabled` `approveDevice` `declineDevice` `removeDevice` | `{ canManage, enabled, address, pairingUrl, devices: {id, name, state, lastSeenAt, kind?, requestedAt?, current?}[] }`; `current` marks the phone the page is open on. `canManage`: this client is the computer; only then are the switch and the device buttons shown (the backend refuses them from a phone). |
| `getAppLock()` `verifyAppLock(passcode)` `setAppLock(passcode｜null, current?)` `unlockApp(passcode)` `lockApp()` | `{ enabled, locked, length, biometrics, retryAfterMs }`. The backend owns the passcode; the shell shows `LockScreen` instead of the app while `locked`, and a set passcode locks the app at the next start. `verifyAppLock` checks the current passcode without changing anything else (ask it first when changing the passcode). **Wrong passcodes are throttled**, wherever they are tried: after five in a row nothing is checked for 30 s, then 1, 5 and 15 minutes after each further wrong one; a right one resets the count. `retryAfterMs` (0 when free) says how long is left; `unlockApp` answers with it, `verifyAppLock` and `setAppLock` reject with `throttled` and `retryAfterMs` during a wait, and `app-lock` fires when a wait starts. Show the wait (`lock.wait`: 30 秒后再试) and turn the field off meanwhile, as the lock screen does. |
| `getUserState?(since)` `saveUserState?(base, state)` | the one document of what the user keeps, for the computer and its phones; only `state/userSync.ts` calls them |
| `watch(topic, listener)` | topics `'subtitle-library'｜'sources'｜'phone-access'｜'app-lock'｜'update'｜'user-state'`; no payload: read again (or use `useWatched`). Over the backend one event stream carries them, and after a reconnect every topic that has listeners fires once |

`TitleSummary`: `id` `kind` `code｜null` `name` (`titleName(title)`) `cast[]` `series｜null` `releaseDate｜null` `runtimeMinutes｜null` `cover { palette｜null, imageUrl｜null }` `subtitles｜null` (`languages` `revision` `origin: 'library'｜'local'` `updatedAt｜null` `durationMs` `band`) `episodeCount｜null` `coverage｜null`. A `local` origin is the user's own import: it has no alignment with any stream. `RecommendationReason`: `followedPerson｜Series｜Studio｜Director { name }`, `sameSeriesAsFavourite { ref, series }`, `sameSeriesAndDirectorAsWatched { ref }`, `sharedGenres { ref, genres }`, `sameSeries｜sameCast｜sameDirector｜sameStudio` with `source?: { ref, signal: 'favourite'｜'finished' }` (with it: 和你看完的 JFX-117 同样出自片商二; without, on a title page: 同样出自片商二), `sameGenres { genres }`, `popular { rank }` (a chart filler); `describeReason` words them all.

**The mock** (`data/mockApi.ts`, `data/mock/*`) stands in for the backend and behaves like it where screens depend on it: with `storage` (main.tsx passes it) the app lock, imported subtitles, installed sources and phone access survive a reload; a paired phone (`client: 'phone'`) cannot manage. `MockApiOptions`: `latencyMs` `hold` `kinds` `now` `appLock: {passcode, locked?}` `syncMs` `sources: 'demo'｜'none'｜'error'｜'unsupported'｜'off'｜'removed'` `library: 'synced'｜'never'｜'syncing'｜'failing'｜'tampered'` `phone: 'paired'｜'off'｜'empty'｜'pending'｜'several'｜'offline'` `client` `appVersion` `storage` `storageKey` `capabilities` (missing members true) `catalogue: 'demo'｜'large'｜'broken'` `chart` (false: no weekly chart) `challenge` (start with the sites asking for their check; `MockApi.setChallenge(on)` in tests). Tests construct it directly with these; the app reads them from the preview switches. As the backend, the catalogue is what the installed sources describe: with none installed nothing is found, named or recommended (a first run); once one was, its titles stay nameable by id after every source is gone; JFX-143 is known but no video source plays it. Without `capabilities.subtitles` no title, episode or stream has subtitles, a condition on subtitles or dialogue matches nothing (excluded, everything) and 对白最多 orders as 最新. Sample plugin repositories (never shown or suggested in the interface): `SAMPLE_REPOSITORIES` in `data/fixtures/system.ts`. Helpers: `hasSubtitles(title)`, `isEpisodic`, `playableKey(ref)`, `toTitleRef`. Fixtures: the ten live-action titles of the brief (JFX-204 resumes inside a line at 00:42:48) and seven animation titles; `fixtureSummary(id)` for tests and the gallery. The demo dialogue (`data/fixtures/lines.ts`) is 241 lines in 20 scenes; each film or episode opens on a scene picked by a hash of its id and walks on from there, saying no line more than three times, and a few phrases (好久不见, 电车) are said only in some titles (`LineChoice`). Search counts are therefore believable: 好久不见 is in JFX-188 and JFX-209 (two lines each) and three animation titles; 电车 in JFX-204 and JFX-175. Do not assert a line's text at a time of a film in a test; search for it.

### Which Api (`lib/apiMode.ts`, decided once by `main.tsx`)

| Mode | When | Api, profile |
| --- | --- | --- |
| `http` | the app's own window (`window.jfoxDesktop.shell === 'electron'`), or a page JFox served (`GET /__jfox/env.json` answers exactly `{ backend: 'jfox', version: 1 }`; asked without the bridge, on http(s), with no preview switch, `no-store`, 1.5 s) | `HttpApi` on the page's origin (`window.fetch`, an `EventSource` adapter, the `hp_csrf` cookie as `x-csrf-token`); the profile under `jfox.profile`, starting from `EMPTY_USER_STATE`. On its first start it keeps only the valid preferences of an old `jfox.user` (every build before M8 seeded it with the demo viewer on this origin) and removes `jfox.user` and `jfox.mock` |
| `demo` | the app's window with 演示数据 on (Settings › 关于, development builds only; `localStorage['jfox.demo'] = '1'`, then a reload) | `MockApi` with the demo sources and viewer on `jfox.demo.user` and `jfox.demo.mock`; the app lock (its five methods and `watch('app-lock')`) stays the backend's (`lib/demoApi.ts`). The sidebar says 演示数据 under the wordmark. Compiled out of `pnpm build --release` |
| `mock` | everything else: `pnpm dev`, `pnpm shots`, file://, a `?shell=` preview | `MockApi` and the demo viewer on `jfox.user` and `jfox.mock`, the preview switches applied (`lib/mockSetup.ts`), as before |

`isDesktopShell()` still only means "inside Electron" (layout); who may manage is still `useIsComputer()`. Screens never ask which mode runs: only the sidebar's demo marker reads `useApiMode()`.

### Capabilities (`Catalog.capabilities`, `useCapabilities()`)

What this build of the backend can do. `MockApi` grants all five (`?backend=m8` none, `?sync=none` all but `subtitleSync`); the desktop backend grants `browserSources`, `verificationWindow` and `subtitles`; a catalogue that cannot be read grants none. A false capability takes its feature out of view; nothing is simulated:

| Capability | When false |
| --- | --- |
| `phoneAccess` | Phone leaves the sidebar and the tab bar's More (which on a phone also holds 字幕库: the bar has four places and More); `#/phone` is `EmptyState` 手机访问暂不可用 |
| `subtitles` | `#/subtitles` is `EmptyState` 字幕库暂不可用 with 打开本地视频 (a local video with its own subtitles needs no library); Find has no 台词 tab and no 只看有字幕, offers no 对白最多, suggests no request about subtitles or dialogue (试试: the release and the length), and leaves such a condition out of a request (the search field then says only what is left); the title page offers no import. No title has subtitles: the band shows 暂无字幕. `searchSubtitles` and the library methods reject `unavailable`, `getSubtitlePackage` resolves `null` |
| `subtitleSync` | there is no central library to download from, so nothing on `#/subtitles` speaks of a sync: it is the files imported on this device (已导入 3 部, else 还没有导入字幕) with 导入字幕 and 打开本地视频. `syncSubtitleLibrary` only reads them again |
| `verificationWindow` | Sources says 需要验证 and offers no 打开验证窗口; `verifySource` rejects `unavailable` |
| `browserSources` | a plugin (new or update) with the `browser` permission is listed with 需要更新版本的 JFox and left out of `installable()`; an installed one is `error` / `unsupported` |

### States a screen shows for the backend

- **No source, or none on** (`lib/sourceState.ts`: `plays`, `wayToPlay`, `sourceGap`): with none installed the way on is 添加来源, with sources that are off or do not play it is 管理来源. Home (see the lead above); Find's empty results (还没有来源, or 没有启用的来源); the title page's empty streams (还没有来源 / 添加来源, 没有启用的来源 / 管理来源, else 没有可用的线路 / 管理来源); a title or play link the catalogue does not know (`TitleNotFound`, `screens/title/`: 添加来源 alone with no source; 管理来源 with 去找片 quiet beside it while none plays; else 去找片).
- **`needs-verification`**: the sources that could answer want their human check (the backend says so; M7 brings the window). The player shows `EmptyState` 来源需要验证 with 查看来源 (and 打开本地视频); the title page's streams a `Notice tone="attention"` 来源需要验证 with 查看来源, its 播放 off and its band not a way in; Find a section `EmptyState` with 查看来源; Home with nothing to show, when a source that is on waits for its check, `EmptyState` 来源需要验证 with 查看来源. Test for it with `needsVerification(error)` (`lib/apiErrors.ts`).
- **Images that do not load** (a cover of a source that is off, a cover the site no longer has): `Cover`, `Backdrop` and the player's `Still` draw what they draw without an image; never a broken image.

## State: `UserStore` (`state/userStore.ts`)

`useUserState()` (immutable state), `useUserStore()` (actions), `usePreference(key)` → `[value, set]`. Persisted to the window's localStorage, under the key of the mode (`jfox.profile` on the backend; see "Which Api"). On the backend `state/userSync.ts` keeps it the same on the computer and every paired phone: localStorage stays the local copy (a start never waits, a change made offline is kept), `jfox.profile.base` is the document last agreed on, and a change made on both sides at once is merged entry by entry against it. Preferences stay with each device; a new phone starts from the computer's, without its volume, mute and incognito. Screens use only this interface. The demo seeds a viewer as `initial`; on the backend it is `EMPTY_USER_STATE`.

- State: `favourites: {titleId, kind, addedAt}[]`, `follows: {kind: 'person'｜'series'｜'studio', name, contentKind?}[]`, `progress` and `history` keyed by `playableKey` (each entry carries its content `kind`), `subtitleOffsets`, `localFiles` (`{offsetMs, updatedAt}` by `fileFingerprint`, the last 200), `hidden` (title ids kept out of recommendations), `preferences { subtitleMode {primary, secondary}, subtitleSize: 'small'｜'standard'｜'large'｜'largest', playbackRate, autoplayNext, rememberPosition, autoTranslate, subtitleSync, coverBlur, incognito, locale, contentKind, volume (0..1), muted }`, `searches` (what was searched for, the last six, newest first). `SUBTITLE_SIZES`, `SUBTITLE_SCALE` (0.85/1/1.2/1.45: multiply `--subtitle-primary/-secondary`), `PLAYBACK_RATES`. `autoTranslate` off puts original (Japanese) names first in `titleName`/`localized`; the app handles it.
- Actions: `toggleFavourite(title)`, `restoreFavourite(entry, index)`, `setFollowing(target, on)`, `restoreFollow(target, index)`, `recordProgress({ kind, titleId, episodeId?, positionMs, durationMs, streamId? })` (ignored while incognito; completed at 95%; throttle it in the player), `removeFromHistory(ref)`, `restoreHistory(entry, index?)`, `clearHistory(kind?)`, `setSubtitleOffset(ref, streamId, ms｜null)`, `setLocalSubtitleOffset(fingerprint, ms｜null)` (both ignore a value while incognito: it would record what was watched; keep the session's offset in component state), `setHidden(titleId, on)`, `rekeyTitle(from, to)` (the Api answered a title under another id: favourites, hidden, and the progress, history and subtitle offsets of its units move, the newer entry winning; `useCanonicalTitle(asked, answered)` calls it), `rememberSearch(text)` (ignored while incognito), `clearSearches()`, `setPreference`, `reset()`.
- Selectors, all taking an optional content kind: `selectFavourites`, `selectFollows`, `selectHistory`, `selectContinueWatching`, `selectUnfinished` (every title left in the middle, latest first; the former is its first); plus `selectWatched(state, ref)` → `{ positionMs, fraction, completed }｜null` (a series speaks by the episode seen last, and is not finished by one), `isFavourite`, `isFollowing`, `getProgress`, `getSubtitleOffset`, `getLocalSubtitleOffset(state, fingerprint)`, `selectSignals(state, now?)`. The last reads the history with @jfox/recommend's `classifyHistory`: `watched` (anything finished), `inProgress`, `abandoned` (left before half and untouched for 30 days; a glance of under two minutes that long ago is forgotten), with favourites, follows and `hidden`.

## Playback: `MediaClock` (`state/mediaClock.ts`, `state/videoClock.ts`) and `subtitle-core`

`MediaClock`: `currentTime` `duration` (ms) `status: 'idle'｜'loading'｜'playing'｜'paused'｜'buffering'｜'ended'｜'error'` `playing` (time is advancing) `paused` (playback is not wanted: this decides whether the button reads play or pause) `rate` `volume` (0..1) `muted` `error: { code: 'aborted'｜'network'｜'decode'｜'unsupported', message }｜null`; `play()` `pause()` `seek(ms)` `setRate(r)` `setVolume(v)` `setMuted(on)` `subscribe` `getSnapshot` `dispose`; `useMediaClock(clock)` re-renders per tick. Read time from the clock only. On `ended`, an episodic title moves to the next episode. Volume and mute are kept from one title to the next (`keepAudio`, `screens/player/memory.ts`). Keys: Space plays and pauses, ← and → move 10 s, ↑ and ↓ the volume, M, F, `[` and `]` the subtitles' offset; each control's tooltip names its key.

- `new SimulatedClock({ durationMs, startMs?, speed?, rate? })`: no media behind it (`Stream.playback` is `null` in the mock). `speed` is the demo speed: `config.demoClockSpeed`, 20x. Never `loading`, `buffering` or `error`; keeps a volume for the controls.
- `new VideoElementClock(video, { startMs?, rate?, volume?, muted?, tickMs? })`: over a `<video>` whose `src` you set (`Stream.playback.url`, or `URL.createObjectURL(file)`; not `<source>` children, or a file the engine cannot play never arrives as `error`). `loading` until the metadata is there, `buffering` while it waits for data or a seek, ticks every 50 ms while playing, follows media keys. A seek or `startMs` given before the metadata is applied when it arrives. `fail(code)` reports a failure the element cannot see (hls.js gave up: `network`; nothing plays the format: `unsupported`) as its own `error`. `dispose()` leaves the element alone. On iOS the page cannot set the volume: only `muted` works there.
- **A stream of the backend** (`state/hlsEngine.ts`): `attachStream(element, playback, { loadHls, onFatal, onUnsupported })` → `stop()`. MP4 goes to `element.src`; HLS (`application/vnd.apple.mpegurl`) through hls.js where `Hls.isSupported()` (loaded once from the shell, `loadHls()`; worker `/__jfox/vendor/hls/hls.worker.js`), else natively where `canPlayType` says so, else `onUnsupported`. A fatal hls.js error is `onFatal`. `stop()` destroys the hls.js instance and lets the element go: call it on a stream change and on unmount. The catalogue player retries a failed stream by itself with the same play address, where it was and as it was (the backend resolves it anew; an address signed at the site may have expired): one retry, given back after 30 s of playback since the last (`screens/player/recovery.ts`); then today's error state.

`@jfox/subtitle-core`: `SubtitlePackage` (`unit: { titleId, episodeId, episodeNumber? }`, cues with `flags` `'unclear'｜'song'｜'sign'` and `speaker?`); `createCueIndex(cues)` → `at/indexAt(t)` `next(t)` `previous(t, graceMs)` `nearestIndex(t, tolerance)` `range(from, to)` (indices of overlapping cues); `toSubtitleTime(mediaMs, offsetMs)`; `searchCues` (case, width and kana insensitive), `splitByRanges`; `deriveBand`, `dialogueShare`, `binBand`, `bandRuns`, `intervalAt`; `formatTimecode`, `parseTimecode`; `parseSrt`, `parseVtt`, `parseSubtitles` (diagnostics, never throw), `serializeVtt`; `checkPackage`, `hasFlag`; `createLocalPackage`, `pairCues`, `guessLanguage` (below).

### A local video with the user's own subtitles (`#/play/local`)

The player screen renders this route too (`useRoute().name === 'playLocal'`; there is no title id). Nothing leaves the device, and nothing here goes through the `Api`.

```ts
const session = useLocalSession();                      // { video: File, subtitles: File[] }｜null: then ask with FileDrop
const { video, subtitles, rejected } = sortLocalFiles(files);   // one video, up to two subtitle files, the names of the rest
const url = URL.createObjectURL(video);                 // <video src={url}>; revoke it on unmount
const clock = new VideoElementClock(element);           // status 'error', error.code 'unsupported': say so, offer another file

// per subtitle file; readTextFile (lib/textFile) reads UTF-8, UTF-16, GB18030, Shift_JIS and Big5
const parsed = parseSubtitles(await readTextFile(file), file.name);   // null: neither SRT nor VTT
const track = { language: guessLanguage(parsed.cues) ?? 'zh', cues: parsed.cues };   // 'ja'｜'zh'｜'en'｜'ko' by script; let the user correct it

const fingerprint = fileFingerprint({ name: video.name, size: video.size, durationMs: clock.duration });   // once duration > 0
const { pack, pairing } = createLocalPackage({
  id: localPackageId(fingerprint),
  durationMs: clock.duration,
  primary: first,                                       // the track the viewer reads (preferences.subtitleMode.primary): it sets the timeline
  secondary: second,                                    // optional: paired with the first by time
});
const offsetMs = getLocalSubtitleOffset(state, fingerprint) ?? 0;
createCueIndex(pack.cues).at(toSubtitleTime(clock.currentTime, offsetMs));
store.setLocalSubtitleOffset(fingerprint, offsetMs);    // null forgets it
```

`createLocalPackage` returns a schema v1 package (revision 0, band derived from the cues, at least as long as its last cue). With two files the first sets the timeline; a cue of the second joins every cue of the first that it overlaps for at least half of the shorter of the two (`minOverlap`), and what matches nothing stays as a cue in the second language only. `pairing: { paired, primaryOnly, secondaryOnly }` tells how well the files went together (`null` with one file). Nothing is shifted. `state/localPlayback.ts`: `fileFingerprint` (a hash of the name, the size, the length to the second: no file name is ever stored), `localPackageId`, `sortLocalFiles`, `VIDEO_EXTENSIONS`, `SUBTITLE_EXTENSIONS`, and the in-memory hand-over `setLocalSession(…)` → `navigate(href.playLocal())` → `useLocalSession()`, for a screen that collects the files itself. Progress of a local file is not recorded.

## Desktop shell (`lib/platform.ts`)

The Electron preload exposes `window.jfoxDesktop = { shell, platform, version }` (the backend's plan adds `onVerificationDone(callback)` with the verification window, M7: typed as optional, check before use). `desktopShell()` returns it (or `null` in a browser), `isDesktopShell()`, `isApplePlatform()`. The shell serves the UI build on `http://127.0.0.1:<port>/`, `/__jfox/env.json` (how a page knows JFox served it) and hls.js at `/__jfox/vendor/hls/hls.min.js` and `hls.worker.js` in every build; the window's CSP allows scripts and workers from its own origin only, which is why hls.js is not bundled and is loaded from there. `main.tsx` then sets `data-shell="desktop"` and `data-platform` on `<html>`, and `data-window="fullscreen"` while the window fills its screen. Outside Electron none of this exists and nothing changes. `?shell=darwin` previews it (`pnpm shots shell`).

- macOS hides the title bar and floats the window buttons over the page's top left corner (hidden-inset). `--window-controls-w` (96px) and `--window-controls-h` (60px) are the corner they need, measured from the window's corner; both are 0 in a browser, on other platforms and in full screen. The sidebar starts under them. A screen without the sidebar (the player) keeps that corner free of its own controls: `left: max(var(--s-4), var(--window-controls-w))`, or `top` below `--window-controls-h`.
- Dragging (`-webkit-app-region`, in `base.css`): class `window-drag` marks an empty stretch of chrome as a handle. Links, buttons, inputs and sliders are never part of one, wherever they are, and dialogs, menus and popovers neither; anything else inside a handle that must take clicks gets `window-no-drag`. Marked already: the sidebar's top, the top bar, and for immersive screens and the lock screen a strip `--window-controls-h` high across the top of the window (`window-handle`; `AppFrame` and `LockScreen` add it). A handle swallows pointer events: in the shell, the top of the player as high as the window buttons' corner do not see clicks or pointer moves.
- Windows draws its buttons over the top right corner: `--window-controls-end-w` (138px) and `--window-controls-end-h` (40px), 0 everywhere else and in full screen. What sits at the top right (the top bar's end, the player's and the still viewer's close buttons, a drawer's head) keeps clear of it the same way. `?shell=win32` previews it (`pnpm shots shell-windows play-lines-windows settings-notices-windows`).

## Libraries (`packages/<name>`)

`@jfox/align`, `@jfox/codes`, `@jfox/query`, `@jfox/recommend`, `@jfox/subtitle-sync`: each with `src/index.ts` (the public surface), `test/*.test.ts` and a `README.md` that is its specification. Their owners work inside their own folder only: each is in `pnpm typecheck`, `test` and `lint`, and `@jfox/<name>` resolves to `packages/<name>/src/index.ts` from the UI, from vitest and from Vite (one wildcard each in `apps/ui/tsconfig.json`, `vitest.config.ts`, `apps/ui/vite.config.ts`). Zero runtime dependencies; the compiler sees `ES2023` only (no DOM, no Node types), so platform services come in as parameters. Only `subtitle-sync` imports another package (`@jfox/subtitle-core`).

**Wired in `data/`** (the lead's; screens never import a library for something the Api answers). Each adapter is thin and has its tests beside it:

| Library | Adapter | What uses it |
| --- | --- | --- |
| `@jfox/query` | `data/interpret.ts`: `createRequestReader(vocabulary).read(text, currentYear)` → `Interpretation`. Maps the library's tokens onto `FilterToken` (a range becomes `releasedFrom` and `releasedUntil`; an excluded open range is the range that is left; an order the search has becomes `sort`, one it has not stays the words typed) and keeps every span | `MockApi.interpretRequest`, with the names, genres and code labels of the titles on offer (kind words only when two kinds are) |
| `@jfox/codes` | `data/codes.ts`: `canonicalCode`, `sameCode`, `findCodes` (each with the variant glued to it), `setAside` (a tag, a site, an extension around a code), `codeLabels`; `describeVariant` in `i18n/format.ts` | the interpreter (`jfx204`, `JFX-00204`, `[xxx]JFX-204-C` are `JFX-204`; `-C` is the variant `sub`, shown as 番号：JFX-204（中字版）), `searchTitles`' code matching, `getTitle` and `getTitles` by code |
| `@jfox/recommend` | `data/recommend.ts`: `toSignals`, `tasteReason` (the README's mapping onto `RecommendationReason`), `similarityReason`, `recommenderCache` (one recommender per content kind) | `MockApi.getHomeFeed`, `TitleDetail.similar` |
| `@jfox/subtitle-sync` | `data/mock/library.ts`: a throw-away publisher (Ed25519 keys made at start-up with WebCrypto, a key statement, a signed index of the fixture packages), a static host in memory, and the client (`runSync` into a `MemoryStorage`) | `getSubtitleLibrary`, `syncSubtitleLibrary`: every figure the Subtitles screen shows is what the sync reports; what a sync stores is applied to the catalogue |
| `@jfox/align` | `data/alignment.ts`: `referenceActivity(pack)`, `createAlignmentSession(reference, sampleRate)` (the README's loop: from ten minutes, once a minute), `toStreamAlignment`, `alignedSubtitles`; `describeAlignment(decision)` in `i18n/format.ts` | nothing yet: for the player, once a stream's audio can be decoded |

The mock's subtitle library tells one story: index 317 was synced 38 minutes before the app started; 318, issued since, gives JFX-209 English subtitles, so the catalogue starts with JFX-209 at revision 1 (中文、日本語) and 立即同步 brings revision 2 (更新了 1 部). The keys live only in memory: a reload starts over. A page without WebCrypto Ed25519 (a phone over plain http) reports a library that never synced. `subtitle-sync` verifies and never signs; only the mock's publisher signs, and only with keys it made a moment before.

## Conventions

- No UI kit, CSS framework, icon library, web font or runtime network request. Plain CSS Modules, camelCase class names, tokens only.
- The app starts in English (`DEFAULT_LOCALE` in `i18n/index.ts`) and keeps what the user chooses in Settings. zh-CN stays the language the keys are written in: a catalogue that lacks a key falls back to it, and `messages.test.ts` wants every key in all three.
- Every user-visible string goes through `t('key', params)` or `tKind('base', kind, params)` (`base.live-action` and `base.animation`: 演员 or 声优). Keys and parameters are type-checked. Formatters in `i18n/format.ts`: `formatRuntime` `formatClock` `formatList` `formatMonthDay` `formatDate` `formatMoment` `formatAgo` (刚刚, 12 分钟前, 3 小时前, 昨天, 4 天前, then a date) `spaceBefore` (the space after a time or a code before a Chinese word: `今天 21:40 用过`) `formatCount` `formatBytes` `formatOffset` `formatEpisode` `formatTitleRef` `languageName` (zh, ja, en, ko) `localized` `titleName` `describeReason` `describeToken` `describeVariant` (a code's variant: 中字版) `describeAlignment` (an alignment's decision: 已自动对齐); `keepRefsTogether(text)` for a sentence that wraps (a code or a `《name》` in it stays on one line). Shared strings worth knowing: `action.undo`, `control.value` (`{label}：{value}`). A second language: fill `en` in your `messages.ts` (missing keys fall back to zh-CN). Only `offeredLocales` (zh-CN today) may be offered in Settings.
- Chinese typography: full-width punctuation, a space between CJK and Latin letters or digits (`118 分钟`), `、` in lists, a title named in a sentence as ` JFX-188 ` or `《夜之车站》` (`formatTitleRef`), `num` on anything numeric that lines up.
- Content is fictional and safe for work everywhere, fixtures and tests included: 演员甲, JFX-204, 片商一. No real names, brands or sites.
- Tests: vitest, pure logic only (stores, formatters, routing, data, geometry in `lib/`), next to the code as `*.test.ts`. No snapshot tests, no DOM.

## Phase 2: animation

Nothing of it shows while `getCatalog().kinds` has one entry; `?kinds=all` shows it. What exists: `ContentKind` on titles, packages, queries, tokens, favourites, follows and progress; `KindSwitch` in the top bar (its own row on a phone); `useContentKind()`; per-kind wording (`tKind`); episodic titles (`episodeCount`, `coverage`, `TitleDetail.episodes` with `season` `number` `label`, `PlayableRef.episodeId`, a package per episode); a cover shape per kind (`coverRatioFor`, both `2 / 3` today); the Home lead for an episode. Fixtures to build against: `ani-yoru-no-eki` (12 episodes, 3 with subtitles, in progress at episode 3), `ani-natsu-no-oto` (season 2, complete, one special), `ani-kaze-no-machi` and `ani-machikado` (films), `ani-fuyu-no-hikari`, `ani-tsuki-no-yubin` (two unnumbered specials, no subtitles), `ani-hoshikuzu` (no code, no metadata, no cover art, no subtitles). Every screen must render these without gaps or "null".

## Libraries wired into the interface (2026-12-14)

What changed for screens, and the call sites that changed with it:

- **Find**: the interpreter is @jfox/query. A token may be `negated` (`describeToken` says 演员：不要演员甲; `phraseOf` writes 不要演员甲, 没有字幕, 没有英文字幕) and a code may carry a `variant`; a keyword is written back in quotes (`“最早”`) so that it stays a word. An order said in words becomes the `sort` of the address unless one was chosen (`FindScreen.tsx`). The tokens show the words they were read from (`Token source`): Find reads its sentence again for the spans.
- **Title**: `getTitle(id, { hidden })` (`TitleScreen.tsx`); similar titles are the library's, up to six, with `sameGenres` among the reasons.
- **Subtitles**: titles, size, index version, what a sync brought and why one failed are real; the first 立即同步 of the demo brings one update (`library.test.ts` says so).
- **Home**: unchanged code; seven recommendations for the demo viewer, the two without subtitles last.
- Encoding of tokens in the address: `-person:演员甲` excludes, `code:JFX-204/sub` carries a variant (`data/filters.ts`).

## Switch-over after the shared fix pass (2026-12-14)

The shared layer now has what several screens built for themselves. Replace your local copy with the shared one when you fix your screen, and delete the copy; until then your screen still works.

| Was local | Use now | Screens |
| --- | --- | --- |
| `RowMenu.tsx` (focus into the menu, focus back on Escape, a trigger that stays mounted) | `MenuButton` (`label={t('action.more')} size="sm" align="end"`); `onSelect(value, anchor)` gives the trigger for `closest('li')` | library, sources |
| `BusyButton.tsx` | `Button busy busyLabel` | sources |
| `?preview=…`, `?sources=fresh`, `?sync=…`, `?import=…`, `&preview=loading`, `?title=loading`, the phone preview port, the library preview store | the shared preview switches (`?latency=hold`, `?sources=none | error`, `?sync=never | syncing | failed`, `?phone=…`, `?client=phone`, `?seed=empty`); ask the lead for a missing one. Never call a mutating Api method from a preview. | find, title, library, phone, subtitles, sources |
| the sources service's fixture resolver, install overlay, `check()` stand-in, version and problem overlay | `api.inspectRepository`, `api.installPlugins`, `api.checkSource`, `Source.version`, `Source.problem` | sources |
| `useCompact()` or `desktopShell()` deciding who may manage | `useIsComputer()`, `PhoneAccess.canManage` | phone, sources (verification window) |
| `removeDevice` for 拒绝; `lastSeenAt` as the scan time; the phone glyph for every device | `declineDevice`, `requestedAt`, `kind` | phone |
| `momentBefore()`; `ago()`/`formatAgo()` | `spaceBefore()`, `formatAgo()` in `i18n/format.ts` | phone, sources |
| `localPreferences.ts` (`jfox.user.settings`) | `usePreference('subtitleSize'｜'playbackRate'｜'autoplayNext'｜'rememberPosition'｜'autoTranslate')`; `SUBTITLE_SIZES`, `SUBTITLE_SCALE`, `PLAYBACK_RATES` from `state/userStore`. main.tsx moves the old key's values into the store once. | settings (rows), player (must read them) |
| three-step passcode change that learns late that the current one was wrong | `api.verifyAppLock(current)` right after the first entry | settings |
| `INDEX_REVISION`, the derived sync failure and outcome, in-memory imports, `revision === 0` as "local" | `indexRevision`, `failure`, `lastSync`, `imported`, `removeImportedSubtitles`, `SubtitleSummary.origin`, `updatedAt` | subtitles, title |
| `revisionDate` from `recent` | `SubtitleSummary.updatedAt` | title |
| `playHref` appending `&stream=`; the undocumented `?stream`; band and line links in `t` | `href.play(id, { stream, lineMs })`, `streamFromQuery`, `lineTimeFromQuery` | title, find, player |
| `LibraryRow` copying `TitleRow`; `episodeAsTitle` | `TitleRow detail lead subtitles` | subtitles, library |
| `DeviceRow` | `Row flush` | phone |
| `SectionEmpty`, `IncognitoNotice` | `EmptyState size="section"`, `Notice tone="idle" icon="incognito"` | library |
| `library.undo` | `action.undo` (and `restoreFavourite`, `restoreFollow`, `restoreHistory`, `clearHistory(kind)`) | library |
| `player.lang.ko` | `languageName('ko')` | player |
| time-column overrides on `LineRow` (`min-width: 56px`, two-class grid override) | nothing: the column is fixed; `--line-time` if you need another width | find, player |
| the title page's `.pin` over the xl band | nothing: the xl head is a pin | title |
| local `.panel { overflow: hidden }`; `Select` size and colour resets in rows; inset focus rings in drawers; the sheet's `--s-2` content padding | nothing: `Panel padding="none"`, `Select`, `Dialog` do it | settings, subtitles, sources |
| the `Lift` wrapper growing a trigger to the control bar | `placeAgainst={barRef}` on `Menu`/`Popover`/`MenuButton` | player |
| `设置名：当前值` passed as a `MenuButton` label | pass the setting's name only: the trigger now says "name：value" | settings |
| the local "打开本地视频" glyph | (unchanged; promote it when a second screen needs it) | library |

## Second review, shared fixes (2026-12-14, evening)

What the shared layer now does for every screen, and what each owner still has to do in their own folder:

| Changed | What it means for you | Screens |
| --- | --- | --- |
| `href.play(id, { from: 'start' })`, `fromStartFromQuery`; resume links carry no `t` | 继续播放 is `href.play(id, { episode, stream })` (no `startMs`); 从头播放 is `{ from: 'start', episode }`; the player reads `from=start` as "start at 0 and play" | title (`TitleScreen.tsx` 继续播放, `TitleHeader.tsx`), library (`libraryData.ts` 继续播放 and 从头播放, `Favourites.tsx`), player (`PlayerScreen.tsx`/`logic.ts`: `asksForTime` must ignore `from`, `startPosition` returns 0 for it, and it plays) |
| `EmptyState` page action is the primary | page-size empty states: `variant="primary"` on the action; two actions: the first primary, the second quiet | title (not-found), player (missing, no-streams), library, sources, subtitles: check yours |
| Dialogs focus themselves on open | no ring on 取消 next to the white button any more; nothing to do. A dialog whose first control is a text field keeps the focus there | all dialogs, sheets, drawers |
| `Popover` focuses the checked radio; `tabbablesIn` skips `tabindex="-1"`; `Segmented` has Home and End | nothing to do; remove any local focus fix-ups | player (字幕 popover) |
| `Segmented` ring sits inside the pill | remove any local `outline-offset` overrides | settings, player, phone |
| `DialogueBand` `xl` without subtitles | a quiet track with 暂无字幕 inside; drop anything you drew next to it | title |
| Scroll comes back on Back | remove any `scrollTo(0, 0)` or scroll fix-up of your own | all |
| App lock throttle (`retryAfterMs`, `throttled`) | the passcode dialog must show the wait and turn the field off (today a throttled `verifyAppLock` shows the generic failure); put a `PasscodeKeypad` under the field for a phone | settings |
| Demo dialogue | counts and lines changed; the find and player shot states still work (`find-lines`: 2 titles, 4 lines; `play-search`: one line) | find, player, subtitles |
| `#/_kit` | not in a release build | — |

## The desktop backend (M8, 2026-12-14)

The app's window now runs on the desktop backend (`HttpApi`); `pnpm dev` and `pnpm shots` still run on the mock. What changed for screens:

| Changed | What it means for you | Screens |
| --- | --- | --- |
| `Catalog.capabilities`, `useCapabilities()` | a feature whose capability is false is out of view (table under "Capabilities"); preview it with `?backend=m8` | shell (Phone), phone, subtitles, find, title, sources |
| `HomeFeed.latest` | the 来源上新 shelf after the recommendations, and the last of the lead's fallbacks; with nothing to lead with and no source on, Home is 还没有来源 / 添加来源 | home |
| `Api.addSource` removed; `PluginPreview` `update`, `rejected`, `current`, `added`, `rejection`; permission `browser`; problems `unsupported`, `unreadable`, `too-large` | `installable(found, capabilities)`; the install dialog shows an update's versions and what it adds, a rejection's reason, a browser plugin held back | sources |
| `needs-verification` from `getStreams` and `searchTitles` | 来源需要验证 with 查看来源 (page in the player, `Notice` on the title page, section in Find); preview with `?sources=verify` | player, title, find |
| no source on | 添加来源 where results or streams are empty | home, find, title |
| `getTitle` may answer another id | `useCanonicalTitle(asked, answered)` moves the profile's entries | title, player, home |
| HLS and MP4 streams | `attachStream` (`state/hlsEngine.ts`), `VideoElementClock.fail`, the automatic retry | player |
| images that fail | `Cover`, `Backdrop`, `Still` fall back by themselves: nothing to do | all |
| `?seed=empty` no longer implies `?sources=none` | add `&sources=none` for a first run | home, library |
| the mock's catalogue follows the installed sources (`?sources=none`: nothing known) | a title link with no source is not found; for a known title with nothing to play use JFX-143, or `?sources=off` / `?sources=removed` | title, player, library |
| `?backend=m8`: nothing has subtitles in the mock either | Find's examples and orders without subtitles (above) | find |
| what nothing plays leads to (`lib/sourceState.ts`) | 添加来源 or 管理来源 by `wayToPlay`; 还没有来源, 没有启用的来源 or 来源需要验证 by `sourceGap` | home, title, player |
| the install dialog chooses per plugin; http and ports refused | `chosenAtFirst`, `confirmation(…, chosen)`; `readAddress` | sources |
| ids the backend has left behind in the Library | `loadLibraryTitles` asks for each id missing from `getTitles` on its own and re-keys the profile (`moved`) | library |

Shots of the new states: `home-first-run` (now on `?backend=m8`), `home-latest`, `home-m8`, `sources-update`, `sources-rejected`, `sources-browser-unsupported`, `sources-too-large`, `sources-needs-verification`, `sources-unsupported`, `title-needs-verification`, `find-needs-verification`, `find-no-sources`, `play-needs-verification`, `phone-unavailable`, `subtitles-unavailable`, `settings-demo`; after the M8 review: `find-start`, `home-needs-verification`, `home-sources-off`, `home-resume-sources-off`, `home-resume-no-sources`, `title-sources-off`, `title-no-sources`, `title-not-found-no-sources`, `play-not-found-no-sources`, `sources-partial-m8`, `sources-insecure` (`title-no-streams` and `play-no-streams` now on JFX-143).
