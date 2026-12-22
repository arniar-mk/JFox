import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { CopyField } from '../../components/CopyField';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { Panel } from '../../components/Panel';
import { QrCode } from '../../components/QrCode';
import { Row } from '../../components/Row';
import { SectionHeader } from '../../components/SectionHeader';
import { Skeleton } from '../../components/Skeleton';
import { StatusDot } from '../../components/StatusDot';
import { Steps } from '../../components/Steps';
import { useToast } from '../../components/Toast';
import { Toggle } from '../../components/Toggle';
import type { DeviceKind, PairedDevice, PhoneAccess } from '../../data/types';
import { renderIcon, type IconSource } from '../../design/icons';
import { t } from '../../i18n';
import { formatAgo, formatMoment, spaceBefore } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { encodeQr } from '../../lib/qr';
import { useCapabilities, useIsComputer } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import {
  focusAfter,
  groupDevices,
  isThisDevice,
  plateSize,
  requestedAt,
  type FocusTarget,
  type Settled,
} from './access';
import { TabletGlyph } from './glyphs';
import styles from './PhoneScreen.module.css';
import { usePhoneAccess, type PhoneAccessModel } from './usePhoneAccess';

/** The plate of the code is drawn as near to this as whole pixels per module allow. */
const PLATE_PX = 208;
/** Side of the code for an address on the home network (QR version 3): the plate's size while it loads. */
const USUAL_MODULES = 29;

const DEVICE_GLYPHS: Record<DeviceKind, IconSource> = { phone: 'phone', tablet: TabletGlyph, computer: 'desktop' };

const SWITCH_ID = 'phone-lan-switch';
/** A device's button, so that the focus can be put on it once the row it was in has gone. */
const buttonId = (action: 'allow' | 'decline' | 'remove', device: string) => `phone-${action}-${device}`;

/**
 * Phone access (#/phone): the switch that lets devices on the home network
 * in, the code a phone scans, and the devices that asked or were allowed.
 * Only the computer manages it (`PhoneAccess.canManage`, the backend's word,
 * never the screen's width). A paired phone or tablet sees what is paired
 * and how another device is added, with nothing to press.
 */
export default function PhoneScreen() {
  // A build without phone access offers no destination here; an address that still leads here says so.
  if (!useCapabilities().phoneAccess) {
    return (
      <Page>
        <EmptyState icon="phone" title={t('phone.unavailable')} />
      </Page>
    );
  }
  return <PhoneAccessScreen />;
}

function PhoneAccessScreen() {
  const model = usePhoneAccess();
  const computer = useIsComputer();
  // Until the backend has said, the layout this client will almost certainly get.
  const manage = model.access ? model.access.canManage : computer;

  return (
    <Page title={t('phone.title')} width="narrow">
      <div className={styles.screen}>
        {!manage ? (
          <Remote model={model} />
        ) : model.access ? (
          <Pairing model={model} access={model.access} />
        ) : model.status === 'error' ? (
          <EmptyState
            icon="warning"
            title={t('state.error')}
            action={
              <Button variant="primary" onClick={model.reload}>
                {t('action.retry')}
              </Button>
            }
          />
        ) : (
          <PairingSkeleton />
        )}
      </div>
    </Page>
  );
}

