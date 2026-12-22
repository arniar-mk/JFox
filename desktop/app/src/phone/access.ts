// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Phone access as a whole: whether it is on (off until the user turns it on, kept in
// jfox.sqlite), the listener on the home network while it is, the code on the computer's
// screen, and the devices.
//
// The code. Six characters from a set without look-alikes, part of the address the phone
// opens (and of the QR code). It proves that whoever asks has seen the computer's screen;
// the user's 允许 there is what lets the device in. A code is good for one device and for
// ten minutes; a new one then takes its place, and the one before stays good for ten more,
// so that one being typed does not run out under the user's hands.
//
// The computer's address may change (another Wi-Fi, a new lease): it is looked at every few
// seconds while access is on, and the listener moves along. A phone then has to scan again:
// its cookie belongs to the old address.
//
// This module does not import 'electron'.
import { randomInt } from 'node:crypto';
import type { Store } from '../jfox/store.js';
import type { PhoneAccess as PhoneAccessState } from '../jfox/types.js';
import { Devices, type DeviceLook } from './devices.js';
import { PhoneListener, type ListenerTarget } from './listener.js';
import { homeAddresses } from './network.js';

export const CODE_MS = 10 * 60_000;
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LOOK_EVERY_MS = 5_000;
/** Short to type. The one that was free the first time is kept: a phone's cookie and bookmark name it. */
const PORTS = Array.from({ length: 20 }, (_, n) => 8321 + n);
const ENABLED = 'phone.enabled';
const PORT = 'phone.port';

export interface PhoneOptions {
  /** The addresses to choose from, the best first. Tests give a loopback one. */
  readonly addresses?: () => readonly string[];
  readonly ports?: readonly number[];
  readonly lookEveryMs?: number;
}

export class PhoneAccessError extends Error {
  constructor(readonly code: 'not-found' | 'unavailable') {
    super(code);
    this.name = 'PhoneAccessError';
  }
}

interface Code {
  readonly value: string;
  readonly at: number;
}

export class PhoneAccess {
  readonly devices: Devices;
  private target: ListenerTarget | undefined;
  private listener: PhoneListener | undefined;
  private address: string | null = null;
  private codes: Code[] = [];
  private timer: NodeJS.Timeout | undefined;
  /** Turning on, turning off and moving to another address, one at a time. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly changed: () => void,
    private readonly options: PhoneOptions = {},
  ) {
    this.devices = new Devices(store, now, changed);
  }

  get enabled(): boolean {
    return this.store.meta(ENABLED) === '1';
  }

  /** http://<address>:<port> while a phone can reach it. */
  get origin(): string | null {
    return this.listener ? this.listener.origin : null;
  }

  /** The loopback application is up: from now on phones can be let in, if access is on. */
  attach(target: ListenerTarget): Promise<void> {
    this.target = target;
    if (!this.enabled) return Promise.resolve();
    // An app that starts must not fail because the network does.
    return this.serial(() => this.settle()).catch(() => undefined);
  }

  status(device: string | null): PhoneAccessState {
    const manages = device === null;
    const origin = manages ? this.origin : null;
    const pairing = origin === null ? null : origin + '/' + this.code().value;
    return { canManage: manages, enabled: this.enabled, address: pairing, pairingUrl: pairing, devices: this.devices.list(device) };
  }

  setEnabled(enabled: boolean): Promise<void> {
    return this.serial(async () => {
      if (enabled === this.enabled) return;
      this.store.setMeta(ENABLED, enabled ? '1' : '0');
      this.codes = [];
      this.devices.forgetAsking();
      try {
        await this.settle();
      } catch {
        this.store.setMeta(ENABLED, '0');
        await this.settle().catch(() => undefined);
        throw new PhoneAccessError('unavailable');
      } finally {
        this.changed();
      }
    });
  }

  approve(id: string): void {
    if (!this.devices.approve(id)) throw new PhoneAccessError('not-found');
  }

  decline(id: string): void {
    if (!this.devices.decline(id)) throw new PhoneAccessError('not-found');
  }

  /** Forgets a device and ends what it has open, its media addresses included. */
  async remove(id: string): Promise<void> {
    if (!this.devices.remove(id)) throw new PhoneAccessError('not-found');
    await this.listener?.drop(id);
  }

  /** The app stops. Access stays on for the next start. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    this.target = undefined;
    await this.serial(() => this.settle()).catch(() => undefined);
  }

  /** Looks at the computer's address again (the timer does, and tests). */
  look(): Promise<void> {
    return this.serial(async () => {
      const before = this.address;
      await this.settle();
      if (this.address !== before) this.changed();
      else if (this.listener && this.codes[0] && this.now() - this.codes[0].at >= CODE_MS) {
        // The code on the screen ran out: whoever looks at it reads the new one.
        this.code();
        this.changed();
      }
    });
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Brings the listener to what it should be: none while off, else on the address the computer has now. */
  private async settle(): Promise<void> {
    const wanted = this.enabled && this.target !== undefined;
    const addresses = wanted ? (this.options.addresses ?? homeAddresses)() : [];
    // The address in use stays for as long as the computer has it.
    const address = this.address !== null && addresses.includes(this.address) ? this.address : (addresses[0] ?? null);
    if (!wanted) {
      clearInterval(this.timer);
      this.timer = undefined;
    } else if (!this.timer) {
      this.timer = setInterval(() => void this.look().catch(() => undefined), this.options.lookEveryMs ?? LOOK_EVERY_MS);
      this.timer.unref();
    }
    if (address === this.address && (address === null || this.listener)) return;

    const old = this.listener;
    this.listener = undefined;
    this.address = null;
    if (old) await old.close();
    if (address === null || !this.target) return;
    const listener = new PhoneListener(this.target, {
      find: (token) => this.devices.find(token),
      seen: (id) => this.devices.seen(id),
      ask: (code, look) => this.ask(code, look),
      now: this.now,
    });
    const kept = Number(this.store.meta(PORT) ?? 0);
    const ports = this.options.ports ?? PORTS;
    const port = await listener.listen(address, kept > 0 ? [kept, ...ports.filter((one) => one !== kept)] : ports);
    if (port !== kept) this.store.setMeta(PORT, String(port));
    this.listener = listener;
    this.address = address;
  }

  private valid(): Code[] {
    return this.codes.filter((code) => this.now() - code.at < 2 * CODE_MS);
  }

  /** The code on the screen: a new one when the last ran out or was used. */
  private code(): Code {
    const [current] = this.codes;
    if (current && this.now() - current.at < CODE_MS) return current;
    const value = Array.from({ length: 6 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    const next = { value, at: this.now() };
    this.codes = [next, ...this.valid()].slice(0, 2);
    return next;
  }

  private ask(value: string, look: DeviceLook): { token: string; name: string } | 'wrong' | 'full' {
    const code = this.valid().find((one) => one.value === value);
    if (!code) return 'wrong';
    const asked = this.devices.ask(look);
    if (!asked) return 'full';
    this.codes = this.codes.filter((one) => one !== code);
    return asked;
  }
}
