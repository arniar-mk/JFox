const FOCUSABLE = 'a[href], button:not(:disabled)';

/**
 * Call just before an item of a list is removed by one of its own controls.
 * The control goes with the item, and keyboard focus with the control: once
 * the list has been drawn again, focus is put on the item that took its
 * place (else the one before it, else `fallback`), so the next Tab starts
 * from there and not from the top of the page. Does nothing when focus has
 * found a home by itself.
 */
export function keepFocusNear(item: Element | null, fallback?: () => HTMLElement | null | undefined): void {
  const next = item?.nextElementSibling ?? null;
  const previous = item?.previousElementSibling ?? null;
  // In the next task: by then the list has been drawn again, and a menu the control sat in has closed.
  window.setTimeout(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const neighbour = [next, previous].find((element) => element?.isConnected);
    const target = neighbour?.querySelector<HTMLElement>(FOCUSABLE) ?? fallback?.() ?? null;
    target?.focus({ preventScroll: true });
  }, 0);
}
