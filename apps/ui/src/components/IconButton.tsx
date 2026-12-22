import type { ButtonHTMLAttributes, Ref } from 'react';
import { renderIcon, type IconSource } from '../design/icons';
import { cx } from '../lib/cx';
import styles from './IconButton.module.css';
import { Tooltip, type TooltipProps } from './Tooltip';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  /** A name from the set, or a screen's own glyph component. */
  icon: IconSource;
  /** Accessible name, also shown as the tooltip. */
  label: string;
  /** The key that does the same, shown in the tooltip. Pass `aria-keyshortcuts` with it. */
  shortcut?: string;
  /** `glass`: round and translucent, for chrome and for actions over a backdrop. `plain`: no shape until hovered. Default `glass`. */
  variant?: 'glass' | 'plain';
  /** 28, 36 or 42px. Default `md`. */
  size?: 'sm' | 'md' | 'lg';
  /** For toggles: sets `aria-pressed`. */
  pressed?: boolean;
  /** How a pressed toggle looks. `solid`: filled white. `glyph`: unchanged, the caller swaps the icon. Default `solid`. */
  pressedLook?: 'solid' | 'glyph';
  /** Renders a link. */
  href?: string;
  /** Tooltip side, or `false` for none. Default `bottom`. The tooltip also stays away while the button's menu or popover is open (`aria-expanded`). */
  tooltip?: TooltipProps['side'] | false;
  ref?: Ref<HTMLButtonElement>;
}

const ICON_SIZE = { sm: 15, md: 18, lg: 18 } as const;

/** An icon-only action. */
export function IconButton({
  icon,
  label,
  shortcut,
  variant = 'glass',
  size = 'md',
  pressed,
  pressedLook = 'solid',
  href,
  tooltip = 'bottom',
  className,
  type = 'button',
  ref,
  ...rest
}: IconButtonProps) {
  const classes = cx(styles.button, styles[variant], styles[size], className);
  const glyph = renderIcon(icon, ICON_SIZE[size]);
  const control =
    href !== undefined && !rest.disabled ? (
      <a className={classes} href={href} aria-label={label} draggable={false}>
        {glyph}
      </a>
    ) : (
      <button
        ref={ref}
        type={type}
        className={classes}
        aria-label={label}
        aria-pressed={pressed}
        data-solid={pressedLook === 'solid' ? '' : undefined}
        {...rest}
      >
        {glyph}
      </button>
    );
  // Always the same wrapper, so turning the tooltip off (while a menu is open) never remounts the button.
  return (
    <Tooltip
      label={label}
      shortcut={shortcut}
      side={tooltip === false ? undefined : tooltip}
      disabled={tooltip === false}
    >
      {control}
    </Tooltip>
  );
}
