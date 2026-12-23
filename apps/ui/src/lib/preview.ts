/*
 * Preview switches: a query string before the hash (`?sources=demo#/sources`),
 * read once when the app starts, by main.tsx only. They put the mock and the
 * user store into a state worth looking at or photographing. For development
 * and `pnpm shots`; a release build (`pnpm build --release`) compiles them
 * out, and then none of them is read.
 *
 * A screen does not read the URL for previews of its own. When it needs a
 * state the mock cannot be put into, the switch is added here and to the
 * mock (ask the lead).
 */

declare const __JFOX_PREVIEWS__: boolean | undefined;

/** False in a release build. Vite replaces the name; under vitest it is not defined, and previews count as on. */
export const PREVIEWS_ENABLED: boolean = typeof __JFOX_PREVIEWS__ === 'boolean' ? __JFOX_PREVIEWS__ : true;

/** Every switch, with the values it takes. Anything else is ignored. */
export const PREVIEW_SWITCHES = {
  /** Phase 2: a second content kind (animation), and with it the kind switch. */
  kinds: ['all'],
  /** With `kinds=all`: start on that kind. */
  kind: ['animation', 'live-action'],
  /** `1`: a passcode is set and the app starts locked. `open`: a passcode is set, unlocked. */
  lock: ['1', 'open'],
  /** The interface language. A new user starts in English. */
  lang: ['en', 'zh-CN', 'es'],
  /** Laid out as inside the desktop shell on that platform. */
  shell: ['darwin', 'win32', 'linux'],
  /** Every content call takes this long (ms), or never answers (`hold`): loading states. */
  latency: ['hold', /^\d{1,6}$/],
  /**
   * Sources at the start. Default: the demo's five, because the demo viewer
   * plays titles and streams come from sources. `none` (or `fresh`): a new
   * installation, as the app ships (with `?seed=empty`: a first run). `error`: one of
   * the five fails its check. `down`: none that is on can be reached.
   * `verify`: the sites ask for their human check (playing and searching
   * find `needs-verification`, a check finds it).
   * `unsupported`: one of them needs a way of loading its site this build
   * does not have. `off`: the five, every one switched off. `removed`: no
   * source left, after sources had described the catalogue (the titles the
   * viewer keeps are still known; nothing plays).
   */
  sources: ['demo', 'error', 'down', 'none', 'fresh', 'verify', 'unsupported', 'off', 'removed'],
  /**
   * How much the sources hold. `large`: a hundred titles more, so that lists
   * have further pages. `broken`: as `large`, and the first request for each
   * further page fails. `long`: the titles under names as long as sources
   * give them, some with nothing else known.
   */
  catalogue: ['large', 'broken', 'long'],
  /**
   * `several`: the sources have more than one name for some people and
   * things (演员甲 is Hanako Yamada too), and JFX-209 comes under the others.
   */
  names: ['several'],
  /**
   * What the backend of a milestone can do. `m8`: every capability off
   * (no browser-mode sources, verification window, subtitle library or
   * phone access) and no weekly chart, as the desktop backend answers today.
   */
  backend: ['m8'],
  /**
   * The subtitle library: `none`, no central one, only what is imported (as
   * the app is today); never synced, a sync under way (stuck at 42%),
   * every sync failing (the host does not answer), or every sync refused
   * (the host serves an index changed after it was signed).
   */
  sync: ['none', 'never', 'syncing', 'failed', 'tampered'],
  /** Phone access at the start. */
  phone: ['off', 'empty', 'pending', 'several', 'offline'],
  /** `available`: a newer version of the app is out. */
  update: ['available'],
  /** Who this client is: the computer (may manage phone access) or a paired phone. */
  client: ['computer', 'phone'],
  /**
   * The user store's starting state: nobody (`empty`), the demo viewer (the
   * default), or that viewer with more films left part-way and a few searches
   * behind them (`several`: two more; `many`: five, a full shelf).
   */
  seed: ['empty', 'demo', 'several', 'many'],
} as const satisfies Readonly<Record<string, ReadonlyArray<string | RegExp>>>;

export type PreviewSwitch = keyof typeof PREVIEW_SWITCHES;

/** The switches in a query string, valid values only. Empty when previews are compiled out. */
export function readPreviews(search: string): Partial<Record<PreviewSwitch, string>> {
  if (!PREVIEWS_ENABLED) return {};
  const params = new URLSearchParams(search);
  const out: Partial<Record<PreviewSwitch, string>> = {};
  for (const [name, allowed] of Object.entries(PREVIEW_SWITCHES) as [PreviewSwitch, ReadonlyArray<string | RegExp>][]) {
    const value = params.get(name);
    if (value === null) continue;
    if (allowed.some((rule) => (typeof rule === 'string' ? rule === value : rule.test(value)))) out[name] = value;
  }
  return out;
}

/**
 * Whether this client is the computer the backend runs on, as the mock
 * decides it in place of the backend: the desktop shell, a page opened from
 * a file, or one served from this machine's loopback address. Anything else
 * (a phone opening the address on the home network) is a paired device.
 * Screen size has nothing to do with it.
 */
export function isLocalClient(
  location: { readonly protocol: string; readonly hostname: string },
  shell: boolean,
): boolean {
  if (shell || location.protocol === 'file:') return true;
  const host = location.hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || host.endsWith('.localhost') || /^127\./.test(host);
}
