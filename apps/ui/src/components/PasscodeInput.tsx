import type { CSSProperties, Ref } from 'react';
import { cx } from '../lib/cx';
import styles from './PasscodeInput.module.css';

export interface PasscodeInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Called once `length` digits are in. */
  onComplete?: (value: string) => void;
  /** Accessible name. */
  label: string;
  /** Number of digits. Default 4. */
  length?: number;
  /** Shakes once and marks the field invalid: the last attempt was wrong. */
  error?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
  ref?: Ref<HTMLInputElement>;
}

/**
 * Takes what was typed into a passcode field: digits only, up to `length`.
 * Completes whenever the digits arrive full and differ from what the field
 * held: also the same digits pasted again after the value was reset from
 * outside. Shared by the field and `PasscodeKeypad`.
 */
export function typeDigits(
  raw: string,
  {
    value,
    length,
    onChange,
    onComplete,
  }: Pick<PasscodeInputProps, 'value' | 'onChange' | 'onComplete'> & { length: number },
): void {
  const next = raw.replace(/\D/g, '').slice(0, length);
  onChange(next);
  if (next.length === length && next !== value) onComplete?.(next);
}

/**
 * Digits of a passcode, shown as dots. One real input sits under the dots, so
 * typing, pasting, the numeric keypad on a phone and password managers all
 * behave natively; the digits themselves are never drawn.
 */
export function PasscodeInput({
  value,
  onChange,
  onComplete,
  label,
  length = 4,
  error,
  disabled,
  autoFocus,
  className,
  ref,
}: PasscodeInputProps) {
  const set = (raw: string) => typeDigits(raw, { value, length, onChange, onComplete });
  return (
    <label
      className={cx(styles.passcode, error && styles.error, disabled && styles.disabled, className)}
      style={{ '--n': length } as CSSProperties}
    >
      <span className="visually-hidden">{label}</span>
      <input
        ref={ref}
        className={styles.input}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        maxLength={length}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-invalid={error || undefined}
        onChange={(event) => set(event.target.value)}
      />
      <span className={styles.dots} aria-hidden="true">
        {Array.from({ length }, (_, i) => (
          <span key={i} className={cx(styles.dot, i < value.length && styles.filled)} />
        ))}
      </span>
    </label>
  );
}
