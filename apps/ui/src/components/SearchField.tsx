import type { FormEvent, ReactNode, Ref } from 'react';
import { Icon } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import { Kbd } from './Kbd';
import styles from './SearchField.module.css';

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Called on Enter with the trimmed text. */
  onSubmit?: (value: string) => void;
  /** Accessible name. */
  label: string;
  placeholder?: string;
  /** Key hint shown while the field is empty, e.g. `⌘K`. */
  hint?: ReactNode;
  /** 36 or 42px. Default `md`. */
  size?: 'md' | 'lg';
  /** Translucent material (default). Turn off when the field sits on a content surface. */
  glass?: boolean;
  autoFocus?: boolean;
  className?: string;
  ref?: Ref<HTMLInputElement>;
}

/** The capsule search field. */
export function SearchField({
  value,
  onChange,
  onSubmit,
  label,
  placeholder,
  hint,
  size = 'md',
  glass = true,
  autoFocus,
  className,
  ref,
}: SearchFieldProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit?.(value.trim());
  };
  return (
    <form
      role="search"
      className={cx(styles.field, styles[size], glass ? styles.glass : styles.solid, className)}
      onSubmit={submit}
    >
      <Icon name="search" size={16} className={styles.icon} />
      <input
        ref={ref}
        className={styles.input}
        type="search"
        enterKeyHint="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        autoFocus={autoFocus}
      />
      {value !== '' ? (
        <button type="button" className={styles.clear} aria-label={t('search.clear')} onClick={() => onChange('')}>
          <Icon name="close" size={12} />
        </button>
      ) : (
        hint && (
          <Kbd className={styles.hint} aria-hidden="true">
            {hint}
          </Kbd>
        )
      )}
    </form>
  );
}
