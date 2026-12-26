import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from './components/Button';
import { EmptyState } from './components/EmptyState';
import { ToastProvider } from './components/Toast';
import { ApiProvider, useApi, useWatched } from './data/ApiContext';
import type { Api } from './data/api';
import { keepNames } from './data/names';
import { useNames } from './data/useNames';
import type { ApiMode } from './lib/apiMode';
import { getLocale, getNameOrder, setLocale, setNameOrder, subscribeLocale, t } from './i18n';
import { currentArrival, useEntry, useRoute } from './lib/navigation';
import { restoreScroll } from './lib/scrollMemory';
import { SCREENS } from './screens';
import { AppFrame } from './shell/AppFrame';
import { CatalogProvider, useContentKind } from './shell/CatalogContext';
import { LockScreen } from './shell/LockScreen';
import { NotFound } from './shell/NotFound';
import { ScreenBoundary } from './shell/ScreenBoundary';
import { UserStoreProvider, useUserState } from './state/UserStoreContext';
import type { UserStore } from './state/userStore';

export interface AppProps {
  api: Api;
  /** Which kind of `Api` that is (lib/apiMode.ts): the sidebar marks the demo. */
  mode: ApiMode;
  store: UserStore;
}

/** The composition root: providers, the lock, then the frame and the screen for the current route. */
export function App({ api, mode, store }: AppProps) {
  return (
    <ApiProvider api={api} mode={mode}>
      <UserStoreProvider store={store}>
        <ToastProvider>
          <LockGate>
            <CatalogProvider>
              <KnownNames>
                <Routes />
              </KnownNames>
            </CatalogProvider>
          </LockGate>
        </ToastProvider>
      </UserStoreProvider>
    </ApiProvider>
  );
}

/**
 * Renders the app only when it is not locked. While the lock's state is
 * unknown, and if it cannot be read, nothing of the app is shown: a privacy
 * feature fails closed.
 */
function LockGate({ children }: { children: ReactNode }) {
  const lock = useWatched('app-lock', (api) => api.getAppLock(), []);
  const locale = useLocale();
  if (lock.status === 'loading') return null;
  if (lock.status === 'error') {
    return (
      <EmptyState
        key={locale}
        icon="lock"
        title={t('state.error')}
        action={
          <Button variant="primary" onClick={lock.reload}>
            {t('action.retry')}
          </Button>
        }
      />
    );
  }
  if (lock.data.locked) return <LockScreen key={locale} status={lock.data} onUnlocked={lock.reload} />;
  return children;
}

/**
 * Keeps what is known about names up to date (data/names.ts), and shows
 * nothing before it has been read: until then somebody followed under two
 * names is two people, and a screen would load once for each answer. That is
 * a moment; where it takes long or cannot be read, the app goes on, and a name
 * is known by its spelling alone.
 */
export function KnownNames({ children }: { children: ReactNode }) {
  const api = useApi();
  const [ready, setReady] = useState(!api.getNames);
  useEffect(() => keepNames(api, () => setReady(true)), [api]);
  return ready ? children : null;
}

/**
 * The interface language and the order of names, as a key: everything below
 * a node keyed on it renders again when either changes.
 */
function useLocale() {
  const { locale: preferred, autoTranslate } = useUserState().preferences;
  const locale = useSyncExternalStore(subscribeLocale, getLocale);
  const names = useSyncExternalStore(subscribeLocale, getNameOrder);
  useEffect(() => setLocale(preferred), [preferred]);
  useEffect(() => setNameOrder(autoTranslate ? 'translated' : 'original'), [autoTranslate]);
  return `${locale}:${names}`;
}

function Routes() {
  const route = useRoute();
  const visit = useEntry();
  const locale = useLocale();
  const { ready } = useContentKind();
  // Everything below shows names: it renders again, where it is, when more is known about them.
  useNames();

  /*
   * A new place starts at the top; Back (and Forward, and a reload) puts the
   * page where the viewer left it, shelves included, as its content arrives.
   * That goes for a search after a search too, which is another visit to the
   * same screen; an address changed in place (a filter, a tab) does not move.
   */
  useLayoutEffect(() => {
    const arrival = currentArrival();
    if (arrival.kind === 'return') return restoreScroll(arrival.place);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [route.path, visit]);

  const entry = route.name ? SCREENS[route.name] : null;
  return (
    <AppFrame key={locale} route={route} immersive={entry?.immersive}>
      {/* A screen that throws is contained: the frame and the other screens keep working. */}
      <ScreenBoundary resetKey={route.path}>
        {/* Screens wait for the catalogue, so they never load for a content kind that is not on offer. */}
        {!ready ? null : entry ? <entry.Screen key={route.path} /> : <NotFound />}
      </ScreenBoundary>
    </AppFrame>
  );
}
