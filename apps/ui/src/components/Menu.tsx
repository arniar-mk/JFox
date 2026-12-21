import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon, renderIcon, type IconSource } from '../design/icons';
import { t } from '../i18n';
import type { Align, Side } from '../lib/anchor';
import { cx } from '../lib/cx';
import { rectOf, useAnchored, useFloatingFocus } from '../lib/floating';
import { useDismiss } from '../lib/hooks';
import { Button } from './Button';
import styles from './Floating.module.css';
import { IconButton, type IconButtonProps } from './IconButton';

export interface MenuItem<T extends string = string> {
  value: T;
  label: string;
  icon?: IconSource;
  /** A quiet note after the label: a shortcut, a value. */
  detail?: string;
  /** Present (true or false): the item is a choice and shows a check mark when chosen. */
  checked?: boolean;
  disabled?: boolean;
}

export type MenuEntry<T extends string = string> = MenuItem<T> | 'separator';

export interface MenuProps<T extends string = string> {
  open: boolean;
  onClose: () => void;
  /** The control that opened it. Focus moves into the menu once it is on screen and returns here on close. */
  anchor: RefObject<HTMLElement | null>;
  /**
   * What the menu is placed against, when that is not the anchor itself: the
   * player's whole control bar, so the menu opens above the bar rather than
   * over it. Focus still returns to `anchor`.
   */
  placeAgainst?: RefObject<HTMLElement | null>;
  items: ReadonlyArray<MenuEntry<T>>;
  /** Called with the chosen value and the anchor element; the menu then closes. */
  onSelect: (value: T, anchor: HTMLElement | null) => void;
  /** Accessible name. */
  label: string;
  side?: Side;
  align?: Align;
  /** Translucent material: only inside the player. */
  glass?: boolean;
  className?: string;
}

const ITEM = '[role^="menuitem"]:not(:disabled)';

/**
 * A list of actions or choices anchored to the control that opened it: sort
 * order, per-item actions, the player's subtitle, speed and stream pickers.
 * Opening it puts the focus on the chosen item (else the first). Arrow keys,
 * Home and End move, Enter or Space chooses, Escape, Tab or a press outside
 * closes, and the focus goes back to the control that opened it.
 */
export function Menu<T extends string = string>({
  open,
  onClose,
  anchor,
  placeAgainst,
  items,
  onSelect,
  label,
  side = 'bottom',
  align = 'start',
  glass,
  className,
}: MenuProps<T>) {
  const { ref, style, placed } = useAnchored<HTMLDivElement>(
    open,
    () => {
      const against = placeAgainst?.current ?? anchor.current;
      return against ? rectOf(against) : null;
    },
    { side, align, gap: 6 },
  );
  useDismiss(open, onClose, [anchor, ref]);
  useFloatingFocus(open, placed, ref, anchor, (surface) => {
    const all = [...surface.querySelectorAll<HTMLElement>(ITEM)];
    return all.find((el) => el.getAttribute('aria-checked') === 'true') ?? all[0];
  });

  if (!open) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEM)];
    const at = all.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (at + 1) % all.length;
    else if (event.key === 'ArrowUp') next = at <= 0 ? all.length - 1 : at - 1;
    else if (event.key === 'Home' || event.key === 'PageUp') next = 0;
    else if (event.key === 'End' || event.key === 'PageDown') next = all.length - 1;
    else if (event.key === 'Tab') {
      event.preventDefault();
      onClose();
      return;
    }
    if (next === null || all.length === 0) return;
    event.preventDefault();
    all[next]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      style={style}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className={cx(styles.popover, styles.menu, glass && styles.glass, className)}
      onKeyDown={onKeyDown}
    >
      {items.map((item, i) =>
        item === 'separator' ? (
          <div key={`separator-${i}`} role="separator" className={styles.separator} />
        ) : (
          <button
            key={item.value}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.checked}
            disabled={item.disabled}
            tabIndex={-1}
            className={styles.item}
            onClick={() => {
              const opener = anchor.current;
              opener?.focus({ preventScroll: true });
              onClose();
              onSelect(item.value, opener);
            }}
          >
            {item.icon && <span className={styles.itemIcon}>{renderIcon(item.icon, 16)}</span>}
            <span className={styles.itemLabel}>{item.label}</span>
            {item.detail && <span className={cx(styles.itemDetail, 'num')}>{item.detail}</span>}
            {item.checked !== undefined && (
              <span className={styles.itemCheck}>{item.checked && <Icon name="check" size={16} />}</span>
            )}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

export interface MenuButtonProps<T extends string = string> extends Pick<
  MenuProps<T>,
  'items' | 'onSelect' | 'side' | 'align' | 'glass' | 'placeAgainst'
> {
  /**
   * Accessible name of the trigger and of the menu; also the tooltip of an
   * icon trigger. With `text`, the name of the setting: the trigger is
   * announced as "label：text".
   */
  label: string;
  /** Icon trigger (default `more`). */
  icon?: IconSource;
  /** Gives the trigger a visible label and a chevron: a quiet `Button` instead of an `IconButton`. */
  text?: string;
  variant?: IconButtonProps['variant'];
  size?: IconButtonProps['size'];
  /** Tooltip side of an icon trigger, or `false` for none. Default `bottom`. */
  tooltip?: IconButtonProps['tooltip'];
  disabled?: boolean;
  /** Told when the menu opens and closes (the player holds its controls up meanwhile). */
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/**
 * A button that opens a `Menu`: the usual way to use one, including the
 * "more" button at the end of a row. The trigger stays the same element
 * while the menu is open, so the focus can come back to it. ArrowDown or
 * ArrowUp on the trigger opens the menu too.
 */
export function MenuButton<T extends string = string>({
  label,
  icon,
  text,
  variant = 'plain',
  size = 'md',
  tooltip = 'bottom',
  disabled,
  onOpenChange,
  className,
  ...menu
}: MenuButtonProps<T>) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpenState] = useState(false);
  const notify = useRef(onOpenChange);
  notify.current = onOpenChange;
  const setOpen = (next: boolean) => {
    setOpenState(next);
    notify.current?.(next);
  };
  const shared = {
    ref: anchor,
    disabled,
    className,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    onClick: () => setOpen(!open),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        setOpen(true);
      }
    },
  };
  return (
    <>
      {text !== undefined ? (
        <Button
          {...shared}
          icon={icon}
          aria-label={label === text ? undefined : t('control.value', { label, value: text })}
          trailingIcon="chevronDown"
        >
          {text}
        </Button>
      ) : (
        <IconButton {...shared} icon={icon ?? 'more'} label={label} variant={variant} size={size} tooltip={tooltip} />
      )}
      <Menu {...menu} label={label} open={open} onClose={() => setOpen(false)} anchor={anchor} />
    </>
  );
}
