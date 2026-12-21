/* Where a floating surface (menu, popover, tooltip) goes relative to what opened it. Pure. */

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface PlaceOptions {
  /** Preferred side of the anchor. Default `bottom`. */
  readonly side?: Side;
  /** Along the anchor's edge. Default `center`. */
  readonly align?: Align;
  /** Distance from the anchor, px. Default 8. */
  readonly gap?: number;
  /** Distance kept from the viewport's edges, px. Default 8. */
  readonly margin?: number;
}

export interface Placement {
  readonly left: number;
  readonly top: number;
  /** The side actually used: the preferred one flips when it does not fit. */
  readonly side: Side;
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/**
 * Positions a surface of `size` next to `anchor` inside `viewport`
 * (coordinates relative to the viewport). The preferred side flips to the
 * opposite one when there is more room there, and the result is clamped so
 * the surface never leaves the viewport.
 */
export function placeAnchored(
  anchor: Box,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  options: PlaceOptions = {},
): Placement {
  const gap = options.gap ?? 8;
  const margin = options.margin ?? 8;
  const align = options.align ?? 'center';
  let side = options.side ?? 'bottom';

  const room = (s: Side): number => {
    if (s === 'top') return anchor.top - gap - margin;
    if (s === 'bottom') return viewport.height - (anchor.top + anchor.height) - gap - margin;
    if (s === 'left') return anchor.left - gap - margin;
    return viewport.width - (anchor.left + anchor.width) - gap - margin;
  };
  const needed = side === 'top' || side === 'bottom' ? size.height : size.width;
  if (room(side) < needed && room(OPPOSITE[side]) > room(side)) side = OPPOSITE[side];

  const along = (start: number, length: number, own: number): number => {
    if (align === 'start') return start;
    if (align === 'end') return start + length - own;
    return start + (length - own) / 2;
  };

  let left: number;
  let top: number;
  if (side === 'top' || side === 'bottom') {
    left = along(anchor.left, anchor.width, size.width);
    top = side === 'top' ? anchor.top - gap - size.height : anchor.top + anchor.height + gap;
  } else {
    top = along(anchor.top, anchor.height, size.height);
    left = side === 'left' ? anchor.left - gap - size.width : anchor.left + anchor.width + gap;
  }

  const clamp = (value: number, max: number) => Math.round(Math.max(margin, Math.min(value, max - margin)));
  return { left: clamp(left, viewport.width - size.width), top: clamp(top, viewport.height - size.height), side };
}
