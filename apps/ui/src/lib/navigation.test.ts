import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

/* There is no page here: an address, a history and a `hashchange` that comes when it is let. */
const quiet = { addEventListener() {}, removeEventListener() {} };
const page = { ...quiet, nodeType: 9, activeElement: null, hidden: false };
const location = { hash: '#/play/JFX-204', pathname: '/', search: '' };
const history = { state: null as unknown, length: 1, replaceState: (state: unknown) => void (history.state = state) };
const listeners = new Set<() => void>();
/** As a browser does it: React draws after each listener. */
const hashChanged = async () => {
  for (const listener of [...listeners]) await act(async () => listener());
};
const root = () =>
  createRoot({ ...quiet, nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: page } as unknown as Element);

beforeAll(() => {
  const on = (type: string, listener: () => void) => type === 'hashchange' && listeners.add(listener);
  const off = (_: string, listener: () => void) => listeners.delete(listener);
  const sessionStorage = { getItem: () => null, setItem() {} };
  const rest = { scrollX: 0, scrollY: 0, document: page, HTMLIFrameElement: class {} };
  vi.stubGlobal('window', {
    ...rest,
    location,
    history,
    sessionStorage,
    addEventListener: on,
    removeEventListener: off,
  });
  vi.stubGlobal('document', { ...page, querySelectorAll: () => [] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterAll(() => void vi.unstubAllGlobals());

it('keeps a screen’s route until the page has moved on, though the address is ahead', async () => {
  const { useRoute } = await import('./navigation');
  const seen: unknown[] = [];
  const Screen = ({ news }: { news: number }) => {
    const { name, params } = useRoute();
    seen.push([news, name, params.id]);
    return null;
  };
  const app = root();
  const draw = (news: number) => act(async () => app.render(createElement(Screen, { news })));
  await draw(1);
  location.hash = '#/library';
  // An answer arrives before the browser says that the address has changed.
  await draw(2);
  expect(seen).toEqual([
    [1, 'play', 'JFX-204'],
    [2, 'play', 'JFX-204'],
  ]);
  await hashChanged();
  expect(seen.at(-1)).toEqual([2, 'library', undefined]);
});

it('never draws a screen for the route of the next one', async () => {
  const { useRoute } = await import('./navigation');
  location.hash = '#/play/JFX-204';
  await hashChanged();
  const seen: unknown[] = [];
  const Screen = () => {
    seen.push(useRoute().name);
    return null;
  };
  // Both open at the same time, as when the app is opened on the player: the screen then listens first.
  const Frame = () => (useRoute().name === 'play' ? createElement(Screen) : null);
  await act(async () => root().render(createElement(Frame)));
  location.hash = '#/library';
  await hashChanged();
  expect(seen).toEqual(['play']);
});

it('has a way back from every page but the one the app opened on, if that is Home', async () => {
  let back: boolean | null = null;
  const openOn = async (hash: string) => {
    vi.resetModules();
    listeners.clear();
    location.hash = hash;
    history.state = null;
    const { useCanGoBack } = await import('./navigation');
    const Bar = () => {
      back = useCanGoBack();
      return null;
    };
    await act(async () => root().render(createElement(Bar)));
    // What opening the app leaves for a moment later.
    await new Promise((done) => setTimeout(done));
  };
  /** The browser shows another entry; a link's is a new one, which knows nothing yet. */
  const show = async (hash: string, state: unknown = null) => {
    location.hash = hash;
    history.state = state;
    await hashChanged();
  };

  await openOn('#/');
  expect(back).toBe(false);
  const first = history.state;
  await show('#/title/JFX-204');
  expect(back).toBe(true);
  const title = history.state;
  // Home again, by its name in the sidebar: one step further, not the first one.
  await show('#/');
  expect(back).toBe(true);
  await show('#/title/JFX-204', title);
  await show('#/', first);
  expect(back).toBe(false);
  // Opened on a title, from a link: Home is behind it.
  await openOn('#/title/JFX-204');
  expect(back).toBe(true);
});
