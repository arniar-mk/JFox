import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Align, Side } from '../lib/anchor';
import { cx } from '../lib/cx';
import { initialFocusIn, rectOf, tabbablesIn, useAnchored, useFloatingFocus } from '../lib/floating';
import { useDismiss } from '../lib/hooks';
import styles from './Floating.module.css';

export interface PopoverProps {
  open: boolean;
  /** Called on Escape, on a press outside and when focus leaves. */
  onClose: () => void;
  /** The control that opened it. Focus moves in once the surface is on screen and returns here on close. */
  anchor: RefObject<HTMLElement | null>;
  /** What the surface is placed against, when that is not the anchor itself (the player's control bar). */
  placeAgainst?: RefObject<HTMLElement | null>;
  /** Accessible name. */
  label: string;
  /** Default `bottom`; flips when there is no room. */
  side?: Side;
  /** Default `start`. */
  align?: Align;
  /** Translucent material: only inside the player, over the picture. Default: an opaque surface. */
  glass?: boolean;
  /** Inner padding. Default true; a list of rows turns it off. */
  padded?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * A small surface anchored to the control that opened it, for a few settings
 * or a short list. Not modal: the page stays live and a press outside closes
 * it. For a choice among options use `Menu`; for a decision use `Dialog`.
 */
export function Popover({
  open,
  onClose,
  anchor,
  placeAgainst,
  label,
  side = 'bottom',
  align = 'start',
  glass,
  padded = true,
  children,
  className,
}: PopoverProps) {
  const { ref, style, placed } = useAnchored<HTMLDivElement>(
    open,
    () => {
      const against = placeAgainst?.current ?? anchor.current;
      return against ? rectOf(against) : null;
    },
    { side, align },
  );
  useDismiss(open, onClose, [anchor, ref]);
  useFloatingFocus(open, placed, ref, anchor, initialFocusIn);

  if (!open) return null;

  /*
   * The surface is drawn at the end of the page, so Tab would otherwise
   * leave it for the end of the document. Tab past the last control goes on
   * to whatever follows the anchor; Shift+Tab before the first goes back to
   * the anchor. Either way the popover closes.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const inside = tabbablesIn(event.currentTarget);
    const first = inside[0] ?? event.currentTarget;
    const last = inside[inside.length - 1] ?? event.currentTarget;
    const active = document.activeElement;
    const opener = anchor.current;
    if (event.shiftKey && (active === first || active === event.currentTarget)) {
      event.preventDefault();
      opener?.focus({ preventScroll: true });
      onClose();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      const page = tabbablesIn(document).filter((element) => !event.currentTarget.contains(element));
      const at = opener ? page.indexOf(opener) : -1;
      (page[at + 1] ?? opener)?.focus({ preventScroll: true });
      onClose();
    }
  };

  return createPortal(
    <div
      ref={ref}
      style={style}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={cx(styles.popover, glass && styles.glass, padded && styles.padded, className)}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && !event.currentTarget.contains(next) && !anchor.current?.contains(next)) onClose();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
