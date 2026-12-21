import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './Row.module.css';

export interface RowProps {
  title: ReactNode;
  /** A second, quieter line. */
  detail?: ReactNode;
  /** Before the text: an icon, a status dot, a small cover, an avatar. */
  leading?: ReactNode;
  /** After the text, inside the row's link or button when it has one: a value, a chevron. On a plain row: a toggle, a select, a button. */
  trailing?: ReactNode;
  /**
   * Controls at the end of a row that is itself a link or a button (a
   * remove button, a "more" menu). They sit beside the link, not inside it,
   * so they can be pressed on their own.
   */
  actions?: ReactNode;
  /** Makes the row a link. */
  href?: string;
  /** With `href`: a page outside the app, opened by the system browser (`target="_blank"`). */
  external?: boolean;
  /** No side padding and separators across the full width: for rows that stand outside a `Panel`. */
  flush?: boolean;
  /** Makes the row a button. */
  onClick?: () => void;
  selected?: boolean;
  disabled?: boolean;
  className?: string;
}

/** One line of a list or of a settings group. Rows stack; a faint inset line separates them. */
export function Row({
  title,
  detail,
  leading,
  trailing,
  actions,
  href,
  external,
  flush,
  onClick,
  selected,
  disabled,
  className,
}: RowProps) {
  const content = (
    <>
      {leading && <span className={styles.leading}>{leading}</span>}
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        {detail && <span className={styles.detail}>{detail}</span>}
      </span>
      {trailing && <span className={styles.trailing}>{trailing}</span>}
    </>
  );
  const interactive = href !== undefined || onClick !== undefined;
  const classes = cx(
    styles.row,
    flush && styles.flush,
    interactive && styles.interactive,
    selected && styles.selected,
    disabled && styles.disabled,
    className,
  );

  if (!interactive) {
    return (
      <div className={cx(classes, styles.pad)}>
        {content}
        {actions && <span className={styles.actions}>{actions}</span>}
      </div>
    );
  }
  const hit =
    href !== undefined && !disabled ? (
      <a
        className={cx(styles.hit, styles.pad)}
        href={href}
        aria-current={selected ? 'true' : undefined}
        draggable={false}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {content}
      </a>
    ) : (
      <button
        type="button"
        className={cx(styles.hit, styles.pad)}
        onClick={onClick}
        disabled={disabled}
        aria-pressed={onClick ? selected : undefined}
      >
        {content}
      </button>
    );
  return (
    <div className={classes}>
      {hit}
      {actions && <span className={styles.actions}>{actions}</span>}
    </div>
  );
}
