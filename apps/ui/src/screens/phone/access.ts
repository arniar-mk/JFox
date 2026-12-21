import type { PairedDevice } from '../../data/types';

/*
 * The logic of the phone access screen that needs no DOM: how devices are
 * ordered, what a newly allowed one says, where the focus goes when a row
 * leaves, and how large the code is drawn.
 */

export interface DeviceGroups {
  /** Scanned the code and wait to be allowed: whoever has waited longest first. */
  readonly pending: readonly PairedDevice[];
  /** Allowed: the device this page is open on first, then the most recently used, never used last. */
  readonly paired: readonly PairedDevice[];
}

/**
 * Whether a device is the one this page is open on (a paired phone looking
 * at its own list). The contract does not say yet: this reads the flag the
 * backend is to add (`PairedDevice.current`), and marks no device until it
 * does.
 */
export function isThisDevice(device: PairedDevice): boolean {
  return 'current' in device && (device as { readonly current?: unknown }).current === true;
}

const parse = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
};

/** When a waiting device scanned the code; a backend that does not say has its last sighting stand in. */
const requested = (device: PairedDevice) => parse(device.requestedAt) ?? parse(device.lastSeenAt);
const lastSeen = (device: PairedDevice) => parse(device.lastSeenAt);

/** Orders by a time; a device without one comes last either way. */
const byTime =
  (time: (device: PairedDevice) => number | null, direction: 1 | -1) => (a: PairedDevice, b: PairedDevice) => {
    const [ta, tb] = [time(a), time(b)];
    if (ta === null || tb === null) return ta === tb ? 0 : ta === null ? 1 : -1;
    return direction * (ta - tb);
  };

export function groupDevices(devices: readonly PairedDevice[]): DeviceGroups {
  return {
    pending: devices.filter((device) => device.state === 'pending').sort(byTime(requested, 1)),
    paired: devices
      .filter((device) => device.state === 'paired')
      .sort((a, b) => Number(isThisDevice(b)) - Number(isThisDevice(a)) || byTime(lastSeen, -1)(a, b)),
  };
}

/**
 * When a device was allowed from this window, for as long as it has not
 * been used since: its row says 刚刚允许 rather than when it was last seen,
 * which the backend sets to the moment it was allowed. `null` once it has
 * been used, or when it was not allowed here.
 */
export function allowedSince(device: PairedDevice, approvedAt: string | undefined): string | null {
  if (!approvedAt) return null;
  const approved = parse(approvedAt);
  const seen = lastSeen(device);
  return approved === null || (seen !== null && seen > approved) ? null : approvedAt;
}

/**
 * The moment to remember for a device just allowed: now, or the backend's
 * own stamp on it when that is later (its clock may run ahead of this one),
 * so that only a later sighting counts as use.
 */
export function approvalTime(device: PairedDevice | undefined, now: number): string {
  return new Date(Math.max(now, (device && lastSeen(device)) ?? now)).toISOString();
}

/** A device row's button that was pressed and whose row has gone: allowed, turned away, or removed. */
export interface Settled {
  readonly done: 'allowed' | 'declined' | 'removed';
  readonly id: string;
  /** Where the row stood in its list when its button was pressed. */
  readonly index: number;
}

export type FocusTarget =
  { readonly action: 'allow' | 'decline' | 'remove'; readonly id: string } | { readonly action: 'switch' };

/**
 * Where the focus goes once a row has left its list, so that it is not lost
 * to the page: the same button of the device that now stands in its place
 * (the next one waiting, or the next one paired). When nobody else waits, a
 * device just allowed keeps it on its new row's 移除, and after a decline it
 * goes on to the first paired row; the switch when no row is left.
 */
export function focusAfter(settled: Settled, { pending, paired }: DeviceGroups): FocusTarget {
  // The row now at its place, or the last one when it was the last; never the device itself.
  const nearest = (list: readonly PairedDevice[]) => {
    const rest = list.filter((device) => device.id !== settled.id);
    return rest[Math.min(settled.index, rest.length - 1)] ?? null;
  };
  if (settled.done !== 'removed') {
    const next = nearest(pending);
    if (next) return { action: settled.done === 'allowed' ? 'allow' : 'decline', id: next.id };
    if (settled.done === 'allowed' && paired.some((device) => device.id === settled.id)) {
      return { action: 'remove', id: settled.id };
    }
    const first = paired[0];
    return first ? { action: 'remove', id: first.id } : { action: 'switch' };
  }
  const next = nearest(paired);
  return next ? { action: 'remove', id: next.id } : { action: 'switch' };
}

/** The moment a waiting device asked, as an ISO timestamp, or `null` when nobody knows. */
export function requestedAt(device: PairedDevice): string | null {
  return device.requestedAt ?? device.lastSeenAt ?? null;
}

/** Light modules the standard asks for around a code, on each side. `QrCode` draws the same. */
const QUIET_ZONE = 4;

/**
 * Size of the code's plate, px: the size nearest to `target` at which every
 * module is a whole number of pixels, so the code stays crisp on a 1x
 * display. `modules` is the code's side (`encodeQr(value).size`); a longer
 * pairing address gives a denser code and a slightly different plate.
 */
export function plateSize(modules: number | null, target: number): number {
  if (modules === null || modules <= 0) return target;
  const side = modules + QUIET_ZONE * 2;
  return Math.max(2, Math.round(target / side)) * side;
}
