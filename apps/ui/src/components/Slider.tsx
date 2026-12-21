import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { cx } from '../lib/cx';
import { valueAfterKey, valueAtX } from '../lib/strip';
import styles from './Slider.module.css';

export interface SliderProps {
  /** Between 0 and `max`. */
  value: number;
  onChange: (value: number) => void;
  /** Accessible name. */
  label: string;
  /** Default 1. */
  max?: number;
  /** Arrow-key step. Default a twentieth of `max`. */
  step?: number;
  /** How the value is read out, e.g. `60%`. */
  valueText?: string;
  disabled?: boolean;
  className?: string;
}

/** A plain continuous value: volume, an amount. For time use `DialogueBand` with `onSeek`. */
export function Slider({
  value,
  onChange,
  label,
  max = 1,
  step = max / 20,
  valueText,
  disabled,
  className,
}: SliderProps) {
  const dragging = useRef(false);
  const fraction = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return valueAtX(event.clientX - rect.left, rect.width, max);
  };
  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(value * 100) / 100}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      className={cx(styles.slider, disabled && styles.disabled, className)}
      style={{ '--at': fraction } as CSSProperties}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        onChange(at(event));
      }}
      onPointerMove={(event) => {
        if (dragging.current) onChange(at(event));
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      onKeyDown={(event: KeyboardEvent) => {
        if (disabled) return;
        const next = valueAfterKey(event.key, value, step, max);
        if (next === null) return;
        event.preventDefault();
        onChange(next);
      }}
    >
      <div className={styles.track}>
        <div className={styles.fill} />
      </div>
      <div className={styles.thumb} />
    </div>
  );
}
