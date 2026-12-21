import type { Ref } from 'react';
import { Icon } from '../design/icons';
import { cx } from '../lib/cx';
import styles from './Select.module.css';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  options: ReadonlyArray<SelectOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Accessible name. Use `labelledBy` instead when a visible label exists. */
  label?: string;
  labelledBy?: string;
  disabled?: boolean;
  className?: string;
  ref?: Ref<HTMLSelectElement>;
}

/** Picks one of many options. A native select, so the system draws the menu. */
export function Select<T extends string>({
  options,
  value,
  onChange,
  label,
  labelledBy,
  disabled,
  className,
  ref,
}: SelectProps<T>) {
  return (
    <span className={cx(styles.wrap, className)}>
      <select
        ref={ref}
        className={styles.select}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-labelledby={labelledBy}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={14} className={styles.chevron} />
    </span>
  );
}
