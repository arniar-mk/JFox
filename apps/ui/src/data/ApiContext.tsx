import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { ApiMode } from '../lib/apiMode';
import { useAsync, type AsyncState } from '../lib/hooks';
import type { Api } from './api';
import type { ApiTopic } from './types';

const ApiContext = createContext<Api | null>(null);
const ApiModeContext = createContext<ApiMode>('mock');

/** `mode`: which kind of `Api` this is, as main.tsx chose it. */
export function ApiProvider({ api, mode, children }: { api: Api; mode: ApiMode; children: ReactNode }) {
  return (
    <ApiContext.Provider value={api}>
      <ApiModeContext.Provider value={mode}>{children}</ApiModeContext.Provider>
    </ApiContext.Provider>
  );
}

/**
 * Which kind of `Api` the app runs on: `http` (the backend), `demo` (the
 * demo data in the app's window) or `mock`. Only the sidebar's demo marker
 * reads it; a screen asks the `Api` what it can do (`useCapabilities()`).
 */
export function useApiMode(): ApiMode {
  return useContext(ApiModeContext);
}

/** The `Api` in use. Components never construct or import an implementation. */
export function useApi(): Api {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi must be used inside <ApiProvider>.');
  return api;
}

/**
 * Loads something that also changes on its own (a pairing request, a sync, a
 * source's health) and loads it again whenever the topic changes:
 * `useWatched('phone-access', (api) => api.getPhoneAccess(), [])`.
 */
export function useWatched<T>(
  topic: ApiTopic,
  run: (api: Api) => Promise<T>,
  deps: readonly unknown[],
): AsyncState<T> & { reload: () => void } {
  const api = useApi();
  // The caller's deps say when to load again; `run` itself is a new function on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useAsync(() => run(api), [api, ...deps]);
  const { reload } = state;
  useEffect(() => api.watch(topic, reload), [api, topic, reload]);
  return state;
}
