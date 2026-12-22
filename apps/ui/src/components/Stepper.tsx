import { Icon } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import styles from './Stepper.module.css';
import { Tooltip } from './Tooltip';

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
  /** The keys that do the same. With them the buttons get tooltips, which name the key. */
  decreaseShortcut?: string;
  increaseShortcut?: string;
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
  decreaseShortcut,
  increaseShortcut,
  disabled,
  className,
}: StepperProps) {
  const set = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  const less = decreaseLabel ?? t('action.decrease');
  const more = increaseLabel ?? t('action.increase');
  return (
    <div role="group" aria-label={label} className={cx(styles.stepper, className)}>
      <Tooltip label={less} shortcut={decreaseShortcut} side="top" disabled={!decreaseShortcut}>
        <button
          type="button"
          className={styles.step}
          aria-label={less}
          aria-keyshortcuts={decreaseShortcut}
          disabled={disabled || value <= min}
          onClick={() => set(value - step)}
        >
          <Icon name="minus" size={14} />
        </button>
      </Tooltip>
      <output className={cx(styles.value, 'num')} aria-live="polite">
        {format(value)}
      </output>
      <Tooltip label={more} shortcut={increaseShortcut} side="top" disabled={!increaseShortcut}>
        <button
          type="button"
          className={styles.step}
          aria-label={more}
          aria-keyshortcuts={increaseShortcut}
          disabled={disabled || value >= max}
          onClick={() => set(value + step)}
        >
          <Icon name="plus" size={14} />
        </button>
      </Tooltip>
    </div>
  );
}
