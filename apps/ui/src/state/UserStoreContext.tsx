import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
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
