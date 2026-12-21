import { Icon } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import { typeDigits, type PasscodeInputProps } from './PasscodeInput';
import styles from './PasscodeKeypad.module.css';

export type PasscodeKeypadProps = Pick<
  PasscodeInputProps,
  'value' | 'onChange' | 'onComplete' | 'label' | 'length' | 'disabled' | 'className'
>;

const ROWS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * The keys of a phone's passcode screen, for a `PasscodeInput` given the
 * same value: a phone does not raise its keyboard for a field nobody tapped,
 * so a locked app on a phone would otherwise offer nothing to press. Shown
 * only to a finger (a coarse pointer); a keyboard and a password manager
 * keep using the field. Each key adds a digit, and the last one completes.
 */
export function PasscodeKeypad({
  value,
  onChange,
  onComplete,
  label,
  length = 4,
  disabled,
  className,
}: PasscodeKeypadProps) {
  const type = (raw: string) => typeDigits(raw, { value, length, onChange, onComplete });
  const key = (digit: string) => (
    <button
      key={digit}
      type="button"
      className={cx(styles.key, styles.digit, 'num')}
      disabled={disabled}
      onClick={() => type(value + digit)}
    >
      {digit}
    </button>
  );
  return (
    <div className={cx(styles.keypad, disabled && styles.disabled, className)} role="group" aria-label={label}>
      {ROWS.map(key)}
      <span aria-hidden="true" />
      {key('0')}
      <button
        type="button"
        className={cx(styles.key, styles.erase, value === '' && styles.idle)}
        aria-label={t('passcode.delete')}
        disabled={disabled || value === ''}
        onClick={() => type(value.slice(0, -1))}
      >
        <Icon name="backspace" size={24} />
      </button>
    </div>
  );
}
