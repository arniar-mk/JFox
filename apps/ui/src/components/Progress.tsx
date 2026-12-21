import type { CSSProperties } from 'react';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import styles from './Progress.module.css';

export interface ProgressProps {
  /** 0..1, or `null` when the amount is not known (the bar then moves on its own). */
  value: number | null;
  /** Accessible name. Default: 进度. */
  label?: string;
  className?: string;
}

/** A thin bar for work in progress: a sync, an import, a check. */
export function Progress({ value, label, className }: ProgressProps) {
  const known = value !== null && Number.isFinite(value);
  const fraction = known ? Math.min(1, Math.max(0, value)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label ?? t('progress.label')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(fraction * 100) : undefined}
      className={cx(styles.progress, !known && styles.indeterminate, className)}
      style={{ '--at': fraction } as CSSProperties}
    >
      <div className={styles.fill} />
    </div>
  );
}

export interface SpinnerProps {
  /** px. Default 16. */
  size?: number;
  /** Accessible name. Without it the spinner is decorative (the text next to it says what is happening). */
  label?: string;
  className?: string;
}

/** A small turning arc for a wait too short or too vague for a bar: a button that is working, a row being checked. */
export function Spinner({ size = 16, label, className }: SpinnerProps) {
  return (
    <svg
      className={cx(styles.spinner, className)}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={Math.round(((1.6 * 20) / size) * 100) / 100}
      strokeLinecap="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="10" cy="10" r="7" opacity="0.22" />
      <path d="M10 3a7 7 0 0 1 7 7" />
    </svg>
  );
}
