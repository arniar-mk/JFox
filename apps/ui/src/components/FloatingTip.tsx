import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Side } from '../lib/anchor';
import { cx } from '../lib/cx';
import { useAnchored } from '../lib/floating';
import styles from './Floating.module.css';

export interface FloatingTipProps {
  /** The point it hangs from, in viewport coordinates (`clientX`, a rect's `top`). */
  x: number;
  y: number;
  /** Default `top`. Flips when there is no room. */
  side?: Side;
  /** `card`: room for a line or two (the dialogue under the pointer). Default: a one-line label. */
  variant?: 'label' | 'card';
  children: ReactNode;
  className?: string;
}

/**
 * A tip that follows a point: the time and the line under the pointer on the
 * seek bar. It is drawn above everything, is never clipped by a scrolling
 * container and takes no pointer events. Decorative: say the same thing in
 * the control's `aria-valuetext`.
 */
export function FloatingTip({ x, y, side = 'top', variant = 'label', children, className }: FloatingTipProps) {
  const { ref, style } = useAnchored<HTMLDivElement>(true, () => ({ left: x, top: y, width: 0, height: 0 }), {
    side,
    gap: 10,
  });
  return createPortal(
    <div
      ref={ref}
      style={style}
      className={cx(styles.tip, variant === 'card' && styles.card, className)}
      aria-hidden="true"
    >
      {children}
    </div>,
    document.body,
  );
}
