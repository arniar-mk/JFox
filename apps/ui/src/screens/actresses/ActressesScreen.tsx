import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { SearchField } from '../../components/SearchField';
import { Segmented } from '../../components/Segmented';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { useApi, useWatched } from '../../data/ApiContext';
import { encodeTokens } from '../../data/filters';
import type { ActressEntry, ActressSort } from '../../data/types';
import { Icon } from '../../design/icons';
import { t } from '../../i18n';
import { localizeContentText } from '../../i18n/content';
import { formatCount } from '../../i18n/format';
import { Link, navigate, useRoute } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { useUserState, useUserStore } from '../../state/UserStoreContext';
import { isFollowing } from '../../state/userStore';
import styles from './ActressesScreen.module.css';

const PAGE_LIMIT = 24;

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
  const displayName = localizeContentText(entry.name);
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
          aria-label={t(followed ? 'actresses.unfollow' : 'actresses.follow', { name: displayName })}
          onClick={(event) => onToggleFollow(entry, event)}
        >
          <Icon name={followed ? 'check' : 'plus'} size={15} />
        </button>
      </div>
      <div className={styles.meta}>
        <span className={styles.name}>{displayName}</span>
        {entry.workCount !== undefined && entry.workCount > 0 && (
          <span className={`${styles.count} num`}>{t('unit.titles', { n: formatCount(entry.workCount) })}</span>
        )}
      </div>
    </Link>
  );
}

/** Dedicated AV actress directory (#/actresses?q=&sort=). */
export default function ActressesScreen() {
  const api = useApi();
  const toast = useToast();
  const store = useUserStore();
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
  const noEnabledSources = sources.status === 'ready' && !sources.data.some((source) => source.enabled);

  const requestKey = `${urlQuery}\0${sort}`;
  const [state, setState] = useState<{
    key: string;
    items: readonly ActressEntry[];
    nextCursor: string | undefined;
    hasMore: boolean;
    loading: boolean;
    loadingMore: boolean;
    error: boolean;
  }>({
    key: '',
    items: [],
    nextCursor: undefined,
    hasMore: false,
    loading: true,
    loadingMore: false,
    error: false,
  });

  const inFlightCursor = useRef<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const loadFirst = useCallback(() => {
    if (!api.listActresses) {
      setState({
        key: requestKey,
        items: [],
        nextCursor: undefined,
        hasMore: false,
        loading: false,
        loadingMore: false,
        error: false,
      });
      return () => {};
    }
    let active = true;
    inFlightCursor.current = null;
    setState({
      key: requestKey,
      items: [],
      nextCursor: undefined,
      hasMore: false,
      loading: true,
      loadingMore: false,
      error: false,
    });
    api
      .listActresses({ q: urlQuery || undefined, sort, limit: PAGE_LIMIT })
      .then((page) => {
        if (!active) return;
        setState({
          key: requestKey,
          items: page.items,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore && Boolean(page.nextCursor),
          loading: false,
          loadingMore: false,
          error: false,
        });
      })
      .catch(() => {
        if (!active) return;
        setState({
          key: requestKey,
          items: [],
          nextCursor: undefined,
          hasMore: false,
          loading: false,
          loadingMore: false,
          error: true,
        });
      });
    return () => {
      active = false;
    };
  }, [api, requestKey, sort, urlQuery]);

  useEffect(() => loadFirst(), [loadFirst]);

  const active = state.key === requestKey ? state : { ...state, items: [], loading: true, loadingMore: false, hasMore: false, nextCursor: undefined, error: false };

  const loadMore = useCallback(() => {
    if (!api.listActresses || !active.hasMore || !active.nextCursor || active.loading || active.loadingMore) return;
    const cursor = active.nextCursor;
    if (inFlightCursor.current === cursor) return;
    inFlightCursor.current = cursor;
    setState((prev) => (prev.key === requestKey ? { ...prev, loadingMore: true } : prev));
    api
      .listActresses({ q: urlQuery || undefined, sort, cursor, limit: PAGE_LIMIT })
      .then((page) => {
        inFlightCursor.current = null;
        setState((prev) => {
          if (prev.key !== requestKey) return prev;
          const seen = new Set(prev.items.map((item) => item.name.toLowerCase()));
          const extra = page.items.filter((item) => {
            const key = item.name.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          return {
            ...prev,
            items: [...prev.items, ...extra],
            nextCursor: page.nextCursor,
            hasMore: page.hasMore && Boolean(page.nextCursor),
            loadingMore: false,
          };
        });
      })
      .catch(() => {
        inFlightCursor.current = null;
        setState((prev) => (prev.key === requestKey ? { ...prev, loadingMore: false } : prev));
      });
  }, [active.hasMore, active.loading, active.loadingMore, active.nextCursor, api, requestKey, sort, urlQuery]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !active.hasMore || active.loading || active.loadingMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: '240px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [active.hasMore, active.loading, active.loadingMore, loadMore]);

  const handleToggleFollow = (entry: ActressEntry, event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const target = { kind: 'person' as const, name: entry.name, contentKind: kind };
    const next = !isFollowing(userState, target);
    store.setFollowing(target, next);
    toast({
      message: t(next ? 'actresses.followed' : 'actresses.unfollowed', { name: localizeContentText(entry.name) }),
    });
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

      {active.loading ? (
        <div className={styles.grid} aria-busy="true">
          {Array.from({ length: 12 }, (_, index) => (
            <div key={index} className={styles.skeletonCard}>
              <Skeleton radius="lg" height="220px" />
              <Skeleton width="72%" height="14px" />
              <Skeleton width="42%" height="12px" />
            </div>
          ))}
        </div>
      ) : active.error ? (
        <EmptyState
          icon="warning"
          title={t('actresses.error')}
          action={
            <Button variant="primary" onClick={loadFirst}>
              {t('action.retry')}
            </Button>
          }
        />
      ) : active.items.length === 0 ? (
        noEnabledSources ? (
          <EmptyState
            icon="sources"
            title={t('actresses.noSources')}
            action={
              <Button variant="primary" onClick={() => navigate(href.sources())}>
                {t('actresses.addSources')}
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
            {active.items.map((entry) => (
              <ActressCard
                key={`${entry.source ?? 'local'}:${entry.name}`}
                entry={entry}
                followed={isFollowing(userState, { kind: 'person', name: entry.name })}
                onToggleFollow={handleToggleFollow}
              />
            ))}
          </div>
          <div ref={sentinelRef} className={styles.sentinel} aria-hidden="true" />
          {active.hasMore && (
            <div className={styles.moreWrap}>
              <Button disabled={active.loadingMore} onClick={loadMore}>
                {t(active.loadingMore ? 'actresses.loadingMore' : 'actresses.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </Page>
  );
}
