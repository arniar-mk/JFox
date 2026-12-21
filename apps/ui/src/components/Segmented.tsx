import { useRef, type KeyboardEvent } from 'react';
import { Icon, type IconName } from '../design/icons';
import { cx } from '../lib/cx';
import styles from './Segmented.module.css';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Accessible name of the group. */
  label: string;
  /** 28 or 36px. Default `md`. */
  size?: 'sm' | 'md';
  /** Translucent material, for use in the chrome (top bar, player). */
  glass?: boolean;
  /** Fill the container's width, options sharing it equally. */
  block?: boolean;
  className?: string;
}

/** Picks one of a few options that are all visible. A radio group. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  glass,
  block,
  className,
}: SegmentedProps<T>) {
  const group = useRef<HTMLDivElement>(null);

  // Arrows move and wrap; Home and End go to the first and the last option. Disabled options are skipped.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = options.filter((o) => !o.disabled);
    const index = enabled.findIndex((o) => o.value === value);
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    const next =
      event.key === 'Home'
        ? enabled[0]
        : event.key === 'End'
          ? enabled[enabled.length - 1]
          : step !== 0
            ? enabled[(index + step + enabled.length) % enabled.length]
            : undefined;
    if (!next) return;
    event.preventDefault();
    onChange(next.value);
    group.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
  };

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={cx(styles.group, styles[size], glass && styles.glass, block && styles.block, className)}
      onKeyDown={onKeyDown}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            data-value={option.value}
            tabIndex={selected ? 0 : -1}
            disabled={option.disabled}
            className={styles.option}
            onClick={() => onChange(option.value)}
          >
            {option.icon && <Icon name={option.icon} size={15} />}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
