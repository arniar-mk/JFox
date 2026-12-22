import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { CoverArt } from '../data/types';
import { t } from '../i18n';
import { navigationOwner, type RouteMatch } from '../lib/routes';
import styles from './AppFrame.module.css';
import { Backdrop } from './Backdrop';
import { ShellContext, type ShellApi } from './ShellContext';
import { Sidebar } from './Sidebar';
import { TabBar } from './TabBar';
import { TopBar } from './TopBar';

export interface AppFrameProps {
  route: RouteMatch;
  /** No sidebar, top bar, tab bar or backdrop: the screen owns the whole viewport. */
  immersive?: boolean;
  children: ReactNode;
}

/** The app's frame: backdrop, sidebar (or tab bar), top bar and the screen. */
export function AppFrame({ route, immersive, children }: AppFrameProps) {
  const [backdrop, setBackdrop] = useState<CoverArt | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const shell = useMemo<ShellApi>(() => ({ setBackdrop, actionsSlot }), [actionsSlot]);
  const current = navigationOwner(route.name);

  // Things outside the frame (toasts) need to know there is no sidebar or tab bar.
  useLayoutEffect(() => {
    if (immersive) document.documentElement.dataset.immersive = '';
    else delete document.documentElement.dataset.immersive;
  }, [immersive]);

  if (immersive) {
    return (
      <ShellContext.Provider value={shell}>
        {/* Desktop shell: there is no sidebar or top bar to drag the window by. */}
        <div className="window-handle window-drag" aria-hidden="true" />
        <main key={route.path} className={styles.immersive}>
          {children}
        </main>
      </ShellContext.Provider>
    );
  }

  return (
    <ShellContext.Provider value={shell}>
      <div className={styles.frame}>
        <button type="button" className={styles.skip} onClick={() => document.getElementById('main')?.focus()}>
          {t('nav.skip')}
        </button>
        <Backdrop cover={backdrop} />
        <Sidebar current={current} />
        <div className={styles.column}>
          <TopBar route={route} onActionsSlot={setActionsSlot} />
          {/* A new place fades in; a changed query on the same screen does not. */}
          <main key={route.path} id="main" tabIndex={-1} className={styles.main}>
            {children}
          </main>
        </div>
        <TabBar current={current} />
      </div>
    </ShellContext.Provider>
  );
}
