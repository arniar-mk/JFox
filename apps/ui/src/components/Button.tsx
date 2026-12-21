import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { renderIcon, type IconSource } from '../design/icons';
import { cx } from '../lib/cx';
import styles from './Button.module.css';
import { Spinner } from './Progress';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children: ReactNode;
  /** `primary`: white, one per view. `quiet`: a soft fill. Default `quiet`. */
  variant?: 'primary' | 'quiet';
  /** 36px or 42px tall. Default `md`. */
  size?: 'md' | 'lg';
  /** Leading icon: a name from the set, or a screen's own glyph component. */
  icon?: IconSource;
  /** An icon after the label: the chevron of a button that opens a menu. */
  trailingIcon?: IconSource;
  /** Renders a link (an href from `href.*`) that looks like the button. */
  href?: string;
  /** Stretch to the container's width. */
  block?: boolean;
  /**
   * The action is under way: a spinner takes the label's place (the button
   * keeps its width) and presses are ignored. Say what is happening with
   * `busyLabel` (正在检查).
   */
  busy?: boolean;
  busyLabel?: string;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A labelled action. Every button has a visible shape; there are no text-only
 * buttons. A quiet button with `aria-pressed` is a toggle: pressed, it gets a
 * stronger fill (never the primary's white) and usually `icon="check"`.
 */
export function Button({
  children,
  variant = 'quiet',
  size = 'md',
  icon,
  trailingIcon,
  href,
  block,
  busy,
  busyLabel,
  className,
  type = 'button',
  ref,
  onClick,
  ...rest
}: ButtonProps) {
  const classes = cx(
    styles.button,
    styles[variant],
    styles[size],
    icon && styles.withIcon,
    trailingIcon && styles.withTrailing,
    block && styles.block,
    busy && styles.busy,
    className,
  );
  const content = (
    <>
      {icon && renderIcon(icon, size === 'lg' ? 16 : 15)}
      <span className={styles.label}>{children}</span>
      {trailingIcon && <span className={styles.trailing}>{renderIcon(trailingIcon, 14)}</span>}
      {busy && (
        <span className={styles.spinner}>
          <Spinner size={16} label={busyLabel} />
        </span>
      )}
    </>
  );
  if (href !== undefined && !rest.disabled) {
    return (
      <a className={classes} href={href} draggable={false} aria-label={rest['aria-label']} title={rest.title}>
        {content}
      </a>
    );
  }
  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      {...rest}
      aria-busy={busy || rest['aria-busy'] || undefined}
      aria-disabled={busy || rest['aria-disabled'] || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
    >
      {content}
    </button>
  );
}
