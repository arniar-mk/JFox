import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi, useWatched } from '../../data/ApiContext';
import type { PairedDevice, PhoneAccess } from '../../data/types';
import { allowedSince, approvalTime } from './access';

export interface PhoneAccessModel {
  readonly status: 'loading' | 'ready' | 'error';
  /** The latest state known; `null` until the first load. */
  readonly access: PhoneAccess | null;
  /** The switch as it should be drawn: what the user asked for while the request is on its way. */
  readonly enabled: boolean;
  /** Devices with a request on its way: their buttons wait. */
  readonly busy: ReadonlySet<string>;
  reload(): void;
  /** Each action resolves to whether it worked. */
  setEnabled(enabled: boolean): Promise<boolean>;
  approve(device: PairedDevice): Promise<boolean>;
  /** Turns a waiting device away. */
  decline(device: PairedDevice): Promise<boolean>;
  /** Forgets a paired device. */
  remove(device: PairedDevice): Promise<boolean>;
  /** When a device was allowed from this window, until it has been used since; else `null`. */
  allowedSince(device: PairedDevice): string | null;
}

/**
 * Devices allowed from this window, and when (ISO). Kept for as long as the
 * app is open, so that leaving the screen and coming back says the same.
 */
const approvals = new Map<string, string>();

/**
 * Phone access as the screen needs it: the state, kept current when a phone
 * scans the code or another window changes something, and the actions.
 * An action's answer is shown at once and stands until the next load.
 */
export function usePhoneAccess(): PhoneAccessModel {
  const api = useApi();
  const loaded = useWatched('phone-access', (client) => client.getPhoneAccess(), []);
  const { reload } = loaded;

  // What the last action answered, valid for as long as nothing newer has been loaded.
  const [answer, setAnswer] = useState<{ over: PhoneAccess | undefined; access: PhoneAccess } | null>(null);
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef(loaded.data);
  latest.current = loaded.data;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (request: () => Promise<PhoneAccess>): Promise<boolean> => {
      try {
        const access = await request();
        if (mounted.current) setAnswer({ over: latest.current, access });
        // The service says so itself when it changes; asking again costs nothing where it does not.
        reload();
        return true;
      } catch {
        return false;
      }
    },
    [reload],
  );

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setWanted(enabled);
      const ok = await run(() => api.setPhoneAccessEnabled(enabled));
      if (mounted.current) setWanted(null);
      return ok;
    },
    [api, run],
  );

  const withDevice = useCallback(
    async (device: PairedDevice, request: () => Promise<PhoneAccess>) => {
      setBusy((ids) => new Set(ids).add(device.id));
      const ok = await run(request);
      if (mounted.current) {
        setBusy((ids) => {
          const next = new Set(ids);
          next.delete(device.id);
          return next;
        });
      }
      return ok;
    },
    [run],
  );

  const approve = useCallback(
    (device: PairedDevice) =>
      withDevice(device, async () => {
        const access = await api.approveDevice(device.id);
        approvals.set(
          device.id,
          approvalTime(
            access.devices.find((d) => d.id === device.id),
            Date.now(),
          ),
        );
        return access;
      }),
    [api, withDevice],
  );
  const decline = useCallback(
    (device: PairedDevice) => withDevice(device, () => api.declineDevice(device.id)),
    [api, withDevice],
  );
  const remove = useCallback(
    (device: PairedDevice) =>
      withDevice(device, async () => {
        const access = await api.removeDevice(device.id);
        approvals.delete(device.id);
        return access;
      }),
    [api, withDevice],
  );

  const access = (answer && answer.over === loaded.data ? answer.access : loaded.data) ?? null;
  return {
    status: loaded.status,
    access,
    enabled: wanted ?? access?.enabled ?? false,
    busy,
    reload,
    setEnabled,
    approve,
    decline,
    remove,
    allowedSince: (device) => allowedSince(device, approvals.get(device.id)),
  };
}
