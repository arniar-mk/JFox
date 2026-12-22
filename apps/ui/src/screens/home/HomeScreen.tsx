import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Cover, coverRatioFor, type CoverRatio } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { SectionHeader } from '../../components/SectionHeader';
import { Grid, Shelf } from '../../components/Shelf';
import { Skeleton } from '../../components/Skeleton';
import { TitleCard, TitleCardSkeleton } from '../../components/TitleCard';
import { TitleLink } from '../../components/TitleLink';
import { TitleList, TitleRow } from '../../components/TitleRow';
import { useToast } from '../../components/Toast';
import { WatchProgress } from '../../components/WatchProgress';
import { useApi, useWatched } from '../../data/ApiContext';
import { encodeTokens } from '../../data/filters';
import type { Episode, HomeFeed, HomeShelfSection, HomeShelves, TitleDetail, TitleSummary } from '../../data/types';
import { Icon } from '../../design/icons';
import { t, tKind } from '../../i18n';
import { followLabel, localizeContentText, shelfTitle } from '../../i18n/content';
import { describeReason, formatEpisode, formatMonthDay, formatRuntime, titleDisplayLang, titleName } from '../../i18n/format';
import { useAsync, useStable } from '../../lib/hooks';
import { Link } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { sourceGap, wayToPlay } from '../../lib/sourceState';
import { useContentKind } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { useCanonicalTitle, useUserState, useUserStore } from '../../state/UserStoreContext';
import { isFavourite, selectSignals, selectUnfinished, selectWatched, type Progress } from '../../state/userStore';
import { useLibraryTitles } from '../library/useLibraryTitles';
import styles from './HomeScreen.module.css';
import { firstPage, homeLayout, SHELF_FROM, type ShelfPage } from './layout';

/** How many titles 接着看 lists after the one the page opens with. */
const CONTINUE_LIMIT = 12;

const EMPTY_FEED: HomeFeed = { recommendations: [], fromFollows: [], chart: [], latest: [] };
const EMPTY_SHELVES: HomeShelves = { todayHot: [], shelves: [], studios: [] };

