import { useApi } from '../data/ApiContext';
import type { TitleDetail, TitleRequest } from '../data/types';
import { useAsync, type AsyncState } from '../lib/hooks';
import { useUserStore } from './UserStoreContext';

/**
 * A title by an id (`null` while there is none to ask for). The `Api` may
 * answer under another id than the one asked (a code as typed, an id that was
 * superseded): what the profile keeps under the asked id then moves to the
 * title's own (`UserStore.rekeyTitle`). It moves here, where the answer
 * arrives: only there is it certain which id it was asked by. What a screen
 * holds may still be the answer for the title before.
 */
export function useTitle(
  id: string | null,
  hidden?: TitleRequest['hidden'],
): AsyncState<TitleDetail | null> & { reload: () => void } {
  const api = useApi();
  const store = useUserStore();
  return useAsync(async () => {
    if (id === null) return null;
    const title = await api.getTitle(id, hidden && { hidden });
    if (title && title.id !== id) store.rekeyTitle(id, title.id);
    return title;
  }, [api, store, id, hidden]);
}
