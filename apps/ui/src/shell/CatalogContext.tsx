import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useApi } from '../data/ApiContext';
import type { Capabilities, ContentKind } from '../data/types';
import { useAsync } from '../lib/hooks';
import { usePreference } from '../state/UserStoreContext';
import { NO_CAPABILITIES, readCapabilities } from './capabilities';

interface CatalogValue {
  /** Content kinds on offer. Empty until the catalogue has answered. */
  readonly kinds: readonly ContentKind[];
  readonly client: 'computer' | 'device';
  readonly capabilities: Capabilities;
  readonly ready: boolean;
}

const CatalogContext = createContext<CatalogValue | null>(null);
const FALLBACK: readonly ContentKind[] = ['live-action'];

/**
 * Asks the Api once what this installation offers. If it cannot say, the app
 * runs as live action only, as a device, with none of the capabilities.
 */
export function CatalogProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const catalog = useAsync(() => api.getCatalog(), [api]);
  const value = useMemo<CatalogValue>(() => {
    if (catalog.status === 'loading') {
      return { kinds: [], client: 'device', capabilities: NO_CAPABILITIES, ready: false };
    }
    const kinds = catalog.status === 'ready' && catalog.data.kinds.length > 0 ? catalog.data.kinds : FALLBACK;
    // A catalogue that cannot say who is asking grants the least: a device, and nothing a later milestone brings.
    const client = catalog.status === 'ready' ? catalog.data.client : 'device';
    const capabilities = catalog.status === 'ready' ? readCapabilities(catalog.data.capabilities) : NO_CAPABILITIES;
    return { kinds, client, capabilities, ready: true };
  }, [catalog.status, catalog.data]);
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}

/**
 * What this build of the backend can do (`Catalog.capabilities`). A feature
 * whose capability is false is left out of view, never simulated: Phone
 * without `phoneAccess`, the subtitle library without `subtitles`, the
 * verification window without `verificationWindow`, browser-mode plugins
 * without `browserSources`. Nothing is granted before the catalogue answers.
 */
export function useCapabilities(): Capabilities {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error('useCapabilities must be used inside <CatalogProvider>.');
  return catalog.capabilities;
}

export interface ContentKindState {
  /**
   * The content kind in effect: the one the user selected if the catalogue
   * offers it, otherwise the first kind on offer. Never a kind that is not
   * offered, so a stale preference cannot leave a screen empty.
   */
  readonly kind: ContentKind;
  /** Kinds on offer. Fewer than two: there is nothing to switch. */
  readonly kinds: readonly ContentKind[];
  setKind(kind: ContentKind): void;
  /** False until the catalogue has answered; screens are not rendered before that. */
  readonly ready: boolean;
}

/**
 * The content kind every screen works in. Read it here and nowhere else:
 * `preferences.contentKind` is only the last selection and may name a kind
 * this installation does not offer.
 */
export function useContentKind(): ContentKindState {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error('useContentKind must be used inside <CatalogProvider>.');
  const [selected, setKind] = usePreference('contentKind');
  const kind = catalog.kinds.includes(selected) ? selected : (catalog.kinds[0] ?? 'live-action');
  return { kind, kinds: catalog.kinds, setKind, ready: catalog.ready };
}

/**
 * Whether this client is the computer the app runs on, as the backend says
 * (`Catalog.client`). Only the computer sets the app up: phone access,
 * opening a source's verification window. Never decide this by screen size
 * or by `desktopShell()`: a browser on the computer is the computer too, and
 * a wide tablet is not.
 */
export function useIsComputer(): boolean {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error('useIsComputer must be used inside <CatalogProvider>.');
  return catalog.client === 'computer';
}
