import { useEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Side } from '../lib/anchor';
import { cx } from '../lib/cx';
import { rectOf, useAnchored } from '../lib/floating';
import floating from './Floating.module.css';
import { Kbd } from './Kbd';
import styles from './Tooltip.module.css';

export interface TooltipProps {
  /** Short text. The wrapped control must still carry its own accessible name. */
  label: string;
  /** The key that does the same, shown after the label: `F`, `←`. */
  shortcut?: string;
  /** Where the bubble sits. Default `bottom`. It flips when there is no room. */
  side?: Side;
  /** Shows nothing; the wrapper stays, so the control inside is never remounted. */
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}

const HOVER_DELAY_MS = 500;

/**
 * A hint shown on hover (after a short delay) and on keyboard focus. The
 * bubble is drawn above the page, so it is never clipped by a scrolling
 * container such as a shelf. Not shown for touch, and not while the control
 * it describes has its menu or popover open.
 */
export function Tooltip({ label, shortcut, side = 'bottom', disabled, children, className }: TooltipProps) {
  const wrap = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const { ref, style } = useAnchored<HTMLSpanElement>(open, () => (wrap.current ? rectOf(wrap.current) : null), {
    side,
  });

  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const hide = () => {
    cancel();
    setOpen(false);
  };
  useEffect(() => cancel, []);

  // The control's own surface is open: the hint would only cover it.
  const quiet = () => disabled === true || wrap.current?.querySelector('[aria-expanded="true"]') != null;
  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || quiet()) return;
    cancel();
    timer.current = window.setTimeout(() => {
      if (!quiet()) setOpen(true);
    }, HOVER_DELAY_MS);
  };
  const onFocus = (event: FocusEvent) => {
    if (!quiet() && (event.target as Element).matches(':focus-visible')) setOpen(true);
  };

  return (
    <span
      ref={wrap}
      className={cx(styles.wrap, className)}
      onPointerEnter={onPointerEnter}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={onFocus}
      onBlur={hide}
    >
      {children}
      {open &&
        !disabled &&
        createPortal(
          <span ref={ref} style={style} className={floating.tip} aria-hidden="true">
            {label}
            {shortcut && <Kbd className={styles.key}>{shortcut}</Kbd>}
          </span>,
          document.body,
        )}
    </span>
  );
}
