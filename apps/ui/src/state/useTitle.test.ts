import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Api } from '../data/api';
import { ApiProvider } from '../data/ApiContext';
import type { TitleDetail } from '../data/types';
import { UserStoreProvider, useUserState } from './UserStoreContext';
import { createUserStore, selectContinueWatching, type UserStore } from './userStore';
import { useTitle } from './useTitle';

/* There is no page here. A component that draws nothing runs all the same, effects included, once React finds the little it looks at. */
const page = { nodeType: 9, activeElement: null, addEventListener() {} };
beforeAll(() => {
  vi.stubGlobal('window', { document: page, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterAll(() => void vi.unstubAllGlobals());

const show = (node: ReactNode) =>
  act(async () => {
    const root = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: page, addEventListener() {} };
    createRoot(root as unknown as Element).render(node);
  });

/** Answers after a moment, as the sources do; `own`: the ids that have been superseded. */
const catalogue = (own: Readonly<Record<string, string>> = {}) =>
  ({ getTitle: async (id: string) => ({ id: own[id] ?? id }) as TitleDetail }) as unknown as Api;

const film = (titleId: string) => ({
  kind: 'live-action' as const,
  titleId,
  positionMs: 60_000,
  durationMs: 7_200_000,
});

/** As on Home: it shows the film that was left part-way last. */
function Resume() {
  useTitle(selectContinueWatching(useUserState())?.titleId ?? null);
  return null;
}
const home = (api: Api, store: UserStore) =>
  createElement(ApiProvider, {
    api,
    mode: 'mock',
    children: createElement(UserStoreProvider, { store, children: createElement(Resume) }),
  });

describe('useTitle', () => {
  it('moves what is kept under a superseded id to the title’s own', async () => {
    const store = createUserStore({ storage: null });
    store.recordProgress(film('mock104'));
    await show(home(catalogue({ mock104: 'MOCK-104' }), store));
    expect(store.getState().history).toEqual(['MOCK-104']);
  });

  it('moves nothing when another film is asked for, as when one is watched on the other device', async () => {
    const store = createUserStore({ storage: null });
    store.recordProgress(film('MOCK-104'));
    await show(home(catalogue(), store));

    // What the sync brings: a film saved and watched on the phone.
    const phone = createUserStore({ storage: null, initial: store.getState() });
    phone.toggleFavourite({ id: 'MOCK-102', kind: 'live-action' });
    phone.recordProgress(film('MOCK-102'));
    await act(async () => store.adopt(phone.getState()));

    expect(store.getState()).toEqual(phone.getState());
  });
});
