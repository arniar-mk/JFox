/*
 * What lies on top of a page: a sheet, a menu, a dialog. Back closes the
 * topmost one and the page stays as it is. For that each layer has an entry
 * of its own in the history, added while the tap that opened it is handled:
 * browsers pass over an entry that came without one. A layer closed in any
 * other way takes its entry along.
 */

/** What layers need of the browser's history (lib/navigation.tsx). */
export interface LayerHistory {
  /** How many layers' entries the current entry stands above its page's own. */
  above(): number;
  /** Whether the app has shown a page before this one. */
  earlier(): boolean;
  /** Adds the entry of one more layer. */
  push(): void;
  /** Goes back. That takes a moment; `Layers.landed` is called when it is done. */
  back(steps: number): void;
}

/** A step back that has not arrived after this long, ms, is not waited for: it must not hold up the app. */
const STEP_MS = 1000;

export class Layers {
  /** What closes each open layer, the topmost last. */
  private open: (() => void)[] = [];
  /** When the step back that is under way began. */
  private stepped = -Infinity;
  /** What waits for it to arrive. */
  private next: (() => void) | null = null;

  constructor(private readonly history: LayerHistory) {}

  /** A layer has opened. Returns what to call once it is gone. */
  add(close: () => void): () => void {
    this.open.push(close);
    this.settle();
    return () => {
      this.open = this.open.filter((other) => other !== close);
      this.settleSoon();
    };
  }

  /** The window shows another entry. If the viewer went there, the layers that entry does not have close. */
  landed(): void {
    if (!this.stepping()) this.closeTo(this.history.above());
    this.stepped = -Infinity;
    const { next } = this;
    this.next = null;
    next?.();
    this.settleSoon();
  }

  /** Goes to another place. `enter` is told whether to use the entry of a layer for it: Back then leads to the page. */
  go(enter: (over: boolean) => void): void {
    this.whenStill(() => {
      this.closeTo(0);
      enter(this.history.above() > 0);
    });
  }

  /** Goes back from the page itself, past what lies on it: one page, and never out of the app. */
  leave(): void {
    this.whenStill(() => {
      this.closeTo(0);
      // Pressed again before the last step had arrived, this may be the first page by now.
      if (this.history.earlier()) this.step(this.history.above() + 1);
    });
  }

  /** As many entries as there are layers. */
  private settle(): void {
    if (this.stepping()) return;
    const extra = this.history.above() - this.open.length;
    if (extra > 0) this.step(extra);
    else for (let missing = -extra; missing > 0; missing--) this.history.push();
  }

  /** Not at once: what closes a layer may open another or lead somewhere, and that takes over its entry. */
  private settleSoon(): void {
    setTimeout(() => this.settle());
  }

  private closeTo(count: number): void {
    for (const close of this.open.slice(count).reverse()) close();
  }

  private step(steps: number): void {
    this.stepped = Date.now();
    this.history.back(steps);
  }

  private stepping(): boolean {
    return Date.now() - this.stepped < STEP_MS;
  }

  /** While a step back is under way the current entry is not yet the one it leads to. */
  private whenStill(run: () => void): void {
    if (this.stepping()) this.next = run;
    else run();
  }
}
