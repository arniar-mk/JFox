import { Children, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Cover, coverRatioFor, type CoverRatio } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { MoreButton, MoreCard, type MoreProps } from '../../components/More';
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
import { uniqueNames } from '../../data/names';
import type { Episode, HomeFeed, HomeShelfSection, HomeShelves, TitleDetail, TitleSummary } from '../../data/types';
import { Icon } from '../../design/icons';
import { t, tKind } from '../../i18n';
import { followLabel, shelfTitle } from '../../i18n/content';
import { describeReason, formatEpisode, formatMonthDay, formatRuntime, titleDisplayLang, titleName } from '../../i18n/format';
import { nextBatch } from '../../lib/batch';
import { useStable } from '../../lib/hooks';
import { useKept } from '../../lib/kept';
import { Link } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { sourceGap, wayToPlay } from '../../lib/sourceState';
import { useContentKind } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { useUserState, useUserStore } from '../../state/UserStoreContext';
import { isFavourite, selectSignals, selectUnfinished, selectWatched, type Progress } from '../../state/userStore';
import { useTitle } from '../../state/useTitle';
import { useLibraryTitles } from '../library/useLibraryTitles';
import styles from './HomeScreen.module.css';
import { homeLayout, SHELF_FROM, type ShelfPage } from './layout';
import { kickerOf } from './lead';
import { tryAgain, unreached } from './reach';

/** How many of today's titles a phone shows until 展开 is pressed (HomeScreen.module.css hides the others). */
const TOP_SHORT = 3;

/** How many titles 接着看 lists after the one the page opens with. */
const CONTINUE_LIMIT = 12;

const EMPTY_FEED: HomeFeed = { recommendations: [], fromFollows: [], chart: [], latest: [] };
const EMPTY_SHELVES: HomeShelves = { todayHot: [], shelves: [], studios: [] };

/** 探索更多 once 显示更多 was pressed. */
interface LatestPages {
  /** The sources that were on: with others the list is another one. `null`: not known yet. */
  readonly sources: string | null;
  /** Everything shown so far; `null`: the feed's first page. */
  readonly titles: readonly TitleSummary[] | null;
  readonly cursor: string | undefined;
  readonly loading: boolean;
  readonly error: boolean;
}
const FIRST_PAGE: LatestPages = { sources: null, titles: null, cursor: undefined, loading: false, error: false };

interface ShelfPages {
  readonly sources: string | null;
  readonly pages: Readonly<Record<string, ShelfPage>>;
}
const NO_SHELF_PAGES: ShelfPages = { sources: null, pages: {} };