/** Now, again every half minute, so that 刚刚 and 今天 21:40 do not go stale on a page left open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function lastUse(device: PairedDevice, now: number): string {
  return device.lastSeenAt
    ? t('phone.device.lastSeen', { when: spaceBefore(formatMoment(device.lastSeenAt, now)) }).trim()
    : t('phone.device.never');
}

function Pairing({ model, access }: { model: PhoneAccessModel; access: PhoneAccess }) {
  const toast = useToast();
  const now = useNow();
  const [asked, setAsked] = useState<string | null>(null);
  // Where the focus goes after a device's button was pressed: to a neighbour when its row has left
  // its list, back to the button when the request failed (it is turned off while the request is out).
  const [refocus, setRefocus] = useState<Settled | FocusTarget | null>(null);
  const { enabled, busy } = model;
  const groups = useMemo(() => groupDevices(access.devices), [access.devices]);
  const { pending, paired } = groups;
  // The device the dialog asks about, for as long as it is still there: it may be removed from elsewhere meanwhile.
  const removing = paired.find((device) => device.id === asked) ?? null;

  // While the switch is on its way the loaded state still belongs to the other position.
  const settled = enabled === access.enabled;
  const offline = enabled && settled && access.address === null;
  const code = enabled && settled && !offline ? access.pairingUrl : null;
  const size = useMemo(() => plateSize(code ? (encodeQr(code)?.size ?? null) : null, PLATE_PX), [code]);

  useEffect(() => {
    if (!refocus) return;
    const target = 'done' in refocus ? focusAfter(refocus, groups) : refocus;
    const element = document.getElementById(
      target.action === 'switch' ? SWITCH_ID : buttonId(target.action, target.id),
    );
    // A button whose own request is on its way is free again in a moment: try then.
    if (element instanceof HTMLButtonElement && element.disabled) return;
    setRefocus(null);
    // Only a focus that went with the row: never take it from wherever the user has gone since.
    const active = document.activeElement;
    if (element && (active === null || active === document.body)) element.focus();
  }, [refocus, groups, busy]);

  const report = (ok: boolean, message: string) => toast(ok ? message : t('phone.failed'));
  const allow = async (device: PairedDevice, index: number) => {
    const ok = await model.approve(device);
    report(ok, t('phone.allowed', { name: device.name }));
    setRefocus(ok ? { done: 'allowed', id: device.id, index } : { action: 'allow', id: device.id });
  };
  const decline = async (device: PairedDevice, index: number) => {
    const ok = await model.decline(device);
    report(ok, t('phone.declined', { name: device.name }));
    setRefocus(ok ? { done: 'declined', id: device.id, index } : { action: 'decline', id: device.id });
  };
  const remove = async (device: PairedDevice) => {
    const index = paired.indexOf(device);
    setAsked(null);
    const ok = await model.remove(device);
    report(ok, t('phone.removed', { name: device.name }));
    setRefocus(ok ? { done: 'removed', id: device.id, index } : { action: 'remove', id: device.id });
  };
  const onSwitch = async (next: boolean) => {
    if (!(await model.setEnabled(next))) toast(t('phone.failed'));
  };

  // A device allowed from here says so until it has been used: its last sighting is the moment it was allowed.
  const pairedDetail = (device: PairedDevice) => {
    const since = model.allowedSince(device);
    return since
      ? t('phone.device.approved', { when: spaceBefore(formatAgo(since, now)) }).trim()
      : lastUse(device, now);
  };

  return (
    <>
      <Panel padding="none">
        <Row
          title={
            <label htmlFor={SWITCH_ID} className={styles.label}>
              {t('phone.lan')}
            </label>
          }
          // On, but nothing can reach it: said on the switch it concerns, in place of the code.
          detail={offline ? <StatusDot tone="attention" label={t('phone.offline')} /> : undefined}
          trailing={<Toggle id={SWITCH_ID} checked={enabled} onChange={onSwitch} />}
        />
      </Panel>

      {code && (
        <div className={styles.lead}>
          <div className={styles.code} style={{ width: size, height: size }}>
            <QrCode value={code} size={size} />
          </div>
          {/* A device that waits has done the first two steps: the third is the one left. */}
          <Steps
            className={styles.steps}
            steps={[t('phone.step.wifi'), t('phone.step.scan'), t('phone.step.allow'), t('phone.step.keep')]}
            done={pending.length > 0 ? 2 : 0}
          />
          {access.address && (
            <div className={styles.more}>
              <p className={styles.caption}>{t('phone.address')}</p>
              <CopyField value={access.address} label={t('phone.address.label')} />
            </div>
          )}
        </div>
      )}

      {/* Always present, so that a device that has just scanned is announced. */}
      <div aria-live="polite">
        {pending.length > 0 && (
          <section className={styles.section} aria-labelledby="phone-pending">
            <SectionHeader id="phone-pending" title={t('phone.pending')} />
            {pending.map((device, index) => {
              const when = requestedAt(device);
              return (
                <Device
                  key={device.id}
                  device={device}
                  detail={
                    when ? t('phone.device.requested', { when: spaceBefore(formatAgo(when, now)) }).trim() : undefined
                  }
                >
                  <StatusDot tone="attention" className={styles.waiting} />
                  <Button
                    id={buttonId('decline', device.id)}
                    disabled={busy.has(device.id)}
                    aria-label={t('phone.device.declineNamed', { name: device.name })}
                    data-action="decline"
                    onClick={() => decline(device, index)}
                  >
                    {t('phone.device.decline')}
                  </Button>
                  {/* One white button to a view: with two devices waiting, neither is the obvious answer. */}
                  <Button
                    id={buttonId('allow', device.id)}
                    variant={pending.length === 1 ? 'primary' : 'quiet'}
                    disabled={busy.has(device.id)}
                    aria-label={t('phone.device.allowNamed', { name: device.name })}
                    data-action="allow"
                    onClick={() => allow(device, index)}
                  >
                    {t('phone.device.allow')}
                  </Button>
                </Device>
              );
            })}
          </section>
        )}
      </div>

      <section className={styles.section} aria-labelledby="phone-devices">
        <SectionHeader id="phone-devices" title={t('phone.devices')} />
        {paired.length === 0 ? (
          <EmptyState size="section" icon="phone" title={t('phone.devices.none')} />
        ) : (
          paired.map((device) => (
            <Device key={device.id} device={device} detail={pairedDetail(device)}>
              <Button
                id={buttonId('remove', device.id)}
                disabled={busy.has(device.id)}
                aria-label={t('phone.device.removeNamed', { name: device.name })}
                data-action="remove"
                onClick={() => setAsked(device.id)}
              >
                {t('action.remove')}
              </Button>
            </Device>
          ))
        )}
      </section>

      <Dialog
        open={removing !== null}
        onClose={() => setAsked(null)}
        title={removing ? t('phone.remove.title', { name: removing.name }) : ''}
        actions={
          <>
            <Button onClick={() => setAsked(null)}>{t('action.cancel')}</Button>
            <Button variant="primary" onClick={() => removing && remove(removing)}>
              {t('action.remove')}
            </Button>
          </>
        }
      >
        {t('phone.remove.detail')}
      </Dialog>
    </>
  );
}

