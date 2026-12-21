import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import styles from './Field.module.css';

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Always required; hide it visually with `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  /** A short line under the input. */
  hint?: string;
  /** Replaces the hint and marks the input invalid. */
  error?: string | null;
  /** Content inside the field, after the input (a unit, a small button). */
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

/** A single-line text input with its label. */
export function Field({ label, hideLabel, hint, error, trailing, className, id, ref, ...rest }: FieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const noteId = `${inputId}-note`;
  const note = error || hint;
  return (
    <div className={cx(styles.field, className)}>
      <label htmlFor={inputId} className={cx(styles.label, hideLabel && 'visually-hidden')}>
        {label}
      </label>
      <div className={styles.control}>
        <input
          ref={ref}
          id={inputId}
          className={styles.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
          autoComplete="off"
          spellCheck={false}
          {...rest}
        />
        {trailing && <div className={styles.trailing}>{trailing}</div>}
      </div>
      {note && (
        <p id={noteId} className={cx(styles.note, error && styles.error)}>
          {note}
        </p>
      )}
    </div>
  );
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Always required; hide it visually with `hideLabel`. */
  label: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string | null;
  ref?: Ref<HTMLTextAreaElement>;
}

/** A multi-line text input with its label: pasted subtitle text, a note. Three rows unless `rows` says otherwise. */
export function TextArea({ label, hideLabel, hint, error, className, id, rows = 3, ref, ...rest }: TextAreaProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const noteId = `${inputId}-note`;
  const note = error || hint;
  return (
    <div className={cx(styles.field, className)}>
      <label htmlFor={inputId} className={cx(styles.label, hideLabel && 'visually-hidden')}>
        {label}
      </label>
      <div className={cx(styles.control, styles.multiline)}>
        <textarea
          ref={ref}
          id={inputId}
          rows={rows}
          className={cx(styles.input, styles.area)}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
          autoComplete="off"
          spellCheck={false}
          {...rest}
        />
      </div>
      {note && (
        <p id={noteId} className={cx(styles.note, error && styles.error)}>
          {note}
        </p>
      )}
    </div>
  );
}
