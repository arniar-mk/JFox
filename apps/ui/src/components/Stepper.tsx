import { Icon } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import styles from './Stepper.module.css';

export interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  /** Accessible name of the group. */
  label: string;
  /** Amount per press. Default 1. */
  step?: number;
  min?: number;
  max?: number;
  /** How the value reads, e.g. `formatOffset`. Default: the number itself. */
  format?: (value: number) => string;
  decreaseLabel?: string;
  increaseLabel?: string;
  disabled?: boolean;
  className?: string;
}

/** Nudges a number up or down in fixed steps. */
export function Stepper({
  value,
  onChange,
  label,
  step = 1,
  min = -Infinity,
  max = Infinity,
  format = String,
  decreaseLabel,
  increaseLabel,
  disabled,
  className,
}: StepperProps) {
  const set = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  return (
    <div role="group" aria-label={label} className={cx(styles.stepper, className)}>
      <button
        type="button"
        className={styles.step}
        aria-label={decreaseLabel ?? t('action.decrease')}
        disabled={disabled || value <= min}
        onClick={() => set(value - step)}
      >
        <Icon name="minus" size={14} />
      </button>
      <output className={cx(styles.value, 'num')} aria-live="polite">
        {format(value)}
      </output>
      <button
        type="button"
        className={styles.step}
        aria-label={increaseLabel ?? t('action.increase')}
        disabled={disabled || value >= max}
        onClick={() => set(value + step)}
      >
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}
