import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { PasscodeInput } from '../../components/PasscodeInput';
import { PasscodeKeypad } from '../../components/PasscodeKeypad';
import { Segmented } from '../../components/Segmented';
import { useApi } from '../../data/ApiContext';
import { ApiError } from '../../data/api';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import {
  PASSCODE_LENGTHS,
  afterWait,
  chooseLength,
  enterPasscode,
  refuseLockFlow,
  startLockFlow,
  stepLength,
  verifiedLockFlow,
  type LockFlowKind,
  type PasscodeLength,
} from './lockFlow';
import { untilNextChange, waitAmount, waitUntil as waitEnds } from './lockWait';
import styles from './SettingsScreen.module.css';

export interface LockDialogProps {
  /** Which of the three flows is open; `null` closes the dialog. */
  kind: LockFlowKind | null;
  /** `AppLockStatus.length`: digits of the passcode in force. */
  currentLength: number;
  /** When the wait in force after too many wrong passcodes ends (`AppLockStatus.retryAfterMs`, as a time); 0: none. */
  waitUntil: number;
  onClose: () => void;
  /** The backend accepted the change. */
  onDone: (kind: LockFlowKind) => void;
}

/**
 * Sets, changes or turns off the app lock. It asks the way the lock screen
 * does (the same dots, an entry completes itself, the keys of a phone's
 * passcode screen under them for a finger), one step at a time; the steps
 * themselves are in lockFlow.ts.
 */
export function LockDialog({ kind, currentLength, waitUntil, onClose, onDone }: LockDialogProps) {
  // A finger has the keys under the dots: the field is not focused for it, or a phone raises its keyboard over them.
  const [finger] = useState(() => window.matchMedia('(pointer: coarse)').matches);

  // The dialog gives the focus to a passcode field it opens with (it runs before this, being inside): take it back.
  useEffect(() => {
    if (!kind || !finger) return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement) active.closest('dialog')?.focus({ preventScroll: true });
  }, [kind, finger]);

  return (
    <Dialog
      className={styles.lockDialog}
      open={kind !== null}
      onClose={onClose}
      title={kind ? t(`settings.appLock.title.${kind}`) : ''}
      actions={<Button onClick={onClose}>{t('action.cancel')}</Button>}
    >
      {kind && (
        <LockSteps
          key={kind}
          kind={kind}
          currentLength={currentLength}
          waitUntil={waitUntil}
          finger={finger}
          onDone={() => onDone(kind)}
        />
      )}
    </Dialog>
  );
}

/** "30 秒后再试"; under a minute in seconds, then in whole minutes, as the lock screen says it. */
function waitText(ms: number): string {
  const { unit, n } = waitAmount(ms);
  return t('lock.wait', { time: t(unit === 'seconds' ? 'unit.seconds' : 'unit.minutes', { n }) });
}

function LockSteps({
  kind,
  currentLength,
  waitUntil,
  finger,
  onDone,
}: {
  kind: LockFlowKind;
  currentLength: number;
  waitUntil: number;
  finger: boolean;
  onDone: () => void;
}) {
  const api = useApi();
  const [flow, setFlow] = useState(() => startLockFlow(kind, currentLength));
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  // A wait the backend answered with here; `waitUntil` is one that started anywhere (the lock screen, a phone, here).
  const [refusedUntil, setRefusedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // The wait as it stood when it began here, ms: what a screen reader is told, once. 0 outside a wait.
  const [heard, setHeard] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  const until = Math.max(waitUntil, refusedUntil);
  const left = Math.max(0, until - now);
  const waiting = left > 0;
  const blocked = busy || waiting;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The countdown: redrawn when what it says changes. At its end the entry is asked for afresh.
  useEffect(() => {
    if (until <= Date.now()) return;
    let timer = 0;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      if (at >= until) {
        setHeard(0);
        setFlow(afterWait);
        return;
      }
      timer = window.setTimeout(tick, untilNextChange(until - at) + 5);
    };
    setHeard(until - Date.now());
    tick();
    return () => window.clearTimeout(timer);
  }, [until]);

  // The field was off while a request ran or a wait lasted, and has lost the focus: give it back, for a keyboard.
  useEffect(() => {
    if (!blocked && !finger) input.current?.focus();
  }, [blocked, finger]);

  // While a wait lasts the field is off: the focus stays with the dialog (where Tab starts), not the page behind it.
  useEffect(() => {
    const field = input.current;
    if (!waiting || !field) return;
    const active = document.activeElement;
    if (active === field || active === document.body || active === null)
      field.closest('dialog')?.focus({ preventScroll: true });
  }, [waiting]);

  const complete = async (digits: string) => {
    const { flow: next, request } = enterPasscode(flow, digits);
    setFlow(next);
    if (!request) {
      setValue('');
      return;
    }
    // The dots stay full while the backend answers.
    setBusy(true);
    try {
      if (request.type === 'verify') {
        const right = await api.verifyAppLock(request.passcode);
        if (!mounted.current) return;
        setFlow(verifiedLockFlow(next, right ? 'ok' : 'wrong'));
      } else {
        await api.setAppLock(request.passcode, request.current);
        if (mounted.current) onDone();
        return;
      }
    } catch (error) {
      if (!mounted.current) return;
      // `throttled`: nothing was checked, and the answer says how long until something is.
      const reason =
        error instanceof ApiError && (error.code === 'throttled' || error.code === 'invalid') ? error.code : 'other';
      if (reason === 'throttled') setRefusedUntil(waitEnds((error as ApiError).retryAfterMs, Date.now()));
      setFlow(
        request.type === 'verify'
          ? verifiedLockFlow(next, reason === 'throttled' ? 'throttled' : 'failed')
          : refuseLockFlow(next, reason),
      );
    }
    setValue('');
    setBusy(false);
  };

  const prompt = t(`settings.appLock.prompt.${flow.step}`);
  // What went wrong stays until the next digit; a wait is said in its place while it lasts.
  const error = value === '' ? flow.error : null;
  const said = error ? t(`settings.appLock.error.${error}`) : '';
  const field = {
    label: prompt,
    length: stepLength(flow),
    value,
    disabled: blocked,
    onChange: setValue,
    onComplete: complete,
  };

  return (
    <div className={styles.lock}>
      <p className={styles.lockPrompt}>{prompt}</p>
      <PasscodeInput ref={input} autoFocus={!finger} error={error !== null} {...field} />
      {/* Said once when it changes; the countdown itself ticks for the eyes only. */}
      <p className={cx(styles.lockNote, 'num')}>
        <span className="visually-hidden" role="alert">
          {waiting ? (heard > 0 ? waitText(heard) : '') : said}
        </span>
        <span aria-hidden="true">{waiting ? waitText(left) : said}</span>
      </p>
      {/* The place is kept through every step of a flow that has the choice, so the dialog does not change height. */}
      {kind !== 'remove' && (
        // A press on a length goes on to the field (not for a finger: it has the keys); the arrow keys stay in the group.
        <div className={styles.lockLength} onClick={finger ? undefined : () => input.current?.focus()}>
          {flow.step === 'new' && (
            <Segmented<`${PasscodeLength}`>
              size="sm"
              label={t('settings.appLock.length')}
              value={`${flow.newLength}`}
              options={PASSCODE_LENGTHS.map((length) => ({
                value: `${length}` as const,
                label: t('settings.appLock.digits', { n: length }),
              }))}
              onChange={(length) => {
                setValue('');
                setFlow(chooseLength(flow, Number(length) as PasscodeLength));
              }}
            />
          )}
        </div>
      )}
      <PasscodeKeypad className={styles.lockKeys} {...field} />
    </div>
  );
}
