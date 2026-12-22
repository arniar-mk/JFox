// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Whether there is a newer JFox than this one:
//
//   R34  GET  /api/v1/jfox/update             what is known, without asking anyone
//   R35  POST /api/v1/jfox/update/check       asks now
//   R36  POST /api/v1/jfox/update/automatic   turns the daily check on or off
//
// The releases of JFox's public repository are the only address the app itself ever asks,
// at most once a day, two minutes after start at the earliest, and never while the check is
// turned off. The request names no version, no device and no user; it goes through the
// user's proxy like every other request. Nothing is downloaded: the app says that there is
// a new version and where, and the user gets it in the browser.
//
// What the last check found is kept in jfox.sqlite (meta), so a restart does not ask again.
//
// This module does not import 'electron'.
import { fetchPinnedResource } from '@hentai-park/source-host';
import { projectAddress, RELEASES_API, RELEASES_PAGE } from '../external-links.js';
import type { Store } from './store.js';
import type { AppUpdate } from './types.js';

export interface Release {
  readonly version: string;
  /** The release's own page. */
  readonly url: string;
  readonly publishedAt: string | null;
}

export interface UpdateOptions {
  /** The version running. */
  readonly current: string;
  /** Checks by itself, as the user's setting says. Off in development builds and in tests. */
  readonly scheduled?: boolean;
  /** Asks for the newest release; `null` when there is none yet. Tests replace it. */
  readonly latest?: () => Promise<Release | null>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after the start the first check comes, and how often it is looked whether one is due. */
export const FIRST_CHECK_MS = 2 * 60 * 1000;
const LOOK_EVERY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const MAX_ANSWER = 1024 * 1024;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether version `a` is newer than `b` (x.y.z). */
export function newerVersion(a: string, b: string): boolean {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number)) as [number[], number[]];
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** GitHub's answer about a release, or `null` when it is none the app can offer. */
export function releaseOf(answer: unknown): Release | null {
  if (!isRecord(answer) || answer.draft === true || answer.prerelease === true || typeof answer.tag_name !== 'string') return null;
  const version = answer.tag_name.replace(/^v/, '');
  if (!VERSION.test(version)) return null;
  const published = typeof answer.published_at === 'string' ? Date.parse(answer.published_at) : NaN;
  // The page the app opens is always one of the project's own, whatever the answer says.
  const url = typeof answer.html_url === 'string' ? projectAddress(answer.html_url) : null;
  return { version, url: url ?? RELEASES_PAGE, publishedAt: Number.isNaN(published) ? null : new Date(published).toISOString() };
}

async function readText(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    length += chunk.length;
    if (length > MAX_ANSWER) throw new Error('the answer is too long');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Asks GitHub for the newest release of JFox. */
export async function latestRelease(): Promise<Release | null> {
  const response = await fetchPinnedResource(RELEASES_API, [new URL(RELEASES_API).hostname], {
    headers: { accept: 'application/vnd.github+json', 'accept-encoding': 'identity', 'user-agent': 'JFox' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    timeoutMs: TIMEOUT_MS,
  });
  if (response.status === 404) {
    // The repository has no release yet.
    await response.body?.cancel();
    return null;
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error('the releases answered ' + response.status);
  }
  return releaseOf(JSON.parse(await readText(response)));
}

export class UpdateChecker {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<AppUpdate> | undefined;

  constructor(
    private readonly store: Store,
    private readonly options: UpdateOptions,
    private readonly now: () => number,
    private readonly changed: () => void,
  ) {
    if (options.scheduled) this.schedule(FIRST_CHECK_MS);
  }

  private get automatic(): boolean {
    return this.store.meta('update.automatic') !== 'off';
  }

  private get checkedAt(): number | null {
    const at = Number(this.store.meta('update.checked') ?? NaN);
    return Number.isFinite(at) ? at : null;
  }

  status(): AppUpdate {
    const checked = this.checkedAt;
    let latest: Release | null = null;
    try {
      const saved: unknown = JSON.parse(this.store.meta('update.latest') ?? 'null');
      if (isRecord(saved) && typeof saved.version === 'string' && VERSION.test(saved.version) && typeof saved.url === 'string' && projectAddress(saved.url)) {
        latest = { version: saved.version, url: saved.url, publishedAt: typeof saved.publishedAt === 'string' ? saved.publishedAt : null };
      }
    } catch {
      // Unreadable: as if nobody had asked yet.
    }
    return {
      current: this.options.current,
      // After an update what the last check found is the version running, or an older one.
      latest: latest && newerVersion(latest.version, this.options.current) ? latest : null,
      checkedAt: checked === null ? null : new Date(checked).toISOString(),
      automatic: this.automatic,
    };
  }

  setAutomatic(automatic: boolean): AppUpdate {
    this.store.setMeta('update.automatic', automatic ? 'on' : 'off');
    return this.status();
  }

  /** Asks now. Rejects when the releases could not be read; what was known stays. */
  check(): Promise<AppUpdate> {
    this.running ??= (async () => {
      try {
        const before = JSON.stringify(this.status().latest);
        const latest = await (this.options.latest ?? latestRelease)();
        this.store.transaction(() => {
          this.store.setMeta('update.latest', JSON.stringify(latest));
          this.store.setMeta('update.checked', String(this.now()));
        });
        const status = this.status();
        if (JSON.stringify(status.latest) !== before) this.changed();
        return status;
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  /** The daily check: only when it is on and the last one is a day old. */
  async checkIfDue(): Promise<void> {
    const checked = this.checkedAt;
    if (!this.automatic || (checked !== null && this.now() - checked < DAY_MS && this.now() >= checked)) return;
    // No answer (offline, a proxy that is down): the next look tries again.
    await this.check().catch(() => undefined);
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => {
      void this.checkIfDue().finally(() => {
        if (this.timer) this.schedule(LOOK_EVERY_MS);
      });
    }, delay);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
