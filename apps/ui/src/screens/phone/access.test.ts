import { describe, expect, it, vi } from 'vitest';
import { MockApi } from '../../data/mockApi';
import type { PairedDevice } from '../../data/types';
import { encodeQr } from '../../lib/qr';
import { allowedSince, approvalTime, focusAfter, groupDevices, isThisDevice, plateSize, requestedAt } from './access';

const NOW = Date.parse('2026-12-14T21:40:00+08:00');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const device = (
  id: string,
  state: PairedDevice['state'],
  lastSeenAt: string | null,
  extra: Partial<PairedDevice> = {},
): PairedDevice => ({ id, name: id, state, lastSeenAt, ...extra });

describe('groupDevices', () => {
  it('separates the devices that wait from the ones that were allowed', () => {
    const groups = groupDevices([device('a', 'paired', at(5)), device('b', 'pending', at(1))]);
    expect(groups.pending.map((d) => d.id)).toEqual(['b']);
    expect(groups.paired.map((d) => d.id)).toEqual(['a']);
  });

  it('puts whoever has waited longest first, by the time they scanned', () => {
    const groups = groupDevices([
      device('late', 'pending', at(0), { requestedAt: at(1) }),
      device('unknown', 'pending', null),
      // Seen just now, but it scanned first: the scan decides.
      device('early', 'pending', at(0), { requestedAt: at(4) }),
    ]);
    expect(groups.pending.map((d) => d.id)).toEqual(['early', 'late', 'unknown']);
  });

  it('falls back on the last sighting when a backend does not say when a device scanned', () => {
    const groups = groupDevices([device('late', 'pending', at(1)), device('early', 'pending', at(4))]);
    expect(groups.pending.map((d) => d.id)).toEqual(['early', 'late']);
  });

  it('puts the device used last first and the ones never used at the end', () => {
    const groups = groupDevices([
      device('never', 'paired', null),
      device('old', 'paired', at(60 * 24 * 3)),
      device('recent', 'paired', at(10)),
      device('broken', 'paired', 'not a date'),
    ]);
    expect(groups.paired.map((d) => d.id)).toEqual(['recent', 'old', 'never', 'broken']);
  });

  it('puts the device the page is open on first, once the backend says which one it is', () => {
    const self = { ...device('mine', 'paired', at(95)), current: true } as PairedDevice;
    const groups = groupDevices([device('recent', 'paired', at(1)), self, device('never', 'paired', null)]);
    expect(groups.paired.map((d) => d.id)).toEqual(['mine', 'recent', 'never']);
    expect(isThisDevice(self)).toBe(true);
    expect(isThisDevice(device('recent', 'paired', at(1)))).toBe(false);
  });

  it('leaves the list it was given as it is', () => {
    const devices = [device('b', 'paired', at(9)), device('a', 'paired', at(1))];
    groupDevices(devices);
    expect(devices.map((d) => d.id)).toEqual(['b', 'a']);
  });
});

describe('requestedAt', () => {
  it('is when the device scanned, else when it was last seen, else unknown', () => {
    expect(requestedAt(device('a', 'pending', at(0), { requestedAt: at(3) }))).toBe(at(3));
    expect(requestedAt(device('b', 'pending', at(2), { requestedAt: null }))).toBe(at(2));
    expect(requestedAt(device('c', 'pending', null))).toBeNull();
  });
});

describe('allowedSince', () => {
  it('says when a device was allowed here until it is seen again', () => {
    const allowed = at(1);
    // The backend stamps the moment of approval as its last sighting.
    expect(allowedSince(device('a', 'paired', allowed), allowed)).toBe(allowed);
    expect(allowedSince(device('a', 'paired', at(3)), allowed)).toBe(allowed);
    expect(allowedSince(device('a', 'paired', null), allowed)).toBe(allowed);
    expect(allowedSince(device('a', 'paired', at(0)), allowed)).toBeNull();
  });

  it('says nothing about a device not allowed from here', () => {
    expect(allowedSince(device('a', 'paired', at(3)), undefined)).toBeNull();
    expect(allowedSince(device('a', 'paired', at(3)), 'not a date')).toBeNull();
  });
});

describe('approvalTime', () => {
  it("is now, or the backend's own stamp when its clock runs ahead", () => {
    expect(approvalTime(device('a', 'paired', at(1)), NOW)).toBe(new Date(NOW).toISOString());
    expect(approvalTime(device('a', 'paired', at(-1)), NOW)).toBe(at(-1));
    expect(approvalTime(undefined, NOW)).toBe(new Date(NOW).toISOString());
    // The stamp it was given then counts as no use since.
    const stamped = device('a', 'paired', at(-1));
    expect(allowedSince(stamped, approvalTime(stamped, NOW))).toBe(at(-1));
  });
});