/** Continue watching and personal picks come before the source shelves. */
export default function HomeScreen() {
  const api = useApi();
  const state = useUserState();
  const { kind } = useContentKind();
  const [resume = null, ...unfinished] = selectUnfinished(state, kind).slice(0, 1 + CONTINUE_LIMIT);
  const signals = useStable(selectSignals(state));
  const coverRatio = coverRatioFor(kind);

  const sources = useWatched('sources', (api) => api.getSources(), []);
  const enabledVideoSources = useMemo(
    () => (sources.status === 'ready' ? sources.data.filter((source) => source.role === 'video' && source.enabled) : []),
    [sources],
  );
  const [sourceScope, setSourceScope] = useState<string | null>(null);
  const activeSource =
    sourceScope && enabledVideoSources.some((source) => source.id === sourceScope) ? sourceScope : null;

  const feed = useWatched('sources', (api) => api.getHomeFeed({ kind, signals }), [kind, signals]);
  const shelvesQuery = useWatched(
    'sources',
    (api) =>
      api.getHomeShelves ? api.getHomeShelves(kind, activeSource ?? undefined) : Promise.resolve(EMPTY_SHELVES),
    [kind, activeSource],
  );

  const resumeId = resume?.titleId ?? null;
  const lead = useAsync(async () => (resumeId ? api.getTitle(resumeId) : null), [api, resumeId]);
  const leadTitle = lead.status === 'ready' && resume && lead.data?.id === resume.titleId ? lead.data : null;
  useCanonicalTitle(resumeId ?? '', lead.status === 'ready' && !lead.refreshing ? (lead.data?.id ?? null) : null);

  // What else was left part-way. One the catalogue no longer knows cannot be gone on with.
  const library = useLibraryTitles(
    unfinished.map((unit) => unit.titleId),
    unfinished.filter((unit) => unit.episodeId !== null).map((unit) => unit.titleId),
    kind,
  );
  const continuing = unfinished.flatMap((unit) => {
    const title = library.get(unit.titleId);
    if (title ? !library.known(unit.titleId) : library.status === 'error') return [];
    return [{ unit, title }];
  });
  const continuingIds = useStable(continuing.map(({ unit }) => unit.titleId));

  const way = sources.status === 'ready' ? wayToPlay(sources.data) : null;
  const gap = sources.status === 'ready' ? sourceGap(sources.data) : null;

  const resuming = resume && !(lead.status === 'ready' && lead.data === null) ? resume : null;
  const feedData = feed.status === 'ready' ? feed.data : undefined;
  const shelvesData = shelvesQuery.status === 'ready' ? shelvesQuery.data : EMPTY_SHELVES;

  const [shelfPaging, setShelfPaging] = useState<Record<string, ShelfPage>>({});

  const [paging, setPaging] = useState<{
    readonly seed: typeof feedData;
    readonly extra: readonly TitleSummary[];
    readonly cursor: string | undefined;
    readonly loading: boolean;
    readonly error: boolean;
  }>({ seed: undefined, extra: [], cursor: undefined, loading: false, error: false });

  const activePaging = useMemo(
    () =>
      paging.seed === feedData
        ? paging
        : { seed: feedData, extra: [], cursor: feedData?.nextCursor, loading: false, error: false },
    [feedData, paging],
  );

  const inFlightCursor = useRef<string | null>(null);
  const inFlightShelfCursors = useRef<Set<string>>(new Set());
  const sentinelRef = useRef<HTMLDivElement>(null);
  const shelfWrapRefs = useRef<Map<string, HTMLElement>>(new Map());
  const shownAboveRef = useRef<ReadonlySet<string>>(new Set());
  const latestIdsRef = useRef<ReadonlySet<string>>(new Set());
  const hiddenIds = signals.hidden;

  const {
    spotlight: spotlightTitle,
    kicker,
    topFive,
    recommendations,
    fromFollows,
    curated: curatedShelves,
    categories,
    discovery,
    seen: shownAboveLatest,
  } = useMemo(
    () => homeLayout(feedData ?? EMPTY_FEED, shelvesData, leadTitle, shelfPaging, hiddenIds, continuingIds),
    [feedData, shelvesData, leadTitle, shelfPaging, hiddenIds, continuingIds],
  );

  useEffect(() => {
    shownAboveRef.current = shownAboveLatest;
  }, [shownAboveLatest]);

  const latest = useMemo(() => {
    const merged = [...discovery];
    const seen = new Set<string>(shownAboveLatest);
    for (const item of [...(feedData?.latest ?? []), ...activePaging.extra]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }, [activePaging.extra, discovery, feedData, shownAboveLatest]);

  useEffect(() => {
    const ids = new Set<string>(shownAboveLatest);
    for (const item of latest) ids.add(item.id);
    latestIdsRef.current = ids;
  }, [latest, shownAboveLatest]);

  const loadMoreShelf = useCallback(
    (shelf: HomeShelfSection, startCursor: string | undefined) => {
      if (!startCursor || !api.getMoreLatest || inFlightShelfCursors.current.has(startCursor)) return;
      inFlightShelfCursors.current.add(startCursor);
      const scroller = shelfWrapRefs.current.get(shelf.id)?.querySelector('ul[data-scroll-memory]');
      setShelfPaging((current) => {
        const prev = current[shelf.id]?.seed === shelf ? current[shelf.id]! : firstPage(shelf);
        return { ...current, [shelf.id]: { ...prev, loading: true, error: false } };
      });
      const existingExtra =
        shelfPaging[shelf.id]?.seed === shelf ? shelfPaging[shelf.id]!.extra : ([] as readonly TitleSummary[]);
      const localSeen = new Set<string>([
        ...shelf.titles.map((item) => item.id),
        ...existingExtra.map((item) => item.id),
      ]);

      const fetchNext = async () => {
        let cursor: string | undefined = startCursor;
        const collected: TitleSummary[] = [];
        for (let hop = 0; hop < 3 && cursor; hop++) {
          const page = await api.getMoreLatest!({ kind, cursor, hidden: hiddenIds });
          cursor = page.nextCursor;
          for (const item of page.latest) {
            if (localSeen.has(item.id) || shownAboveRef.current.has(item.id)) continue;
            localSeen.add(item.id);
            collected.push(item);
          }
          if (collected.length > 0) break;
        }
        return { collected, nextCursor: cursor };
      };

      void fetchNext().then(
        ({ collected, nextCursor }) => {
          inFlightShelfCursors.current.delete(startCursor);
          setShelfPaging((current) => {
            const prev = current[shelf.id]?.seed === shelf ? current[shelf.id]! : firstPage(shelf);
            const seen = new Set([...shelf.titles.map((item) => item.id), ...prev.extra.map((item) => item.id)]);
            const appended = collected.filter((item) => !seen.has(item.id));
            return {
              ...current,
              [shelf.id]: {
                seed: shelf,
                extra: [...prev.extra, ...appended],
                cursor: nextCursor,
                loading: false,
                error: false,
              },
            };
          });
          if (collected.length > 0 && scroller && typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(() => {
              if (scroller.isConnected && typeof scroller.scrollBy === 'function') {
                const reduced =
                  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                scroller.scrollBy({
                  left: Math.round(scroller.clientWidth * 0.75),
                  behavior: reduced ? 'auto' : 'smooth',
                });
              }
            });
          }
        },
        () => {
          inFlightShelfCursors.current.delete(startCursor);
          setShelfPaging((current) => {
            const prev = current[shelf.id];
            return prev?.seed === shelf
              ? { ...current, [shelf.id]: { ...prev, loading: false, error: true } }
              : current;
          });
        },
      );
    },
    [api, hiddenIds, kind, shelfPaging],
  );

  const loadMore = useCallback(() => {
    const startCursor = activePaging.cursor;
    if (!feedData || !startCursor || !api.getMoreLatest || inFlightCursor.current === startCursor) return;
    inFlightCursor.current = startCursor;
    setPaging({ ...activePaging, loading: true, error: false });

    const fetchNext = async () => {
      let cursor: string | undefined = startCursor;
      const collected: TitleSummary[] = [];
      const seen = new Set<string>(latestIdsRef.current);
      for (let hop = 0; hop < 3 && cursor; hop++) {
        const page = await api.getMoreLatest!({ kind, cursor, hidden: hiddenIds });
        cursor = page.nextCursor;
        for (const item of page.latest) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          collected.push(item);
        }
        if (collected.length > 0) break;
      }
      return { collected, nextCursor: cursor };
    };

    void fetchNext().then(
      ({ collected, nextCursor }) => {
        if (inFlightCursor.current === startCursor) inFlightCursor.current = null;
        setPaging((current) => {
          const base =
            current.seed === feedData
              ? current
              : { seed: feedData, extra: [], cursor: feedData.nextCursor, loading: false, error: false };
          const seen = new Set(base.extra.map((item) => item.id));
          const appended = collected.filter((item) => !seen.has(item.id));
          return {
            seed: feedData,
            extra: [...base.extra, ...appended],
            cursor: nextCursor,
            loading: false,
            error: false,
          };
        });
      },
      () => {
        if (inFlightCursor.current === startCursor) inFlightCursor.current = null;
        setPaging((current) => (current.seed === feedData ? { ...current, loading: false, error: true } : current));
      },
    );
  }, [activePaging, api, feedData, hiddenIds, kind]);

  useEffect(() => {
    inFlightCursor.current = null;
  }, [feedData]);

  useEffect(() => {
    const target = sentinelRef.current;
    if (!target || !activePaging.cursor || activePaging.loading || activePaging.error || !api.getMoreLatest) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: '600px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [activePaging.cursor, activePaging.error, activePaging.loading, api.getMoreLatest, loadMore]);

  const chart = feedData?.chart ?? [];
  const studios = shelvesData.studios;
  const compactStudios = studios.length > 0 && studios.length < SHELF_FROM;
  const initialLoading = feed.status === 'loading';
  const nothingToShow =
    feed.status === 'ready' &&
    shelvesQuery.status !== 'loading' &&
    !spotlightTitle &&
    topFive.length === 0 &&
    curatedShelves.length === 0 &&
    categories.length === 0 &&
    !activePaging.cursor &&
    latest.length === 0 &&
    recommendations.length === 0 &&
    fromFollows.length === 0 &&
    chart.length === 0;

  return (
    <Page backdrop={spotlightTitle?.cover}>
      {enabledVideoSources.length >= 2 && (
        <div className={styles.sourceBar} role="tablist" aria-label={t('home.sources.scope')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeSource === null}
            className={`${styles.sourcePill}${activeSource === null ? ` ${styles.sourcePillActive}` : ''}`}
            onClick={() => {
              setSourceScope(null);
              setShelfPaging({});
            }}
          >
            {t('home.sources.all')}
          </button>
          {enabledVideoSources.map((source) => {
            const active = activeSource === source.id;
            const dotClass =
              source.health === 'ok'
                ? styles.sourceDotOk
                : source.health === 'needs-verification'
                  ? styles.sourceDotWarn
                  : source.health === 'error'
                    ? styles.sourceDotErr
                    : '';
            return (
              <button
                key={source.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.sourcePill}${active ? ` ${styles.sourcePillActive}` : ''}`}
                onClick={() => {
                  setSourceScope(source.id);
                  setShelfPaging({});
                }}
              >
                <span className={`${styles.sourceDot}${dotClass ? ` ${dotClass}` : ''}`} aria-hidden="true" />
                <span>{source.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {initialLoading && (
        <>
          <BentoSkeleton ratio={coverRatio} />
          <ShelvesSkeleton ratio={coverRatio} />
        </>
      )}

      {feed.status === 'error' && (
        <EmptyState
          icon="warning"
          title={t('state.error')}
          size="page"
          action={
            <Button variant="primary" onClick={feed.reload}>
              {t('action.retry')}
            </Button>
          }
        />
      )}

      {feed.status === 'ready' && (
        <>
          {spotlightTitle && (
            <div className={styles.bento}>
              <BentoSpotlight
                title={spotlightTitle}
                kicker={kicker}
                resume={resuming && leadTitle?.id === spotlightTitle.id ? resuming : null}
                detail={leadTitle?.id === spotlightTitle.id ? leadTitle : null}
                way={way}
                ratio={coverRatio}
              />
              {topFive.length > 0 && <TopFivePanel items={topFive} />}
            </div>
          )}

          {continuing.length > 0 && (
            <section className={styles.section} aria-labelledby="home-continue">
              <HomeShelf
                id="home-continue"
                title={t('home.continue')}
                rows={
                  continuing.length < SHELF_FROM && (
                    <TitleList labelledBy="home-continue" endWidth={104}>
                      {continuing.map(({ unit, title }) =>
                        title ? (
                          <TitleRow
                            key={unit.titleId}
                            title={title}
                            episodeId={unit.episodeId}
                            lead={episodeLabel(library.episodes(title.id), unit)}
                            trailing={remainingOf(unit)}
                            saysWatched
                            to={continueHref(unit, way)}
                          />
                        ) : (
                          <li key={unit.titleId} role="status" aria-label={t('state.loading')}>
                            <Skeleton height={76} radius="lg" />
                          </li>
                        ),
                      )}
                    </TitleList>
                  )
                }
              >
                {continuing.map(({ unit, title }) =>
                  title ? (
                    <TitleCard
                      key={unit.titleId}
                      title={title}
                      meta={[episodeLabel(library.episodes(title.id), unit) ?? title.code, remainingOf(unit)]
                        .filter(Boolean)
                        .join(' · ')}
                      to={continueHref(unit, way)}
                      coverRatio={coverRatio}
                    />
                  ) : (
                    <TitleCardSkeleton key={unit.titleId} ratio={coverRatio} />
                  ),
                )}
              </HomeShelf>
            </section>
          )}

          {recommendations.length > 0 && (
            <section className={styles.section} aria-labelledby="home-recommended">
              <HomeShelf
                id="home-recommended"
                title={t('home.recommended')}
                rows={
                  recommendations.length < SHELF_FROM && (
                    <TitleList labelledBy="home-recommended">
                      {recommendations.map(({ title, reason }) => (
                        <TitleRow key={title.id} title={title} detail={describeReason(reason)} />
                      ))}
                    </TitleList>
                  )
                }
              >
                {recommendations.map(({ title, reason }) => (
                  <TitleCard
                    key={title.id}
                    title={title}
                    note={describeReason(reason)}
                    coverRatio={coverRatio}
                  />
                ))}
              </HomeShelf>
            </section>
          )}

          {fromFollows.length > 0 && (
            <section className={styles.section} aria-labelledby="home-follows">
              <HomeShelf
                id="home-follows"
                title={tKind('home.fromFollows', kind)}
                rows={
                  fromFollows.length < SHELF_FROM && (
                    <TitleList labelledBy="home-follows" endWidth={84}>
                      {fromFollows.map(({ title }) => (
                        <TitleRow
                          key={title.id}
                          title={title}
                          trailing={title.releaseDate ? formatMonthDay(title.releaseDate) : undefined}
                        />
                      ))}
                    </TitleList>
                  )
                }
              >
                {fromFollows.map(({ title, follow }) => (
                  <TitleCard
                    key={title.id}
                    title={title}
                    coverRatio={coverRatio}
                    note={
                      title.releaseDate
                        ? t('home.release', {
                            name: followLabel(follow.kind, follow.name),
                            date: formatMonthDay(title.releaseDate),
                          })
                        : followLabel(follow.kind, follow.name)
                    }
                  />
                ))}
              </HomeShelf>
            </section>
          )}

          {shelvesQuery.status === 'loading' && <ShelvesSkeleton ratio={coverRatio} />}

          {(categories.length > 0 || compactStudios) && (
            <div className={styles.shortcuts}>
              {categories.length > 0 && (
                <section className={styles.shortcutGroup} aria-labelledby="home-categories">
                  <h2 id="home-categories">{t('home.categories')}</h2>
                  {categories.map((shelf) => (
                    <Button
                      key={shelf.id}
                      href={href.find('', encodeTokens([{ type: 'genre', value: shelf.key }]))}
                      trailingIcon="chevronRight"
                    >
                      {shelfTitle(shelf.id, shelf.title)}
                    </Button>
                  ))}
                </section>
              )}
              {compactStudios && (
                <section className={styles.shortcutGroup} aria-labelledby="home-studios">
                  <h2 id="home-studios">{t('home.studios')}</h2>
                  {studios.map((studio) => (
                    <Button
                      key={studio}
                      href={href.find('', encodeTokens([{ type: 'studio', value: studio }]))}
                      trailingIcon="chevronRight"
                    >
                      {localizeContentText(studio)}
                    </Button>
                  ))}
                </section>
              )}
            </div>
          )}

          {curatedShelves.map(({ shelf, items, page: { cursor, loading, error } }) => (
            <section
              key={shelf.id}
              ref={(el) => {
                if (el) shelfWrapRefs.current.set(shelf.id, el);
                else shelfWrapRefs.current.delete(shelf.id);
              }}
              className={styles.section}
              aria-labelledby={`shelf-${shelf.id}`}
            >
              <HomeShelf
                id={`shelf-${shelf.id}`}
                title={shelfTitle(shelf.id, shelf.title)}
                action={
                  shelf.kind === 'category' ? (
                    <Link
                      to={href.find('', encodeTokens([{ type: 'genre', value: shelf.key }]))}
                      className={styles.viewAllLink}
                    >
                      <span>{t('home.viewAll')}</span>
                      <Icon name="chevronRight" size={14} />
                    </Link>
                  ) : undefined
                }
                rows={
                  items.length < SHELF_FROM && (
                    <>
                      {items.length > 0 && (
                        <TitleList labelledBy={`shelf-${shelf.id}`}>
                          {items.map((title) => (
                            <TitleRow key={title.id} title={title} />
                          ))}
                        </TitleList>
                      )}
                      {cursor && api.getMoreLatest && (
                        <Button
                          icon={error ? 'refresh' : 'plus'}
                          disabled={loading}
                          onClick={() => loadMoreShelf(shelf, cursor)}
                        >
                          {error ? t('action.retry') : loading ? t('state.loading') : t('find.more')}
                        </Button>
                      )}
                    </>
                  )
                }
              >
                {items.map((title) => (
                  <TitleCard key={title.id} title={title} coverRatio={coverRatio} />
                ))}
                {cursor && api.getMoreLatest && (
                  <button
                    type="button"
                    className={styles.loadMoreCard}
                    style={{ aspectRatio: coverRatio }}
                    disabled={loading}
                    onClick={() => loadMoreShelf(shelf, cursor)}
                  >
                    <Icon name={error ? 'refresh' : 'plus'} size={20} />
                    <span>{error ? t('action.retry') : loading ? t('state.loading') : t('find.more')}</span>
                  </button>
                )}
              </HomeShelf>
            </section>
          ))}

          {studios.length >= SHELF_FROM && (
            <section className={styles.section} aria-labelledby="home-studios">
              <SectionHeader id="home-studios" title={t('home.studios')} />
              <div className={styles.studioGrid}>
                {studios.map((studio) => (
                  <Link
                    key={studio}
                    to={href.find('', encodeTokens([{ type: 'studio', value: studio }]))}
                    className={styles.studioTile}
                  >
                    <span className={styles.studioName}>{localizeContentText(studio)}</span>
                    <Icon name="chevronRight" size={15} className={styles.studioArrow} />
                  </Link>
                ))}
              </div>
            </section>
          )}

          {chart.length > 0 && (
            <section className={styles.section} aria-labelledby="home-chart">
              <SectionHeader id="home-chart" title={t('home.chart')} />
              <TitleList ordered labelledBy="home-chart">
                {chart.map(({ rank, title }) => (
                  <TitleRow key={title.id} rank={rank} title={title} />
                ))}
              </TitleList>
            </section>
          )}

          {(latest.length > 0 || activePaging.cursor) && (
            <section className={styles.section} aria-labelledby="home-latest">
              <SectionHeader id="home-latest" title={t('home.exploreMore')} />
              <Grid labelledBy="home-latest">
                {latest.map((title) => (
                  <TitleCard key={title.id} title={title} coverRatio={coverRatio} />
                ))}
              </Grid>
              {(activePaging.cursor || activePaging.loading || activePaging.error) && (
                <div ref={sentinelRef} className={styles.more}>
                  {activePaging.error ? (
                    <Button variant="quiet" onClick={loadMore}>
                      {t('action.retry')}
                    </Button>
                  ) : (
                    <Button variant="quiet" onClick={loadMore} disabled={activePaging.loading}>
                      {activePaging.loading ? t('state.loading') : t('find.more')}
                    </Button>
                  )}
                </div>
              )}
            </section>
          )}

          {nothingToShow && sources.status !== 'loading' && <EmptyHome gap={gap} />}
        </>
      )}
    </Page>
  );
}

/** Which episode a unit is; nothing for a film, or while the episodes are being read. */
function episodeLabel(episodes: readonly Episode[], unit: Progress): string | undefined {
  const episode = unit.episodeId ? episodes.find((entry) => entry.id === unit.episodeId) : undefined;
  return episode && formatEpisode(episode);
}

function remainingOf(unit: Progress): string {
  const minutes = Math.max(1, Math.ceil((unit.durationMs - unit.positionMs) / 60_000));
  return t('home.remaining', { time: formatRuntime(minutes) });
}

/** On from where it was left; to the title's own page while no source could play it. */
function continueHref(unit: Progress, way: ReturnType<typeof wayToPlay>): string {
  return way === null ? href.play(unit.titleId, { episode: unit.episodeId }) : href.title(unit.titleId);
}

/** Short lists keep their compact rows. Full shelves share four columns and controls above the covers. */
function HomeShelf({
  id,
  title,
  action,
  rows,
  children,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  rows?: ReactNode;
  children: ReactNode;
}) {
  if (rows) {
    return (
      <>
        <SectionHeader id={id} title={title} action={action} />
        {rows}
      </>
    );
  }
  return (
    <Shelf
      labelledBy={id}
      renderHeader={({ before, after, page }) => (
        <SectionHeader
          id={id}
          title={title}
          action={
            <div className={styles.shelfActions}>
              {action}
              {(before || after) && (
                <span className={styles.paging}>
                  <IconButton
                    size="sm"
                    icon="chevronLeft"
                    label={t('action.previous')}
                    disabled={!before}
                    onClick={() => page(-1)}
                  />
                  <IconButton
                    size="sm"
                    icon="chevronRight"
                    label={t('action.next')}
                    disabled={!after}
                    onClick={() => page(1)}
                  />
                </span>
              )}
            </div>
          }
        />
      )}
    >
      {children}
    </Shelf>
  );
}

function BentoSpotlight({
  title,
  kicker,
  resume,
  detail,
  way,
  ratio,
}: {
  title: TitleSummary;
  kicker: string | undefined;
  resume: Progress | null;
  detail: TitleDetail | null;
  way: ReturnType<typeof wayToPlay>;
  ratio: CoverRatio;
}) {
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  const favourite = isFavourite(state, title.id);

  const episode = resume?.episodeId && detail ? (detail.episodes.find((e) => e.id === resume.episodeId) ?? null) : null;
  const durationMs = episode?.subtitles?.durationMs ?? detail?.subtitles?.durationMs ?? resume?.durationMs ?? 0;
  const pct =
    resume && durationMs > 0 ? Math.min(100, Math.max(0, Math.round((resume.positionMs / durationMs) * 100))) : 0;
  const remaining = resume ? Math.max(0, Math.ceil((durationMs - resume.positionMs) / 60_000)) : 0;

  return (
    <section className={styles.spotlight} aria-labelledby="home-spotlight-title">
      <div className={styles.spotlightMedia}>
        <Cover cover={title.cover} seed={title.id} ratio={ratio} className={styles.spotlightCover} />
      </div>
      <div className={styles.spotlightScrim} />
      <div className={styles.spotlightBody}>
        <div className={styles.spotlightKickerRow}>
          <span className={styles.spotlightKicker}>
            {resume ? t('home.continue') : (kicker ?? t('home.spotlight'))}
          </span>
          {title.code && <span className={`${styles.spotlightMeta} num`}>{title.code}</span>}
          {episode && <span className={`${styles.spotlightMeta} num`}>{formatEpisode(episode)}</span>}
          {!resume && title.runtimeMinutes !== null && (
            <span className={`${styles.spotlightMeta} num`}>{formatRuntime(title.runtimeMinutes)}</span>
          )}
        </div>
        <h1
          id="home-spotlight-title"
          className={styles.spotlightTitle}
          lang={titleDisplayLang(title.name)}
          title={titleName(title)}
        >
          {titleName(title)}
        </h1>
        {resume && durationMs > 0 && (
          <div className={styles.progressRow}>
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${pct}%` }} />
            </div>
            <span className={`${styles.progressText} num`}>
              {t('home.remaining', { time: formatRuntime(remaining) })}
            </span>
          </div>
        )}
        <div className={styles.spotlightActions}>
          {way === null ? (
            <Button
              variant="primary"
              size="lg"
              icon="play"
              href={resume ? href.play(title.id, { episode: resume.episodeId }) : href.play(title.id)}
            >
              {t(resume ? 'action.resume' : 'action.play')}
            </Button>
          ) : (
            <Button variant="primary" size="lg" icon="sources" href={href.sources()}>
              {t(way === 'add' ? 'home.addSources' : 'home.manageSources')}
            </Button>
          )}
          <IconButton
            size="lg"
            icon={favourite ? 'bookmarkFilled' : 'bookmark'}
            label={t(favourite ? 'action.unfavourite' : 'action.favourite')}
            pressed={favourite}
            pressedLook="glyph"
            onClick={() => toast(t(store.toggleFavourite(title) ? 'home.favourited' : 'home.unfavourited'))}
          />
          <IconButton size="lg" icon="info" label={t('action.details')} href={href.title(title.id)} />
        </div>
      </div>
    </section>
  );
}

function TopFivePanel({ items }: { items: readonly TitleSummary[] }) {
  const state = useUserState();
  const [expanded, setExpanded] = useState(false);
  return (
    <aside className={styles.topPanel} aria-labelledby="home-top5">
      <div className={styles.topHeading}>
        <h2 id="home-top5">{t('home.todayHot')}</h2>
        {items.length > 1 && (
          <button
            className={styles.expand}
            type="button"
            aria-controls="home-ranking"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? 'home.collapse' : 'home.expand')}
            <Icon name="chevronDown" size={15} />
          </button>
        )}
      </div>
      <div className={styles.topList} id="home-ranking" data-expanded={expanded}>
        {items.map((title, index) => {
          const watched = selectWatched(state, { titleId: title.id });
          const meta = [
            title.code ?? (title.runtimeMinutes !== null ? formatRuntime(title.runtimeMinutes) : null),
            watched?.completed ? t('episode.watched') : null,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <TitleLink key={title.id} title={title} className={styles.topItem}>
              <span className={`${styles.topRank} num`} aria-label={t('chart.rank', { n: index + 1 })}>
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className={styles.topThumb}>
                <Cover cover={title.cover} seed={title.id} ratio="16 / 9">
                  {watched && !watched.completed && <WatchProgress size="sm" fraction={watched.fraction} />}
                </Cover>
              </div>
              <div className={styles.topInfo}>
                <div className={styles.topTitle} lang={titleDisplayLang(title.name)} title={titleName(title)}>
                  {titleName(title)}
                </div>
                {meta && <div className={`${styles.topMeta} num`}>{meta}</div>}
              </div>
            </TitleLink>
          );
        })}
      </div>
    </aside>
  );
}

function EmptyHome({ gap }: { gap: ReturnType<typeof sourceGap> }) {
  switch (gap) {
    case 'none':
      return (
        <EmptyState
          icon="sources"
          title={t('home.noSources')}
          detail={t('home.localDetail')}
          action={
            <div className={styles.firstActions}>
              <Button variant="primary" icon="sources" href={href.sources()}>
                {t('home.addSources')}
              </Button>
              <Button icon="play" href={href.playLocal()}>
                {t('home.openLocal')}
              </Button>
            </div>
          }
        />
      );
    case 'off':
      return (
        <EmptyState
          icon="sources"
          title={t('home.sourcesOff')}
          action={
            <Button variant="primary" icon="sources" href={href.sources()}>
              {t('home.manageSources')}
            </Button>
          }
        />
      );
    case 'verify':
      return (
        <EmptyState
          icon="sources"
          title={t('home.verify.title')}
          action={
            <Button variant="primary" icon="sources" href={href.sources()}>
              {t('home.verify.action')}
            </Button>
          }
        />
      );
    case null:
      return (
        <EmptyState
          icon="find"
          title={t('home.empty.title')}
          action={
            <Button variant="primary" href={href.find()}>
              {t('home.empty.action')}
            </Button>
          }
        />
      );
  }
}

function BentoSkeleton({ ratio }: { ratio: CoverRatio }) {
  return (
    <div className={styles.bento} role="status" aria-label={t('state.loading')}>
      <Skeleton ratio={ratio} radius="lg" />
      <div className={styles.topPanel}>
        <Skeleton width={120} height={18} />
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} height={48} radius="md" />
        ))}
      </div>
    </div>
  );
}

function ShelvesSkeleton({ ratio }: { ratio: CoverRatio }) {
  return (
    <div className={styles.section} role="status" aria-label={t('state.loading')}>
      <Skeleton width={96} height={22} className={styles.skeletonHeading} />
      <Grid>
        {Array.from({ length: 4 }, (_, i) => (
          <TitleCardSkeleton key={i} ratio={ratio} />
        ))}
      </Grid>
    </div>
  );
}
