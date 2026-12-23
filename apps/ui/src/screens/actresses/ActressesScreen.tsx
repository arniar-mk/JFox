import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { MoreButton } from '../../components/More';
import { SearchField } from '../../components/SearchField';
import { Segmented } from '../../components/Segmented';
import { Skeleton } from '../../components/Skeleton';
import { useSetFollowing } from '../../components/useSetFollowing';
import { useApi, useWatched } from '../../data/ApiContext';
import { encodeTokens } from '../../data/filters';
import { nameKey } from '../../data/names';
import type { ActressEntry, ActressSort } from '../../data/types';
import { Icon } from '../../design/icons';
import { t } from '../../i18n';
import { followLabel } from '../../i18n/content';
import { formatTitleCount, nameInText } from '../../i18n/format';
import { needsVerification } from '../../lib/apiErrors';
import { nextBatch } from '../../lib/batch';
import { connection } from '../../lib/connection';
import { useKept } from '../../lib/kept';
import { Link, navigate, useRoute } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { sourceGap } from '../../lib/sourceState';
import { firstOfEach } from '../../lib/unique';
import { useContentKind } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { useUserState } from '../../state/UserStoreContext';
import { isFollowing } from '../../state/userStore';
import styles from './ActressesScreen.module.css';

const PAGE_LIMIT = 24;

/** The directory as far as 显示更多 took it. */
interface ActressPages {
  /** The sources that were on: with others the directory is another one. */
  readonly sources: string | null;
  /** `null`: the first page is on its way. */
  readonly items: readonly ActressEntry[] | null;
  /** `undefined`: that is all of them. */
  readonly cursor: string | undefined;
  readonly loading: boolean;
  /** Why the last request brought nothing; `verify`: the sources want their human check. */
  readonly error: 'failed' | 'verify' | null;
}
const NO_PAGES: ActressPages = { sources: null, items: null, cursor: undefined, loading: false, error: null };

/** Who an entry is: the sources may list one person under several names. */
const idOf = (entry: ActressEntry) => nameKey('person', entry.name);

