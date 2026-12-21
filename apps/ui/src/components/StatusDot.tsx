import { t } from '../i18n';
import { cx } from '../lib/cx';
import styles from './StatusDot.module.css';

export type StatusTone = 'ok' | 'attention' | 'error' | 'idle' | 'busy';

export interface StatusDotProps {
  tone: StatusTone;
  /** Text after the dot. Without it, the tone's default name is read out. */
  label?: string;
  className?: string;
}

const NAMES = {
  ok: 'status.ok',
  attention: 'status.attention',
  error: 'status.error',
  idle: 'status.idle',
  busy: 'status.busy',
} as const;

/** A small coloured dot for the state of a source, a sync or a device. The only place colour carries meaning. */
export function StatusDot({ tone, label, className }: StatusDotProps) {
  return (
    <span className={cx(styles.status, className)}>
      <span
        className={cx(styles.dot, styles[tone])}
        role={label ? undefined : 'img'}
        aria-label={label ? undefined : t(NAMES[tone])}
      />
      {label && <span className={styles.label}>{label}</span>}
    </span>
  );
}
