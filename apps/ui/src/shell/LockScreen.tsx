import { useEffect, useRef, useState } from 'react';
import { PasscodeInput } from '../components/PasscodeInput';
import { PasscodeKeypad } from '../components/PasscodeKeypad';
import { useApi } from '../data/ApiContext';
import type { AppLockStatus } from '../data/types';
import { Icon } from '../design/icons';
import { t } from '../i18n';
import { connection } from '../lib/connection';
import { useFailedText } from '../lib/hooks';
import styles from './LockScreen.module.css';
import { tryPasscode } from './unlock';

function waitFor(ms: number): { until: number; total: number } | null {
  return ms > 0 ? { until: Date.now() + ms, total: ms } : null;
}

/** "30 秒" under a minute, then whole minutes, rounded up. */
function waitText(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return seconds < 60 ? t('unit.seconds', { n: seconds }) : t('unit.minutes', { n: Math.ceil(seconds / 60) });
}

/**
 * Shown instead of the whole app while it is locked: nothing of the
 * catalogue, the history or the navigation is rendered behind it. The
 * passcode is checked by the backend; the interface never holds it. After
 * too many wrong passcodes the backend makes the next one wait: the field
 * and the keys are off and the wait counts down. A phone gets the keys of
 * its own passcode screen, since it raises no keyboard by itself.
 */
export function LockScreen({ status, onUnlocked }: { status: AppLockStatus; onUnlocked: () => void }) {
  const api = useApi();
  const input = useRef<HTMLInputElement>(null);
  // A finger has the keys below the dots: the field is not focused for it (no ring, no keyboard over the keys).
  const [finger] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [value, setValue] = useState('');
  const [last, setLast] = useState<'wrong' | 'failed' | null>(null);
  const failed = useFailedText();
  const [busy, setBusy] = useState(false);
  // A wait the backend asked for: until when (epoch ms) and how long it was. The time now ticks while it lasts.
  const [wait, setWait] = useState(() => waitFor(status.retryAfterMs));
  const [now, setNow] = useState(() => Date.now());
  const left = wait ? Math.max(0, wait.until - now) : 0;
  const waiting = left > 0;

  // A wait that started elsewhere (Settings, a phone) arrives with the status.
  useEffect(() => {
    if (status.retryAfterMs > 0) setWait(waitFor(status.retryAfterMs));
  }, [status]);

  // Once the computer can be reached again, that it could not is no longer said.
  useEffect(() => connection.onOpen(() => setLast((was) => (was === 'failed' ? null : was))), []);

  const until = wait?.until ?? 0;
  useEffect(() => {
    if (until === 0) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= until) {
        window.clearInterval(timer);
        setWait(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [until]);

  // The field was off while a request ran or the wait lasted: the focus goes back to it, for a keyboard.
  const blocked = busy || waiting;
  useEffect(() => {
    if (!blocked && !finger) input.current?.focus({ preventScroll: true });
  }, [blocked, finger]);

  const attempt = async (passcode: string) => {
    setBusy(true);
    const { outcome, retryAfterMs } = await tryPasscode(api, passcode);
    if (outcome === 'open') return onUnlocked();
    setLast(outcome);
    if (retryAfterMs > 0) setWait(waitFor(retryAfterMs));
    setValue('');
    setBusy(false);
  };
  const said = last === 'wrong' ? t('lock.wrong') : last === 'failed' ? failed : '';

  const field = {
    label: t('lock.passcode'),
    length: status.length || 4,
    value,
    disabled: blocked,
    onChange: (next: string) => {
      setValue(next);
      if (next !== '') setLast(null);
    },
    onComplete: attempt,
  };

  return (
    <main className={styles.lock}>
      {/* Desktop shell: a locked window can still be moved. */}
      <div className="window-handle window-drag" aria-hidden="true" />
      <Icon name="lock" size={28} className={styles.icon} />
      <h1 className={styles.title}>{t('lock.title')}</h1>
      <PasscodeInput ref={input} autoFocus={!finger} error={last === 'wrong'} {...field} />
      {/* Said once when it changes; the countdown itself ticks for the eyes only. */}
      <p className={`${styles.note} num`}>
        <span className="visually-hidden" role="alert">
          {waiting && wait ? t('lock.wait', { time: waitText(wait.total) }) : said}
        </span>
        <span aria-hidden="true">{waiting ? t('lock.wait', { time: waitText(left) }) : said}</span>
      </p>
      <PasscodeKeypad className={styles.keypad} {...field} />
    </main>
  );
}
