// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The devices that may use JFox over the home network, and those that ask to.
//
//   asking   scanned the code on the computer's screen and waits to be allowed. In memory
//            only: a request does not outlive ten minutes, the access it was made to, or
//            this run of the app.
//   paired   allowed on the computer (table devices).
//
// A device holds a random token in a cookie; only the token's SHA-256 is kept here.
//
// This module does not import 'electron'.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Store } from '../jfox/store.js';
import type { DeviceKind, PairedDevice } from '../jfox/types.js';

/** How long a request to pair waits for an answer. */
export const REQUEST_MS = 10 * 60_000;
/** More devices than this do not wait at once: whoever asks next is told to try later. */
export const MAX_ASKING = 5;
/** A device in use is written down as seen at most this often. */
const SEEN_EVERY_MS = 60_000;
/** Seen again after this long: the computer's list says so by itself. */
const SEEN_NEWS_MS = 10 * 60_000;

export interface DeviceLook {
  readonly name: string;
  readonly kind: DeviceKind;
}

interface Asking extends DeviceLook {
  readonly id: string;
  readonly hash: string;
  readonly at: number;
}

export type DeviceState = { readonly state: 'paired' | 'pending'; readonly id: string; readonly name: string };

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const iso = (at: number) => new Date(at).toISOString();

/**
 * What a device calls itself, from its User-Agent: a fixed name for each sort, never the
 * header's own text. Safari on an iPad says it is a Mac; `touch` (the pairing page's word)
 * tells them apart.
 */
export function lookOf(userAgent: string | undefined, touch = false): DeviceLook {
  const agent = userAgent ?? '';
  if (/iPhone|iPod/.test(agent)) return { name: 'iPhone', kind: 'phone' };
  if (/iPad/.test(agent) || (/Macintosh/.test(agent) && touch)) return { name: 'iPad', kind: 'tablet' };
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? { name: 'Android', kind: 'phone' } : { name: 'Android', kind: 'tablet' };
  if (/Macintosh/.test(agent)) return { name: 'Mac', kind: 'computer' };
  if (/Windows/.test(agent)) return { name: 'Windows', kind: 'computer' };
  if (/Linux|X11|CrOS/.test(agent)) return { name: 'Linux', kind: 'computer' };
  return { name: 'Phone', kind: 'phone' };
}

export class Devices {
  private asking: Asking[] = [];

  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly changed: () => void,
  ) {}

  private rows(): Array<{ id: string; hash: string; name: string; kind: DeviceKind; pairedAt: number; seenAt: number | null }> {
    return this.store.all('SELECT id, token_hash, name, kind, paired_at, seen_at FROM devices ORDER BY paired_at').map((row) => ({
      id: String(row.id),
      hash: String(row.token_hash),
      name: String(row.name),
      kind: row.kind as DeviceKind,
      pairedAt: Number(row.paired_at),
      seenAt: row.seen_at === null ? null : Number(row.seen_at),
    }));
  }

  private waiting(): Asking[] {
    const oldest = this.now() - REQUEST_MS;
    if (this.asking.some((device) => device.at < oldest)) this.asking = this.asking.filter((device) => device.at >= oldest);
    return this.asking;
  }

  /** `iPhone`, or `iPhone (2)` when there is one already. */
  private nameFor(look: DeviceLook): string {
    const taken = new Set([...this.rows(), ...this.waiting()].map((device) => device.name));
    if (!taken.has(look.name)) return look.name;
    for (let n = 2; ; n++) if (!taken.has(look.name + ' (' + n + ')')) return look.name + ' (' + n + ')';
  }

  /** A device that scanned the code asks to be allowed: the token it is to keep, or null when too many ask already. */
  ask(look: DeviceLook): { token: string; name: string } | null {
    if (this.waiting().length >= MAX_ASKING) return null;
    const token = randomBytes(32).toString('base64url');
    const device: Asking = { id: randomUUID(), hash: hashOf(token), name: this.nameFor(look), kind: look.kind, at: this.now() };
    this.asking.push(device);
    this.changed();
    return { token, name: device.name };
  }

  /** The device that holds `token`, or null when nobody does (any more). */
  find(token: string | undefined): DeviceState | null {
    if (!token) return null;
    const hash = hashOf(token);
    const row = this.store.get('SELECT id, name FROM devices WHERE token_hash = ?', hash);
    if (row) return { state: 'paired', id: String(row.id), name: String(row.name) };
    const asking = this.waiting().find((device) => device.hash === hash);
    return asking ? { state: 'pending', id: asking.id, name: asking.name } : null;
  }

  /** A paired device made a request. */
  seen(id: string): void {
    const row = this.store.get('SELECT seen_at FROM devices WHERE id = ?', id);
    if (!row) return;
    const before = Number(row.seen_at ?? 0);
    if (this.now() - before < SEEN_EVERY_MS) return;
    this.store.run('UPDATE devices SET seen_at = ? WHERE id = ?', this.now(), id);
    if (this.now() - before >= SEEN_NEWS_MS) this.changed();
  }

  /** False when nobody by that id asks. Allowing a device that is paired already changes nothing. */
  approve(id: string): boolean {
    const device = this.waiting().find((one) => one.id === id);
    if (!device) return this.isPaired(id);
    const now = this.now();
    this.store.run('INSERT INTO devices (id, token_hash, name, kind, paired_at, seen_at) VALUES (?, ?, ?, ?, ?, ?)', device.id, device.hash, device.name, device.kind, now, now);
    this.asking = this.asking.filter((one) => one !== device);
    this.changed();
    return true;
  }

  decline(id: string): boolean {
    const before = this.waiting().length;
    this.asking = this.asking.filter((device) => device.id !== id);
    if (this.asking.length === before) return false;
    this.changed();
    return true;
  }

  isPaired(id: string): boolean {
    return this.store.get('SELECT 1 AS one FROM devices WHERE id = ?', id) !== undefined;
  }

  /** Forgets a device, paired or asking: its token opens nothing from now on. */
  remove(id: string): boolean {
    if (this.decline(id)) return true;
    if (!this.isPaired(id)) return false;
    this.store.run('DELETE FROM devices WHERE id = ?', id);
    this.changed();
    return true;
  }

  /** Nobody waits any more (access was switched off). */
  forgetAsking(): void {
    this.asking = [];
  }

  /** The list as the UI shows it. For a device (`current` is its id): the paired ones, itself marked. */
  list(current: string | null): PairedDevice[] {
    const paired = this.rows().map(
      (device): PairedDevice => ({
        id: device.id,
        name: device.name,
        kind: device.kind,
        state: 'paired',
        lastSeenAt: device.seenAt === null ? null : iso(device.seenAt),
        ...(device.id === current ? { current: true } : {}),
      }),
    );
    if (current !== null) return paired;
    return [
      ...this.waiting().map((device): PairedDevice => ({ id: device.id, name: device.name, kind: device.kind, state: 'pending', lastSeenAt: null, requestedAt: iso(device.at) })),
      ...paired,
    ];
  }
}
