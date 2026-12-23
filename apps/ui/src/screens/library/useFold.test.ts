import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { useFold } from './useFold';

/* There is no page here. A component that draws nothing runs all the same once React finds the little it looks at. */
const quiet = { addEventListener() {}, removeEventListener() {} };
const page = { ...quiet, nodeType: 9, activeElement: null };
let phone = false;
beforeAll(() => {
  const matchMedia = () => ({ ...quiet, matches: phone });
  vi.stubGlobal('window', { ...quiet, document: page, HTMLIFrameElement: class {}, matchMedia });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterAll(() => void vi.unstubAllGlobals());

/** A list of `length` lines: what it shows, and its button. */
async function list(name: string, length: number) {
  const items = Array.from({ length }, (_, i) => i);
  let fold!: ReturnType<typeof useFold<number>>;
  const List = () => {
    fold = useFold(name, items, (n) => `All ${n}`);
    return null;
  };
  const root = { ...quiet, nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: page };
  await act(async () => createRoot(root as unknown as Element).render(createElement(List)));
  const button = () => fold.button as ReactElement<{ children: string; onClick: () => void }> | null;
  return {
    shown: () => fold.shown.length,
    label: () => button()?.props.children,
    press: () => act(async () => button()?.props.onClick()),
  };
}

it('shows the first rows of a long list, and all of it once asked', async () => {
  const saved = await list('saved', 300);
  expect([saved.shown(), saved.label()]).toEqual([8, 'All 300']);
  await saved.press();
  expect(saved.shown()).toBe(300);
  // Back finds it as it was left.
  expect((await list('saved', 300)).shown()).toBe(300);
  await saved.press();
  expect(saved.shown()).toBe(8);
});

it('has no button while everything fits', async () => {
  const short = await list('short', 8);
  expect([short.shown(), short.label()]).toEqual([8, undefined]);
  phone = true;
  const compact = await list('compact', 8);
  expect([compact.shown(), compact.label()]).toEqual([6, 'All 8']);
});
