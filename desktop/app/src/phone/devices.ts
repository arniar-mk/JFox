// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The devices that may use JFox over the home network, and those that ask to.
//
//   asking   scanned the code on the computer's screen and waits to be allowed. In memory
//            only: a request does not outlive ten minutes, the access it was made to, or
//            this run of the app.
//   paired   allowed on the computer (table devices).
//
// A device holds a random token in a cookie; only the token's SHA-256 is kept here. One phone
// may hold several: a scanner opens the page in a view of its own, whose cookies are gone
// when it closes, and a Home Screen icon keeps its cookies apart from the browser's. So a
// phone that comes without a token is still the same one when it is the same sort of device
// on the same address of the home network (`knownAt`); phone/access.ts says when that counts.
//
// This module does not import 'electron'.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Store } from '../jfox/store.js';
import type { DeviceKind, PairedDevice } from '../jfox/types.js';

/** How long a request to pair waits for an answer. */
export const REQUEST_MS = 10 * 60_000;
/** More devices than this do not wait at once: whoever asks next is told to try later. */
export const MAX_ASKING = 5;
/** A device not used for this long is not known by its address any more: another may have it now. */
export const KNOWN_MS = 30 * 24 * 60 * 60_000;
/** Tokens one device holds; the one not used for longest goes first. */
const MAX_KEYS = 20;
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
  readonly hashes: string[];
  readonly at: number;
  readonly address: string;
}

export type DeviceState = { readonly state: 'paired' | 'pending'; readonly id: string; readonly name: string };

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const iso = (at: number) => new Date(at).toISOString();
/** What a device was called before it was told apart from another one: `iPhone (2)` is an iPhone. */
const sortOf = (name: string) => name.replace(/ \(\d+\)$/, '');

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

  private rows(): Array<{ id: string; name: string; kind: DeviceKind; seenAt: number | null }> {
    return this.store.all('SELECT id, name, kind, seen_at FROM devices ORDER BY paired_at').map((row) => ({
      id: String(row.id),
      name: String(row.name),
      kind: row.kind as DeviceKind,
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
  ask(look: DeviceLook, address: string): { token: string; name: string } | null {
    if (this.waiting().length >= MAX_ASKING) return null;
    const token = newToken();
    const device: Asking = { id: randomUUID(), hashes: [hashOf(token)], name: this.nameFor(look), kind: look.kind, at: this.now(), address };
    this.asking.push(device);
    this.changed();
    return { token, name: device.name };
  }

  /** The device of this sort last used from `address`, paired or waiting to be. */
  knownAt(look: DeviceLook, address: string): DeviceState | null {
    const row = this.store.get('SELECT id, name, kind FROM devices WHERE address = ? AND seen_at >= ?', address, this.now() - KNOWN_MS);
    if (row && row.kind === look.kind && sortOf(String(row.name)) === look.name) return { state: 'paired', id: String(row.id), name: String(row.name) };
    const asking = this.waiting().find((device) => device.address === address && device.kind === look.kind && sortOf(device.name) === look.name);
    return asking ? { state: 'pending', id: asking.id, name: asking.name } : null;
  }

  /** One more token for a device that is paired or waits: it has come back without the one it was given. */
  join(id: string): string | null {
    const token = newToken();
    const asking = this.waiting().find((device) => device.id === id);
    if (asking) {
      asking.hashes.push(hashOf(token));
      return token;
    }
    if (!this.isPaired(id)) return null;
    this.store.transaction(() => {
      this.addKey(id, hashOf(token));
      this.store.run('UPDATE devices SET seen_at = ? WHERE id = ?', this.now(), id);
    });
    this.changed();
    return token;
  }

  private addKey(id: string, hash: string): void {
    this.store.run('INSERT INTO device_keys (token_hash, device_id, used_at) VALUES (?, ?, ?)', hash, id, this.now());
    this.store.run('DELETE FROM device_keys WHERE device_id = ? AND token_hash NOT IN (SELECT token_hash FROM device_keys WHERE device_id = ? ORDER BY used_at DESC, rowid DESC LIMIT ?)', id, id, MAX_KEYS);
  }

  /** The device that holds `token`, or null when nobody does (any more). */
  find(token: string | undefined): DeviceState | null {
    if (!token) return null;
    const hash = hashOf(token);
    const row = this.store.get('SELECT id, name FROM devices JOIN device_keys ON device_id = id WHERE token_hash = ?', hash);
    if (row) return { state: 'paired', id: String(row.id), name: String(row.name) };
    const asking = this.waiting().find((device) => device.hashes.includes(hash));
    return asking ? { state: 'pending', id: asking.id, name: asking.name } : null;
  }

  /** A paired device made a request, with `token`, from `address`. */
  seen(id: string, token: string, address: string): void {
    const row = this.store.get('SELECT seen_at, address FROM devices WHERE id = ?', id);
    if (!row) return;
    const before = Number(row.seen_at ?? 0);
    if (this.now() - before < SEEN_EVERY_MS && row.address === address) return;
    this.store.transaction(() => {
      this.livesAt(id, address);
      this.store.run('UPDATE devices SET seen_at = ? WHERE id = ?', this.now(), id);
      this.store.run('UPDATE device_keys SET used_at = ? WHERE token_hash = ?', this.now(), hashOf(token));
    });
    if (this.now() - before >= SEEN_NEWS_MS) this.changed();
  }

  /** An address belongs to one device at a time. */
  private livesAt(id: string, address: string): void {
    this.store.run('UPDATE devices SET address = NULL WHERE address = ? AND id <> ?', address, id);
    this.store.run('UPDATE devices SET address = ? WHERE id = ?', address, id);
  }

  /** False when nobody by that id asks. Allowing a device that is paired already changes nothing. */
  approve(id: string): boolean {
    const device = this.waiting().find((one) => one.id === id);
    if (!device) return this.isPaired(id);
    const now = this.now();
    this.store.transaction(() => {
      this.store.run('INSERT INTO devices (id, name, kind, paired_at, seen_at) VALUES (?, ?, ?, ?, ?)', device.id, device.name, device.kind, now, now);
      for (const hash of device.hashes) this.addKey(device.id, hash);
      this.livesAt(device.id, device.address);
    });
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

  /** Forgets a device, paired or asking: its tokens open nothing from now on. */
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
