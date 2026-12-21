import type { Ref } from 'react';
import { cx } from '../lib/cx';
import styles from './Toggle.module.css';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name. Use `labelledBy` instead when a visible label exists. */
  label?: string;
  labelledBy?: string;
  /** So that a visible `<label htmlFor>` names it and a click on the label switches it. */
  id?: string;
  disabled?: boolean;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** An on/off switch that takes effect at once. */
export function Toggle({ checked, onChange, label, labelledBy, id, disabled, className, ref }: ToggleProps) {
  return (
    <button
      ref={ref}
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      className={cx(styles.toggle, className)}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.knob} />
    </button>
  );
}
