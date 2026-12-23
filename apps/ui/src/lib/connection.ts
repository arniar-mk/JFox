/*
 * The line between this page and the computer, as far as the page can tell.
 * On the computer it is always there. A phone cuts it whenever the page is
 * put away, and needs a moment to be on the Wi-Fi again when it comes back:
 * what fails in that time is not broken, only early. The event stream
 * (lib/browserBackend.ts) says when the line is up; whatever failed without
 * it tries again then, by itself.
 */

/** After coming back a failure is put down to the line for this long, even while it seems to be up. */
export const SETTLE_MS = 10_000;
/** Tried again this long after such a failure. */
export const AGAIN_MS = 1000;

export class Connection {
  private readonly listeners = new Set<() => void>();
  private readonly unansweredListeners = new Set<() => void>();
  private up = true;
  private backAt = -Infinity;
  private opened = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** The page is used again after it was put away. */
  returned(): void {
    this.backAt = this.now();
  }

  lost(): void {
    this.up = false;
    for (const listener of [...this.listeners]) listener();
  }

  /** The computer answers (again). */
  open(): void {
    this.up = true;
    this.opened += 1;
    for (const listener of [...this.listeners]) listener();
  }

  /** The computer gives no answer, though the line may still seem to be up. */
  unanswered(): void {
    for (const listener of [...this.unansweredListeners]) listener();
  }

  /** Whether the computer can be reached. */
  get reachable(): boolean {
    return this.up;
  }

  /** How often the line came up so far: a request that failed while it did may simply be made again. */
  get count(): number {
    return this.opened;
  }

  /** What fails now failed for want of the line. */
  get unsettled(): boolean {
    return !this.up || this.now() - this.backAt < SETTLE_MS;
  }

  /** Calls `listener` each time the line comes up or is lost. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Calls `listener` each time the line comes up. */
  onOpen(listener: () => void): () => void {
    return this.subscribe(() => this.up && listener());
  }

  /** Calls `listener` each time the computer gives no answer. */
  onUnanswered(listener: () => void): () => void {
    this.unansweredListeners.add(listener);
    return () => this.unansweredListeners.delete(listener);
  }

  /** Calls `retry` once: when the line comes up, or in a moment when it seems to be up already. */
  whenSettled(retry: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stop = () => {};
    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      stop();
    };
    const once = () => {
      cancel();
      retry();
    };
    if (this.up) timer = setTimeout(once, AGAIN_MS);
    else stop = this.onOpen(once);
    return cancel;
  }
}

/** This page's line. */
export const connection = new Connection();

/**
 * Tells when the page is used again: shown after it was hidden (`awayMs` says
 * for how long), taken from the browser's memory, or back on a network.
 */
export function watchReturn(listener: (awayMs: number) => void): () => void {
  let hiddenAt = document.hidden ? Date.now() : null;
  const onVisibility = () => {
    if (document.hidden) {
      hiddenAt = Date.now();
    } else if (hiddenAt !== null) {
      const away = Date.now() - hiddenAt;
      hiddenAt = null;
      listener(away);
    }
  };
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) listener(Infinity);
  };
  const onOnline = () => listener(Infinity);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pageshow', onShow);
  window.addEventListener('online', onOnline);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pageshow', onShow);
    window.removeEventListener('online', onOnline);
  };
}

/**
 * Tells when the page has been put away: hidden for `afterMs`, or gone into
 * the browser's memory, where nothing runs any more.
 */
export function watchAway(listener: () => void, afterMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onVisibility = () => {
    clearTimeout(timer);
    if (document.hidden) timer = setTimeout(listener, afterMs);
  };
  onVisibility();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', listener);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', listener);
  };
}