function ActressCard({
  entry,
  followed,
  onToggleFollow,
}: {
  entry: ActressEntry;
  followed: boolean;
  onToggleFollow: (entry: ActressEntry, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const displayName = followLabel('person', entry.name);
  const showImage = Boolean(entry.avatarUrl && !imgFailed);
  return (
    <Link to={href.find(undefined, encodeTokens([{ type: 'person', value: entry.name }]))} className={styles.card}>
      <div className={styles.portrait}>
        {showImage ? (
          <img
            src={entry.avatarUrl!}
            alt=""
            className={styles.image}
            loading="lazy"
            draggable={false}
            onError={() => setImgFailed(true)}
          />
        ) : (
          <Avatar name={displayName} size={64} shape="round" className={styles.fallbackAvatar} />
        )}
        <button
          type="button"
          className={styles.followBtn}
          aria-pressed={followed}
          aria-label={t(followed ? 'actresses.unfollow' : 'actresses.follow', {
            name: nameInText('person', entry.name),
          }).trim()}
          onClick={(event) => onToggleFollow(entry, event)}
        >
          <Icon name={followed ? 'check' : 'plus'} size={15} />
        </button>
      </div>
      <div className={styles.meta}>
        <span className={styles.name} title={displayName}>
          {displayName}
        </span>
        {entry.workCount !== undefined && entry.workCount > 0 && (
          <span className={`${styles.count} num`}>{formatTitleCount(entry.workCount)}</span>
        )}
      </div>
    </Link>
  );
}

/** Dedicated AV actress directory (#/actresses?q=&sort=). */
export default function ActressesScreen() {
  const api = useApi();
  const setFollowing = useSetFollowing();
  const userState = useUserState();
  const { kind } = useContentKind();
  const { query } = useRoute();

  const urlQuery = query.q ?? '';
  const sort: ActressSort = query.sort === 'count' ? 'count' : 'popular';
  const [draft, setDraft] = useState(urlQuery);

  useEffect(() => {
    setDraft(urlQuery);
  }, [urlQuery]);

  // Debounce search text into the URL so reload/Back preserve the active view.
  useEffect(() => {
    const trimmed = draft.trim();
    if (trimmed === urlQuery) return;
    const timer = window.setTimeout(() => {
      navigate(href.actresses(trimmed || undefined, sort === 'popular' ? undefined : sort), { replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draft, sort, urlQuery]);

  const sources = useWatched('sources', (client) => client.getSources(), []);
  const gap = sources.status === 'ready' ? sourceGap(sources.data) : null;

  const sourcesOn =
    sources.status === 'ready'
      ? sources.data
          .filter((source) => source.enabled)
          .map((source) => source.id)
          .join(' ')
      : null;

  // One list for each search and order. Back finds it as long as it was.
  const [pages, setPages] = useKept(`actresses.${sort}.${urlQuery}`, () => NO_PAGES);
  const read = async (cursor?: string) => {
    if (!api.listActresses) return { items: [], cursor: undefined };
    const page = await api.listActresses({ q: urlQuery || undefined, sort, limit: PAGE_LIMIT, cursor });
    return { items: page.items, cursor: page.hasMore ? page.nextCursor : undefined };
  };
  const loadFirst = () => {
    setPages({ ...NO_PAGES, sources: sourcesOn, loading: true });
    // An answer for sources that are no longer the ones on is not wanted.
    const settle = (next: Partial<ActressPages>) =>
      setPages((now) => (now.sources === sourcesOn ? { ...now, ...next, loading: false } : now));
    read().then(settle, (error: unknown) => settle({ error: needsVerification(error) ? 'verify' : 'failed' }));
  };
  const stale = !pages.items?.length || pages.sources !== sourcesOn;
  useEffect(() => {
    if (sources.status !== 'loading' && stale) loadFirst();
    // Asked once for each list and set of sources; `stale` is about the list as it is found then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, sort, urlQuery, sources.status === 'loading', sourcesOn]);

  // On a phone it may have been the computer that could not be reached.
  const first = useRef(loadFirst);
  first.current = loadFirst;
  const nothing = !pages.items && pages.error === 'failed';
  useEffect(() => (nothing ? connection.onOpen(() => first.current()) : undefined), [nothing]);

  const loadMore = () => {
    const { cursor, items } = pages;
    if (!cursor || !items || pages.loading) return;
    const update = (change: (now: ActressPages) => ActressPages) =>
      setPages((now) => (now.sources === sourcesOn ? change(now) : now));
    setPages({ ...pages, loading: true, error: null });
    nextBatch({ cursor, read, idOf, known: items.map(idOf) }).then(
      (batch) => update((now) => ({ ...now, items: [...items, ...batch.items], cursor: batch.cursor, loading: false })),
      () => update((now) => ({ ...now, loading: false, error: 'failed' })),
    );
  };

  const handleToggleFollow = (entry: ActressEntry, event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const target = { kind: 'person' as const, name: entry.name, contentKind: kind };
    const following = isFollowing(userState, target);
    setFollowing(
      target,
      !following,
      t(following ? 'actresses.unfollowed' : 'actresses.followed', { name: nameInText('person', entry.name) }).trim(),
    );
  };

  return (
    <Page>
      <div className={styles.header}>
        <h1 className={styles.title}>{t('actresses.title')}</h1>
        <div className={styles.controls}>
          <SearchField
            value={draft}
            onChange={setDraft}
            onSubmit={(val) =>
              navigate(href.actresses(val || undefined, sort === 'popular' ? undefined : sort), { replace: true })
            }
            label={t('actresses.search')}
            placeholder={t('actresses.searchPlaceholder')}
            glass={false}
            className={styles.search}
          />
          <Segmented<ActressSort>
            label={t('actresses.sort')}
            value={sort}
            onChange={(next) =>
              navigate(href.actresses(urlQuery || undefined, next === 'popular' ? undefined : next), { replace: true })
            }
            options={[
              { value: 'popular', label: t('actresses.sort.popular') },
              { value: 'count', label: t('actresses.sort.count') },
            ]}
          />
        </div>
      </div>

      {!pages.items && !pages.error ? (
        <div className={styles.grid} aria-busy="true">
          {Array.from({ length: 12 }, (_, index) => (
            <div key={index} className={styles.skeletonCard}>
              <Skeleton radius="lg" className={styles.skeletonPortrait} />
              <Skeleton width="72%" height="14px" />
              <Skeleton width="42%" height="12px" />
            </div>
          ))}
        </div>
      ) : !pages.items && pages.error === 'verify' ? (
        <EmptyState
          icon="sources"
          title={t('actresses.verify')}
          action={
            <Button variant="primary" href={href.sources()}>
              {t('actresses.viewSources')}
            </Button>
          }
        />
      ) : !pages.items ? (
        <EmptyState
          icon="warning"
          title={t('state.error')}
          action={
            <Button variant="primary" onClick={loadFirst}>
              {t('action.retry')}
            </Button>
          }
        />
      ) : pages.items.length === 0 ? (
        gap === 'none' || gap === 'off' ? (
          <EmptyState
            icon="sources"
            title={t(gap === 'none' ? 'actresses.noSources' : 'actresses.sourcesOff')}
            action={
              <Button variant="primary" icon="sources" href={href.sources()}>
                {t(gap === 'none' ? 'actresses.addSources' : 'actresses.manageSources')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon="actresses"
            title={urlQuery ? t('actresses.emptySearch', { q: urlQuery }) : t('actresses.empty')}
          />
        )
      ) : (
        <>
          <div className={styles.grid}>
            {firstOfEach(pages.items, idOf).map((entry) => (
              <ActressCard
                key={`${entry.source ?? 'local'}:${entry.name}`}
                entry={entry}
                followed={isFollowing(userState, { kind: 'person', name: entry.name })}
                onToggleFollow={handleToggleFollow}
              />
            ))}
          </div>
          {pages.cursor && <MoreButton loading={pages.loading} failed={pages.error !== null} onMore={loadMore} />}
        </>
      )}
    </Page>
  );
}
