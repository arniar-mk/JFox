import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from '../../data/api';
import type { Source } from '../../data/types';

/**
 * The current time, for "12 分钟前". It is read again when someone comes back
 * to look (the window gets the focus, the page becomes visible), and the
 * screen never shows a time older than its list (`loadedAt` below): no timer
 * runs for it.
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return now;
}

export type SourceListState =
  | { readonly status: 'loading'; readonly list: null; readonly loadedAt: null }
  | { readonly status: 'ready'; readonly list: readonly Source[]; readonly loadedAt: number }
  | { readonly status: 'error'; readonly list: null; readonly loadedAt: null };

/**
 * The list of sources, read again whenever the `Api` says it may have
 * changed (`watch('sources')`). Unlike `useAsync`, reading it again can be
 * awaited: an action keeps its own state on a row ("正在检查") until the list
 * that shows its result is here, so the row never falls back to the old
 * state in between. A failed re-read keeps the list that is showing.
 * `loadedAt` is when the list was read: what it says about time is never
 * older than that.
 */
export function useSourceList(api: Api): SourceListState & { load: () => Promise<void> } {
  const [state, setState] = useState<SourceListState>({ status: 'loading', list: null, loadedAt: null });
  const started = useRef(0);
  const applied = useRef(0);
  const load = useCallback(async () => {
    const mine = ++started.current;
    try {
      const list = await api.getSources();
      // Answers can arrive out of order: an older one never replaces a newer one.
      if (mine < applied.current) return;
      applied.current = mine;
      setState({ status: 'ready', list, loadedAt: Date.now() });
    } catch {
      if (mine < applied.current) return;
      setState((previous) =>
        previous.status === 'ready' ? previous : { status: 'error', list: null, loadedAt: null },
      );
    }
  }, [api]);
  useEffect(() => {
    void load();
    return api.watch('sources', () => void load());
  }, [api, load]);
  return { ...state, load };
}