/** Continue watching and personal picks come before the source shelves. */
export default function HomeScreen() {
  const api = useApi();
  const state = useUserState();
  const { kind } = useContentKind();
  const [resume = null, ...unfinished] = selectUnfinished(state, kind).slice(0, 1 + CONTINUE_LIMIT);
  // As the visit began, for Back too: a title kept or followed since does not turn the page over under the viewer.
  const [signals] = useKept('home.signals', () => selectSignals(state));
  const coverRatio = coverRatioFor(kind);

  const sources = useWatched('sources', (api) => api.getSources(), []);
  const enabledVideoSources = useMemo(
    () => (sources.status === 'ready' ? sources.data.filter((source) => source.role === 'video' && source.enabled) : []),
    [sources],
  );
  const [sourceScope, setSourceScope] = useKept<string | null>('home.scope', () => null);
  const activeSource =
    sourceScope && (sources.status !== 'ready' || enabledVideoSources.some((source) => source.id === sourceScope))
      ? sourceScope
      : null;

  // Back shows the page as it was left while it is read again: that takes the sources a while.
  const [feedLeft, keepFeed] = useKept<HomeFeed | null>(`home.feed.${kind}`, () => null);
  const feed = useWatched(
    'sources',
    async (api) => {
      const answer = await api.getHomeFeed({ kind, signals });
      return { kind, feed: answer, failed: answer.latest.length === 0 && (await unreached(api)) };
    },
    [kind, signals],
  );
  useEffect(() => {
    if (feed.data?.kind === kind && feed.data.feed.latest.length > 0) keepFeed(feed.data.feed);
  }, [feed.data, keepFeed, kind]);
  // What is there also stays when the sources cannot be reached.
  const feedOfKind = feed.data?.kind === kind && !(feed.data.failed && feedLeft) ? feed.data.feed : feedLeft;
  const feedData = feedOfKind ?? feed.data?.feed;

  const shelvesOf = `${kind}.${activeSource ?? ''}`;
  const [shelvesLeft, keepShelves] = useKept<HomeShelves | null>(`home.shelves.${shelvesOf}`, () => null);
  const shelvesQuery = useWatched(
    'sources',
    async (api) => {
      const shelves = (await api.getHomeShelves?.(kind, activeSource ?? undefined)) ?? EMPTY_SHELVES;
      const empty = shelves.todayHot.length === 0 && shelves.shelves.length === 0;
      return { of: shelvesOf, shelves, failed: empty && (await unreached(api, activeSource)) };
    },
    [kind, activeSource],
  );
  useEffect(() => {
    if (shelvesQuery.data?.of === shelvesOf && shelvesQuery.data.shelves.shelves.length > 0) {
      keepShelves(shelvesQuery.data.shelves);
    }
  }, [keepShelves, shelvesOf, shelvesQuery.data]);
  // While another source's shelves are read, those of the last one stay.
  const shelvesShown =
    shelvesQuery.data && (!shelvesLeft || (shelvesQuery.data.of === shelvesOf && !shelvesQuery.data.failed))
      ? shelvesQuery.data
      : { of: shelvesOf, shelves: shelvesLeft ?? EMPTY_SHELVES, failed: !shelvesLeft && shelvesQuery.status === 'error' };
  const shelvesData = shelvesShown.shelves;
  const shelvesLoading = shelvesQuery.status === 'loading' && !shelvesLeft;

  const resumeId = resume?.titleId ?? null;
  const lead = useTitle(resumeId);
  const leadTitle = lead.status === 'ready' && resume && lead.data?.id === resume.titleId ? lead.data : null;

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

  /*
   * What 显示更多 brought. It stays until the sources that are on change: the
   * feed is read again whenever a source is checked, and must not take the
   * list the viewer is looking at back to its first page.
   */
  const sourcesOn = sources.status === 'ready' ? enabledVideoSources.map((source) => source.id).join(' ') : null;
  const sameSources = (then: string | null) => then === null || sourcesOn === null || then === sourcesOn;
  const [keptLatest, setLatestPages] = useKept(`home.latest.${kind}`, () => FIRST_PAGE);
  const latestPages = sameSources(keptLatest.sources) ? keptLatest : FIRST_PAGE;
  const [keptShelfPages, setShelfPages] = useKept(`home.pages.${shelvesShown.of}`, () => NO_SHELF_PAGES);
  const shelfPages = sameSources(keptShelfPages.sources) ? keptShelfPages.pages : NO_SHELF_PAGES.pages;
  const { hidden } = state;

  const {
    spotlight: spotlightTitle,
    pick,
    topFive,
    recommendations,
    fromFollows,
    curated: curatedShelves,
    categories,
    discovery,
    seen: shownAbove,
  } = useMemo(
    () => homeLayout(feedData ?? EMPTY_FEED, shelvesData, leadTitle, shelfPages, hidden, continuingIds),
    [feedData, shelvesData, leadTitle, shelfPages, hidden, continuingIds],
  );

  const latest = useMemo(() => {
    if (latestPages.titles) return latestPages.titles.filter((title) => !hidden.includes(title.id));
    const merged = [...discovery];
    const seen = new Set<string>(shownAbove);
    for (const item of feedData?.latest ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }, [discovery, feedData, hidden, latestPages.titles, shownAbove]);
  const latestCursor = api.getMoreLatest && (latestPages.titles ? latestPages.cursor : feedOfKind?.nextCursor);

  const moreTitles = (cursor: string, shown: readonly TitleSummary[]) =>
    nextBatch({
      cursor,
      read: async (from) => {
        const page = await api.getMoreLatest!({ kind, cursor: from, hidden });
        return { items: page.latest, cursor: page.nextCursor };
      },
      idOf: (title) => title.id,
      known: [...shownAbove, ...shown.map((title) => title.id)],
    });

  const loadMore = () => {
    if (!latestCursor || latestPages.loading) return;
    const from = sourcesOn;
    // An answer for sources that are no longer the ones on is not wanted.
    const update = (change: (pages: LatestPages) => LatestPages) =>
      setLatestPages((pages) => (pages.sources === from ? change(pages) : pages));
    setLatestPages({ sources: from, titles: latest, cursor: latestCursor, loading: true, error: false });
    moreTitles(latestCursor, latest).then(
      ({ items, cursor }) =>
        update((pages) => ({ ...pages, titles: [...(pages.titles ?? latest), ...items], cursor, loading: false })),
      () => update((pages) => ({ ...pages, loading: false, error: true })),
    );
  };

  const shelfElements = useRef(new Map<string, HTMLElement>());
  /** The shelf that was just given more, and how many cards it had. */
  const grown = useRef<{ readonly shelf: string; readonly from: number } | null>(null);
  const loadMoreShelf = (shelf: HomeShelfSection, items: readonly TitleSummary[], page: ShelfPage) => {
    if (!page.cursor || page.loading) return;
    const from = sourcesOn;
    const update = (next: ShelfPage) =>
      setShelfPages((kept) =>
        kept.sources === from ? { sources: from, pages: { ...kept.pages, [shelf.id]: next } } : kept,
      );
    setShelfPages({ sources: from, pages: { ...shelfPages, [shelf.id]: { ...page, loading: true, error: false } } });
    moreTitles(page.cursor, items).then(
      ({ items: added, cursor }) => {
        grown.current = added.length > 0 ? { shelf: shelf.id, from: items.length } : null;
        update({ extra: [...page.extra, ...added], cursor, loading: false, error: false });
      },
      () => update({ ...page, loading: false, error: true }),
    );
  };
  // The first new card takes the place at the start of the shelf.
  useEffect(() => {
    const { shelf, from } = grown.current ?? {};
    grown.current = null;
    const list = shelf && shelfElements.current.get(shelf)?.querySelector<HTMLElement>('ul[data-scroll-memory]');
    const card = list && list.children[from ?? 0];
    if (!card) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollBy({
      left: card.getBoundingClientRect().left - list.children[0]!.getBoundingClientRect().left - list.scrollLeft,
      behavior: reduced ? 'instant' : 'smooth',
    });
  }, [shelfPages]);

  const chart = feedData?.chart ?? [];
  const studios = uniqueNames('studio', shelvesData.studios);
  const compactStudios = studios.length > 0 && studios.length < SHELF_FROM;
  const initialLoading = feed.status === 'loading' && !feedData;
  const nothingToShow =
    feed.status === 'ready' &&
    !shelvesLoading &&
    !spotlightTitle &&
    topFive.length === 0 &&
    curatedShelves.length === 0 &&
    categories.length === 0 &&
    !latestCursor &&
    latest.length === 0 &&
    recommendations.length === 0 &&
    fromFollows.length === 0 &&
    chart.length === 0;

  const failed = shelvesShown.failed && gap === null;
  const trying = feed.refreshing || shelvesQuery.refreshing;
  const { reload: reloadFeed } = feed;
  const { reload: reloadShelves } = shelvesQuery;
  const retry = useCallback(() => {
    reloadFeed();
    reloadShelves();
  }, [reloadFeed, reloadShelves]);
  useEffect(() => (failed && !trying ? tryAgain(retry) : undefined), [failed, trying, retry]);
  // Alone on the page, or in the place of the shelves.
  const failure = failed && (
    <EmptyState
      icon="warning"
      title={t('state.error')}
      size={nothingToShow ? 'page' : 'section'}
      className={nothingToShow ? undefined : styles.section}
      action={
        <Button
          variant={nothingToShow ? 'primary' : 'quiet'}
          busy={trying}
          busyLabel={t('state.loading')}
          onClick={retry}
        >
          {t('action.retry')}
        </Button>
      }
    />
  );

  return (
    <Page backdrop={spotlightTitle?.cover}>
      {enabledVideoSources.length >= 2 && (
        <div className={styles.sourceBar} role="tablist" aria-label={t('home.sources.scope')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeSource === null}
            className={`${styles.sourcePill}${activeSource === null ? ` ${styles.sourcePillActive}` : ''}`}
            onClick={() => setSourceScope(null)}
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
                onClick={() => setSourceScope(source.id)}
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

      {feed.status === 'error' && !feedData && (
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

      {feedData && (
        <>
          {spotlightTitle && (
            <div className={styles.bento}>
              <BentoSpotlight
                title={spotlightTitle}
                kicker={pick ? kickerOf(pick) : undefined}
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
                ratio={coverRatio}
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
                ratio={coverRatio}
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
                ratio={coverRatio}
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

          {shelvesLoading && <ShelvesSkeleton ratio={coverRatio} />}

          {!nothingToShow && failure}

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
                      {followLabel('studio', studio)}
                    </Button>
                  ))}
                </section>
              )}
            </div>
          )}

          {curatedShelves.map(({ shelf, items, page }) => (
            <section
              key={shelf.id}
              ref={(el) => {
                if (el) shelfElements.current.set(shelf.id, el);
                else shelfElements.current.delete(shelf.id);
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
                      className={styles.viewAll}
                    >
                      <span>{t('home.viewAll')}</span>
                      <Icon name="chevronRight" size={14} />
                    </Link>
                  ) : undefined
                }
                ratio={coverRatio}
                more={
                  page.cursor && api.getMoreLatest
                    ? { loading: page.loading, failed: page.error, onMore: () => loadMoreShelf(shelf, items, page) }
                    : undefined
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
                    </>
                  )
                }
              >
                {items.map((title) => (
                  <TitleCard key={title.id} title={title} coverRatio={coverRatio} />
                ))}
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
                    <span className={styles.studioName} title={followLabel('studio', studio)}>
                      {followLabel('studio', studio)}
                    </span>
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

          {(latest.length > 0 || latestCursor) && (
            <section className={styles.section} aria-labelledby="home-latest">
              <SectionHeader id="home-latest" title={t('home.exploreMore')} />
              <Grid labelledBy="home-latest">
                {latest.map((title) => (
                  <TitleCard key={title.id} title={title} coverRatio={coverRatio} />
                ))}
              </Grid>
              {latestCursor && (
                <MoreButton loading={latestPages.loading} failed={latestPages.error} onMore={loadMore} />
              )}
            </section>
          )}

          {nothingToShow && (failure || (sources.status !== 'loading' && <EmptyHome gap={gap} />))}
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

/** The headings of the shelves that show everything, by id. */
const NONE_OPEN: readonly string[] = [];

/**
 * A list of Home under its heading: compact rows while it is short, then a
 * shelf with its controls above the covers. 查看全部 in the heading shows all
 * of it without a way to the shelf's end: a genre has a place of its own for
 * that (`action`), any other list opens where it is, also for Back.
 */
function HomeShelf({
  id,
  title,
  ratio,
  action,
  rows,
  more,
  children,
}: {
  id: string;
  title: string;
  ratio: CoverRatio;
  action?: ReactNode;
  /** What a short list shows in the place of the shelf; an empty fragment when nothing of it is known yet. */
  rows?: ReactNode;
  /** While there is more to read. */
  more?: MoreProps;
  children: ReactNode;
}) {
  const [opened, setOpened] = useKept('home.opened', () => NONE_OPEN);
  if (rows) {
    return (
      <>
        <SectionHeader id={id} title={title} action={action} />
        {rows}
        {more && <MoreButton {...more} />}
      </>
    );
  }
  const open = opened.includes(id);
  const toggle = (open || Children.count(children) + (more ? 1 : 0) > SHELF_FROM) && (
    <button
      type="button"
      className={styles.viewAll}
      aria-expanded={open}
      aria-describedby={id}
      onClick={() => setOpened((now) => (open ? now.filter((other) => other !== id) : [...now, id]))}
    >
      <span>{t(open ? 'home.collapse' : 'home.viewAll')}</span>
      <Icon name="chevronDown" size={14} />
    </button>
  );
  return (
    <>
      <Shelf
        labelledBy={id}
        open={open}
        renderHeader={({ before, after, page }) => (
          <SectionHeader
            id={id}
            title={title}
            action={
              <div className={styles.shelfActions}>
                {action ?? toggle}
                {!open && (before || after) && (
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
        {more && !open && <MoreCard ratio={ratio} {...more} />}
      </Shelf>
      {more && open && <MoreButton {...more} />}
    </>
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
        {items.length > TOP_SHORT && (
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
