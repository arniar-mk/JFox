import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { Preferences, UserState, UserStore } from './userStore';

const UserStoreContext = createContext<UserStore | null>(null);

export function UserStoreProvider({ store, children }: { store: UserStore; children: ReactNode }) {
  return <UserStoreContext.Provider value={store}>{children}</UserStoreContext.Provider>;
}

/** The store itself, for calling actions. */
export function useUserStore(): UserStore {
  const store = useContext(UserStoreContext);
  if (!store) throw new Error('useUserStore must be used inside <UserStoreProvider>.');
  return store;
}

/** The current state. Combine with the selectors in `userStore.ts`. */
export function useUserState(): UserState {
  const store = useUserStore();
  return useSyncExternalStore(store.subscribe, store.getState);
}

/** One preference and its setter. */
export function usePreference<K extends keyof Preferences>(key: K): [Preferences[K], (value: Preferences[K]) => void] {
  const store = useUserStore();
  const value = useUserState().preferences[key];
  return [value, (next) => store.setPreference(key, next)];
}

/**
 * The `Api` answered a title under another id than the one asked (a code as
 * typed, an id that was superseded): what the profile keeps under the asked
 * id moves to the answered one (`UserStore.rekeyTitle`), once.
 */
export function useCanonicalTitle(asked: string, answered: string | null): void {
  const store = useUserStore();
  useEffect(() => {
    if (answered !== null && answered !== asked) store.rekeyTitle(asked, answered);
  }, [store, asked, answered]);
}
