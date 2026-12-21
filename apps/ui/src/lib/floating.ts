import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { placeAnchored, type Box, type PlaceOptions, type Placement } from './anchor';

export function rectOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

export interface Anchored<T extends HTMLElement> {
  ref: RefObject<T | null>;
  style: CSSProperties;
  /** The side actually used, once placed. */
  side: Placement['side'] | null;
  /** Measured and on screen. Focus can move into the surface from now on. */
  placed: boolean;
}

/**
 * Keeps a fixed-position surface next to an anchor while `open`: measured
 * after it mounts, again on resize and on any scroll. Until measured it is
 * transparent and ignores the pointer, so it never flashes in the corner; it
 * is not `visibility: hidden`, so it can already take focus.
 */
export function useAnchored<T extends HTMLElement>(
  open: boolean,
  getAnchor: () => Box | null,
  options: PlaceOptions = {},
): Anchored<T> {
  const ref = useRef<T | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const latest = useRef({ getAnchor, options });
  latest.current = { getAnchor, options };

  const update = useCallback(() => {
    const element = ref.current;
    const anchor = latest.current.getAnchor();
    if (!element || !anchor) return;
    const next = placeAnchored(
      anchor,
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      latest.current.options,
    );
    setPlacement((current) =>
      current && current.left === next.left && current.top === next.top && current.side === next.side ? current : next,
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, update]);

  // Measured again after every render: the surface may have changed size, the anchor may have moved.
  useLayoutEffect(() => {
    if (open) update();
  });

  return {
    ref,
    side: placement?.side ?? null,
    placed: placement !== null,
    style: placement
      ? { position: 'fixed', left: placement.left, top: placement.top }
      : { position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none' },
  };
}

/** What can take focus with Tab inside a surface. */
export const TABBABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Elements under `root` that Tab would reach, in document order: enabled,
 * rendered, not inert, not taken out of the order with `tabindex="-1"` (the
 * options of a roving group, `Segmented`, that are not the current one); of
 * a group of radio buttons only the checked one.
 */
export function tabbablesIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((element) => {
    if (element.tabIndex < 0) return false;
    if (element.getClientRects().length === 0 || element.closest('[inert]')) return false;
    if (element instanceof HTMLInputElement && element.type === 'radio' && !element.checked && element.name) {
      const group = element.form?.elements.namedItem(element.name) ?? null;
      const radios = group instanceof RadioNodeList ? [...group] : [...root.querySelectorAll(`input[type="radio"]`)];
      return !radios.some((radio) => radio instanceof HTMLInputElement && radio.name === element.name && radio.checked);
    }
    return true;
  });
}

/**
 * Where focus lands when a small surface opens: the chosen option of a group
 * of radios when it holds one (a setting opens on its current value), else
 * the first control Tab would reach.
 */
export function initialFocusIn(surface: HTMLElement): HTMLElement | undefined {
  const tabbable = tabbablesIn(surface);
  const checked = surface.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
  if (checked && checked.getClientRects().length > 0 && !checked.matches(':disabled')) return checked;
  return tabbable[0];
}

/**
 * Focus for a surface that floats next to the control that opened it (a
 * menu, a popover). It moves in as soon as the surface is placed (to what
 * `initial` picks, else the surface itself), before the first paint. When
 * the surface closes while it holds the focus (Escape, a choice, Tab) the
 * focus goes back to `anchor`; when the user put the focus somewhere else
 * (a press on another control) it stays there.
 */
export function useFloatingFocus(
  open: boolean,
  placed: boolean,
  surface: RefObject<HTMLElement | null>,
  anchor: RefObject<HTMLElement | null>,
  initial: (surface: HTMLElement) => HTMLElement | null | undefined,
): void {
  const pick = useRef(initial);
  pick.current = initial;
  // Whether the focus is (or, as the surface goes, was last) inside the surface.
  const holding = useRef(false);

  useLayoutEffect(() => {
    const element = surface.current;
    if (!open || !placed || !element) return;
    const onFocusIn = () => {
      holding.current = true;
    };
    // A focus that goes nowhere (the surface is being removed, the window lost focus) still counts as inside.
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && !element.contains(next)) holding.current = false;
    };
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('focusout', onFocusOut);
    if (!element.contains(document.activeElement)) (pick.current(element) ?? element).focus({ preventScroll: true });
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('focusout', onFocusOut);
    };
  }, [open, placed, surface]);

  useLayoutEffect(() => {
    if (open || !holding.current) return;
    holding.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected)
      anchor.current?.focus({ preventScroll: true });
  }, [open, anchor]);
}