describe('focusAfter', () => {
  const waiting = (...ids: string[]) => ids.map((id) => device(id, 'pending', at(1)));
  const paired = (...ids: string[]) => ids.map((id) => device(id, 'paired', at(1)));

  it('puts it on the 允许 of the device now in the place of the one allowed', () => {
    const groups = { pending: waiting('b', 'c'), paired: paired('a', 'x') };
    expect(focusAfter({ done: 'allowed', id: 'a', index: 0 }, groups)).toEqual({ action: 'allow', id: 'b' });
    // The last one waiting was allowed: the one before it takes its place.
    expect(focusAfter({ done: 'allowed', id: 'a', index: 2 }, groups)).toEqual({ action: 'allow', id: 'c' });
  });

  it("puts it on the new row's 移除 when nobody else waits", () => {
    const groups = { pending: [], paired: paired('x', 'a') };
    expect(focusAfter({ done: 'allowed', id: 'a', index: 0 }, groups)).toEqual({ action: 'remove', id: 'a' });
  });

  it('keeps to 拒绝 down a queue of waiting devices, then goes on to the paired ones', () => {
    expect(focusAfter({ done: 'declined', id: 'a', index: 0 }, { pending: waiting('b'), paired: [] })).toEqual({
      action: 'decline',
      id: 'b',
    });
    expect(focusAfter({ done: 'declined', id: 'a', index: 0 }, { pending: [], paired: paired('x') })).toEqual({
      action: 'remove',
      id: 'x',
    });
  });

  it('puts it on the next 移除 after a removal, and on the switch when no row is left', () => {
    const groups = { pending: [], paired: paired('x', 'y') };
    expect(focusAfter({ done: 'removed', id: 'a', index: 1 }, groups)).toEqual({ action: 'remove', id: 'y' });
    expect(focusAfter({ done: 'removed', id: 'a', index: 5 }, groups)).toEqual({ action: 'remove', id: 'y' });
    // Still listed (the list has not caught up yet): never the device itself.
    expect(focusAfter({ done: 'removed', id: 'x', index: 0 }, groups)).toEqual({ action: 'remove', id: 'y' });
    expect(focusAfter({ done: 'removed', id: 'a', index: 0 }, { pending: [], paired: [] })).toEqual({
      action: 'switch',
    });
    expect(focusAfter({ done: 'declined', id: 'a', index: 0 }, { pending: [], paired: [] })).toEqual({
      action: 'switch',
    });
  });
});

describe('plateSize', () => {
  it('gives every module a whole number of pixels, for every code the encoder can make', () => {
    for (let version = 1; version <= 10; version++) {
      const modules = 17 + 4 * version;
      const size = plateSize(modules, 208);
      expect(size % (modules + 8), `version ${version}`).toBe(0);
      expect(Math.abs(size - 208), `version ${version}`).toBeLessThanOrEqual((modules + 8) / 2);
    }
  });

  it('draws the pairing address of the home network at 6px a module', () => {
    const matrix = encodeQr('http://192.168.1.23:8787/#/?pair=demo');
    expect(matrix?.size).toBe(29);
    expect(plateSize(matrix!.size, 208)).toBe(222);
  });

  it('falls back to the target without a code', () => {
    expect(plateSize(null, 208)).toBe(208);
  });
});

describe('the screen against the mock', () => {
  it('finds a code to draw, the devices in order, and a word on every change', async () => {
    const api = new MockApi({ now: () => NOW, phone: 'several' });
    const access = await api.getPhoneAccess();
    expect(access.canManage).toBe(true);
    expect(encodeQr(access.pairingUrl!)).not.toBeNull();

    const { paired, pending } = groupDevices(access.devices);
    expect(pending.map((d) => d.name)).toEqual(['客厅的平板', '另一台手机']);
    expect(paired.at(-1)?.lastSeenAt).toBeNull();

    const changed = vi.fn();
    api.watch('phone-access', changed);
    const declined = await api.declineDevice(pending[0]!.id);
    expect(groupDevices(declined.devices).pending).toHaveLength(1);
    const allowed = await api.approveDevice(pending[1]!.id);
    expect(groupDevices(allowed.devices).pending).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('says a device allowed a moment ago was allowed, and keeps the focus on its new row', async () => {
    const api = new MockApi({ now: () => NOW, phone: 'pending' });
    const waiting = groupDevices((await api.getPhoneAccess()).devices).pending[0]!;
    const access = await api.approveDevice(waiting.id);
    const allowed = access.devices.find((d) => d.id === waiting.id)!;
    const when = approvalTime(allowed, NOW);
    expect(allowedSince(allowed, when)).toBe(when);
    expect(focusAfter({ done: 'allowed', id: waiting.id, index: 0 }, groupDevices(access.devices))).toEqual({
      action: 'remove',
      id: waiting.id,
    });
  });

  it('lets a paired phone look and refuses what only the computer may do', async () => {
    const api = new MockApi({ now: () => NOW, phone: 'pending', client: 'phone' });
    const access = await api.getPhoneAccess();
    expect(access.canManage).toBe(false);
    const waiting = groupDevices(access.devices).pending[0]!;
    await expect(api.approveDevice(waiting.id)).rejects.toMatchObject({ name: 'ApiError' });
    await expect(api.setPhoneAccessEnabled(false)).rejects.toMatchObject({ name: 'ApiError' });
  });
});
