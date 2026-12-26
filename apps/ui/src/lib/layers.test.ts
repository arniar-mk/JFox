import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Layers } from './layers';

/** A browser's history: going back or forward takes a moment, everything else is done at once. */
class Browser {
  entries = [{ place: 'home', layer: 0 }];
  at = 0;
  /** Somebody went back from the app's first page: the browser shows what was before the app. */
  gone = false;
  readonly layers = new Layers({
    above: () => this.entry.layer,
    earlier: () => this.at > this.entry.layer,
    push: () => this.add({ place: this.entry.place, layer: this.entry.layer + 1 }),
    back: (steps) => this.travel(-steps),
  });

  get entry() {
    return this.entries[this.at]!;
  }

  private add(entry: { place: string; layer: number }) {
    this.entries = [...this.entries.slice(0, this.at + 1), entry];
    this.at += 1;
  }

  private travel(delta: number) {
    setTimeout(() => {
      if (this.at + delta < 0) this.gone = true;
      if (!this.entries[this.at + delta]) return;
      this.at += delta;
      this.layers.landed();
    }, 10);
  }

  back = () => this.travel(-1);
  forward = () => this.travel(1);

  /** A link, or the app going somewhere. */
  go = (place: string) =>
    this.layers.go((over) => {
      if (over) this.entries = [...this.entries.slice(0, this.at), { place, layer: 0 }];
      else this.add({ place, layer: 0 });
    });

  /** The places in the history up to the current entry, a layer's with a plus for each step above its page. */
  get trail() {
    return this.entries.slice(0, this.at + 1).map(({ place, layer }) => place + '+'.repeat(layer));
  }
}

let browser: Browser;
let shown: string[];

/** Opens a layer as a component does: closing it takes it off the screen, and then it is gone. */
function open(name: string) {
  shown.push(name);
  let gone: (() => void) | null = browser.layers.add(() => close());
  const close = () => {
    shown = shown.filter((other) => other !== name);
    gone?.();
    gone = null;
  };
  return close;
}

const settle = () => vi.runAllTimers();

beforeEach(() => {
  vi.useFakeTimers();
  browser = new Browser();
  shown = [];
  browser.go('find');
  settle();
});
afterEach(() => vi.useRealTimers());

describe('Back', () => {
  it('closes the layer and stays on the page', () => {
    open('filters');
    expect(browser.trail).toEqual(['home', 'find', 'find+']);
    browser.back();
    settle();
    expect(shown).toEqual([]);
    expect(browser.trail).toEqual(['home', 'find']);
    browser.back();
    settle();
    expect(browser.trail).toEqual(['home']);
  });

  it('closes two layers one at a time', () => {
    open('sheet');
    settle();
    open('dialog');
    settle();
    browser.back();
    settle();
    expect(shown).toEqual(['sheet']);
    browser.back();
    settle();
    expect(shown).toEqual([]);
    expect(browser.trail).toEqual(['home', 'find']);
  });

  it('closes each of them once when it is pressed twice in a row', () => {
    open('sheet');
    open('dialog');
    browser.back();
    browser.back();
    settle();
    expect(shown).toEqual([]);
    expect(browser.trail).toEqual(['home', 'find']);
  });

  it('leaves its entry to a layer that does not close', () => {
    browser.layers.add(() => undefined);
    browser.back();
    settle();
    expect(browser.trail).toEqual(['home', 'find', 'find+']);
  });
});

describe('a layer closed in another way', () => {
  it('takes its entry along', () => {
    const close = open('filters');
    settle();
    close();
    settle();
    expect(browser.trail).toEqual(['home', 'find']);
    browser.back();
    settle();
    expect(browser.trail).toEqual(['home']);
  });

  it('leaves the one beneath it open', () => {
    open('sheet');
    const close = open('dialog');
    close();
    settle();
    expect(shown).toEqual(['sheet']);
    expect(browser.trail).toEqual(['home', 'find', 'find+']);
  });

  it('hands its entry to the one it opens', () => {
    const close = open('menu');
    settle();
    close();
    open('dialog');
    settle();
    expect(shown).toEqual(['dialog']);
    expect(browser.trail).toEqual(['home', 'find', 'find+']);
  });

  it('does not close one that opens before its entry is gone', () => {
    const close = open('menu');
    settle();
    close();
    vi.advanceTimersByTime(5);
    open('dialog');
    settle();
    expect(shown).toEqual(['dialog']);
    expect(browser.trail).toEqual(['home', 'find', 'find+']);
  });

  it('is not opened again by Forward', () => {
    const close = open('filters');
    settle();
    close();
    settle();
    browser.forward();
    settle();
    expect(shown).toEqual([]);
    expect(browser.trail).toEqual(['home', 'find']);
  });
});

describe('leaving the page from a layer', () => {
  it('gives its entry to the new place, so that Back leads to the page', () => {
    open('more');
    settle();
    browser.go('settings');
    settle();
    expect(shown).toEqual([]);
    expect(browser.trail).toEqual(['home', 'find', 'settings']);
    browser.back();
    settle();
    expect(browser.trail).toEqual(['home', 'find']);
    browser.forward();
    settle();
    expect(browser.trail).toEqual(['home', 'find', 'settings']);
  });

  it('is the same when the layer closed just before', () => {
    const close = open('menu');
    settle();
    close();
    browser.go('title');
    settle();
    expect(browser.trail).toEqual(['home', 'find', 'title']);
  });

  it('waits for the step back that is under way', () => {
    const close = open('menu');
    settle();
    close();
    vi.advanceTimersByTime(5);
    browser.go('title');
    settle();
    expect(browser.trail).toEqual(['home', 'find', 'title']);
  });

  it('comes back to the page when two layers were open', () => {
    open('sheet');
    open('dialog');
    settle();
    browser.go('settings');
    settle();
    expect(shown).toEqual([]);
    browser.back();
    settle();
    expect(browser.trail).toEqual(['home', 'find']);
  });

  it('goes back one page, not two, with the way back on the page', () => {
    browser.go('title');
    settle();
    open('menu');
    settle();
    browser.layers.leave();
    settle();
    expect(shown).toEqual([]);
    expect(browser.trail).toEqual(['home', 'find']);
  });

  it('takes one page for each press, and stays on the first however fast they come', () => {
    browser.layers.leave();
    vi.advanceTimersByTime(5);
    browser.layers.leave();
    settle();
    expect(browser.trail).toEqual(['home']);
    expect(browser.gone).toBe(false);
  });

  it('goes back one page when the layer closed just before', () => {
    browser.go('title');
    settle();
    const close = open('menu');
    settle();
    close();
    browser.layers.leave();
    settle();
    expect(browser.trail).toEqual(['home', 'find']);
  });
});

it('returns to the page after a reload with a layer open', () => {
  open('filters');
  settle();
  const { entries, at } = browser;
  browser = new Browser();
  Object.assign(browser, { entries, at });
  browser.layers.landed();
  settle();
  expect(browser.trail).toEqual(['home', 'find']);
});

it('goes on when a step back never arrives', () => {
  browser.entries = [{ place: 'find', layer: 1 }];
  browser.at = 0;
  browser.layers.landed();
  settle();
  vi.advanceTimersByTime(1000);
  browser.go('title');
  settle();
  expect(browser.entry).toEqual({ place: 'title', layer: 0 });
});
