import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { t } from '../../i18n';
import { currentArrival, useRoute } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { usePreference, useUserState } from '../../state/UserStoreContext';
import { selectFavourites, selectFollows, selectHistory } from '../../state/userStore';
import { Favourites } from './Favourites';
import { Follows } from './Follows';
import { History } from './History';
import { IncognitoNotice } from './IncognitoNotice';
import { groupHistory } from './libraryData';
import styles from './LibraryScreen.module.css';
import { useLibraryTitles } from './useLibraryTitles';

/** The sections, by the name `href.library(tab)` gives them: `#/library?tab=history` opens at that one. */
const SECTIONS = { follows: 'library-follows', favourites: 'library-favourites', history: 'library-history' } as const;

/**
 * Library (#/library): who the user follows, what they saved, what they
 * watched. All of it comes from the user store; the Api only supplies the
 * titles behind the ids.
 */
export default function LibraryScreen() {
  const { query } = useRoute();
  const state = useUserState();
  const { kind } = useContentKind();
  const [incognito] = usePreference('incognito');

  // Everything on the screen belongs to the content kind in view.
  const follows = selectFollows(state, kind);
  const favourites = selectFavourites(state, kind);
  const history = useMemo(() => groupHistory(selectHistory(state, kind)), [state, kind]);

  const titles = useLibraryTitles(
    [...favourites.map((favourite) => favourite.titleId), ...history.map((entry) => entry.titleId)],
    history.filter((entry) => entry.latest.episodeId !== null).map((entry) => entry.titleId),
    kind,
  );

  // A link to one section lands on it, once the page has its height. Back, Forward and a reload
  // come to where the page was left instead (lib/scrollMemory.ts), so only a new arrival does.
  const [arrivedNew] = useState(() => currentArrival().kind === 'new');
  const settled = titles.status !== 'loading';
  const openAt = arrivedNew ? query.tab : undefined;
  useEffect(() => {
    const id = openAt && Object.hasOwn(SECTIONS, openAt) ? SECTIONS[openAt as keyof typeof SECTIONS] : null;
    if (settled && id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [settled, openAt]);

  const firstRun = follows.length + favourites.length + history.length === 0;

  return (
    <Page title={t('library.title')}>
      {firstRun ? (
        <>
          {incognito && <IncognitoNotice />}
          <EmptyState
            icon="library"
            title={t('library.empty.title')}
            action={
              <Button variant="primary" icon="find" href={href.find()}>
                {t('library.empty.action')}
              </Button>
            }
          />
        </>
      ) : (
        <>
          <Follows id={SECTIONS.follows} follows={follows} kind={kind} />
          {titles.status === 'error' ? (
            // The follows need nothing from the catalogue; what is drawn from titles is said to be missing once.
            <EmptyState
              size="section"
              icon="warning"
              title={t('state.error')}
              action={<Button onClick={titles.reload}>{t('action.retry')}</Button>}
              className={styles.section}
            />
          ) : (
            <>
              <Favourites id={SECTIONS.favourites} favourites={favourites} titles={titles} />
              <History id={SECTIONS.history} history={history} titles={titles} incognito={incognito} />
            </>
          )}
        </>
      )}
    </Page>
  );
}