/** One device, as a `Row` outside a panel: its glyph, its name, when it scanned or was used. */
function Device({
  device,
  detail,
  children,
}: {
  device: PairedDevice;
  detail?: string;
  /** The end of the row: a waiting device's dot and buttons, a paired one's 移除, if this client may press any. */
  children?: ReactNode;
}) {
  return (
    <Row
      flush
      leading={<span className={styles.mark}>{renderIcon(DEVICE_GLYPHS[device.kind ?? 'phone'], 20)}</span>}
      title={device.name}
      detail={detail && <span className="num">{detail}</span>}
      trailing={children}
    />
  );
}

/** On a paired device: what is paired, this device first, and how another is added (on the computer). */
function Remote({ model }: { model: PhoneAccessModel }) {
  const now = useNow();
  const { access } = model;
  const paired = access ? groupDevices(access.devices).paired : [];
  return (
    <>
      <section aria-labelledby="phone-devices">
        <SectionHeader id="phone-devices" title={t('phone.devices')} />
        {access ? (
          paired.length === 0 ? (
            <EmptyState size="section" icon="phone" title={t('phone.devices.none')} />
          ) : (
            paired.map((device) => (
              <Device
                key={device.id}
                device={device}
                detail={isThisDevice(device) ? t('phone.device.this') : lastUse(device, now)}
              />
            ))
          )
        ) : model.status === 'error' ? (
          <EmptyState
            size="section"
            icon="warning"
            title={t('state.error')}
            action={<Button onClick={model.reload}>{t('action.retry')}</Button>}
          />
        ) : (
          <div role="status" aria-label={t('state.loading')}>
            <RowsSkeleton count={2} />
          </div>
        )}
      </section>

      <section className={styles.section} aria-labelledby="phone-add">
        <SectionHeader id="phone-add" title={t('phone.add')} />
        <Steps
          className={styles.addSteps}
          steps={[t('phone.remote.step.open'), t('phone.remote.step.scan'), t('phone.remote.step.allow')]}
        />
      </section>
    </>
  );
}

/** Device rows on their way: inside something that says it is loading. */
function RowsSkeleton({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => (
    <div key={i} className={styles.skeletonRow}>
      <Skeleton width={10} height={16} radius="xs" />
      <span className={styles.skeletonText}>
        <Skeleton width={96} height={14} />
        <Skeleton width={72} height={12} />
      </span>
    </div>
  ));
}

function PairingSkeleton() {
  const size = plateSize(USUAL_MODULES, PLATE_PX);
  return (
    <div role="status" aria-label={t('state.loading')}>
      <Panel padding="none">
        <Row
          title={<Skeleton width={168} height={14} />}
          trailing={<Skeleton width={40} height={24} radius="full" />}
        />
      </Panel>
      <div className={styles.lead}>
        <Skeleton className={styles.code} width={size} height={size} radius="lg" />
        <div className={cx(styles.steps, styles.skeletonSteps)}>
          {[230, 150, 170, 210].map((width) => (
            <span key={width} className={styles.skeletonLine}>
              <Skeleton width={width} height={14} />
            </span>
          ))}
        </div>
        <div className={styles.more}>
          <Skeleton width={236} height={36} radius="md" />
        </div>
      </div>
      <div className={styles.section}>
        <div className={styles.skeletonHeading}>
          <Skeleton width={120} height={20} />
        </div>
        <RowsSkeleton count={1} />
      </div>
    </div>
  );
}
