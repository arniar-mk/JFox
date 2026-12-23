import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { coverRatioFor } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { EpisodeList, EpisodeRow } from '../../components/EpisodeRow';
import { MoreButton, MoreCard } from '../../components/More';
import { Notice } from '../../components/Notice';
import { SectionHeader } from '../../components/SectionHeader';
import { Grid, Shelf } from '../../components/Shelf';
import { Skeleton } from '../../components/Skeleton';
import { TitleCard } from '../../components/TitleCard';
import { TitleList, TitleRow } from '../../components/TitleRow';
import { useApi, useWatched } from '../../data/ApiContext';
import type { Recommendation, TitleDetail, TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { describeReason } from '../../i18n/format';
import { needsVerification } from '../../lib/apiErrors';
import { useAsync, useStable } from '../../lib/hooks';
import { useKept } from '../../lib/kept';
import { useRoute } from '../../lib/navigation';
import { handedOverTitle, landCover } from '../../lib/openTitle';
import { href } from '../../lib/routes';
import { sourceGap } from '../../lib/sourceState';
import { Page } from '../../shell/Page';
import { useCanonicalTitle, useUserState } from '../../state/UserStoreContext';
import { getProgress } from '../../state/userStore';
import { creditNames, pickStream, pickTarget, SHELF_FROM } from './model';
import { Stills } from './Stills';
import { StreamPicker } from './StreamPicker';
import { SubtitleInfo } from './SubtitleInfo';
import { TitleNotFound } from './TitleNotFound';
import { BackButton, TitleHeader, TitleHeaderSkeleton } from './TitleHeader';
import styles from './TitleScreen.module.css';

/** What 显示更多 added to the similar titles. */
interface SimilarPages {
  readonly extra: readonly Recommendation[];
  readonly cursor: string | undefined;
  readonly hasMore: boolean;
  /** Once there is more than a shelf, all of them stand on a grid. */
  readonly expanded: boolean;
  readonly loading: boolean;
  readonly error: boolean;
}

/**
 * Title (#/title/:id): what a work is, what there is to play it with, and what
 * else is like it.
 */
export default function TitleScreen() {
  const api = useApi();
  const { params } = useRoute();
  const id = params.id ?? '';
  // Titles the user hid never show among the similar ones.
  const hidden = useStable(useUserState().hidden);
  const title = useAsync(() => api.getTitle(id, { hidden }), [api, id, hidden]);
  const { reload } = title;
  // What the sources lack, said where there is nothing to play.
  const sources = useWatched('sources', (api) => api.getSources(), []);
  const gap = sources.status === 'ready' ? sourceGap(sources.data) : null;
  // Asked by a code as typed or by an id that was superseded: the profile follows the title's own id.
  useCanonicalTitle(id, title.status === 'ready' ? (title.data?.id ?? null) : null);
  // An import or a sync changes what the library holds for this title.
  useEffect(() => api.watch('subtitle-library', reload), [api, reload]);
  // The similar titles are those for the names known when they were read: with more of them they are read again.
  const names = useStable(title.data ? creditNames(title.data) : null);
  const read = useRef({ data: title.data, names });
  useEffect(() => {
    if (title.data && read.current.data === title.data && read.current.names !== names) reload();
    read.current = { data: title.data, names };
  }, [title.data, names, reload]);

  // Opened from a card: its cover and name stand from the start, and the cover comes in from the card.
  const [known] = useState(() => handedOverTitle(id));
  useLayoutEffect(() => landCover(id), [id]);

  if (title.status === 'loading') {
    return (
      <Page backdrop={known?.cover}>
        <TitleSkeleton known={known} />
      </Page>
    );
  }
  if (title.status === 'error' && needsVerification(title.error)) {
    // Not known yet, and the sources that could tell want their human check: that is seen to on Sources.
    return (
      <Page>
        <BackButton />
        <EmptyState
          icon="sources"
          title={t('title.streams.verify')}
          action={
            <Button variant="primary" icon="sources" href={href.sources()}>
              {t('title.streams.verify.action')}
            </Button>
          }
        />
      </Page>
    );
  }
  if (title.status === 'error') {
    return (
      <Page>
        <BackButton />
        <EmptyState
          icon="warning"
          title={t('state.error')}
          action={
            <Button variant="primary" onClick={reload}>
              {t('action.retry')}
            </Button>
          }
        />
      </Page>
    );
  }
  if (title.data === null) {
    return (
      <Page>
        <BackButton />
        <TitleNotFound id={id} />
      </Page>
    );
  }
  return <TitleView title={title.data} gap={gap} />;
}

function TitleView({ title, gap }: { title: TitleDetail; gap: ReturnType<typeof sourceGap> }) {
  const api = useApi();
  const state = useUserState();
  const target = pickTarget(title, state);
  const episodeId = target.ref.episodeId ?? null;
  const coverRatio = coverRatioFor(title.kind);

  // 相似作品 as far as 显示更多 took them; Back finds them all again.
  const [similar, setSimilar] = useKept<SimilarPages>(`title.similar.${title.id}`, () => ({
    extra: [],
    cursor: undefined,
    hasMore: Boolean(title.hasMoreSimilar),
    expanded: false,
    loading: false,
    error: false,
  }));

  const hiddenSet = new Set(state.hidden);
  const simSeen = new Set<string>();
  const allSimilar: Recommendation[] = [];
  for (const entry of [...title.similar, ...similar.extra]) {
    if (hiddenSet.has(entry.title.id) || simSeen.has(entry.title.id)) continue;
    simSeen.add(entry.title.id);
    allSimilar.push(entry);
  }

  const loadMoreSimilar = () => {
    if (!api.getMoreSimilar || similar.loading) return;
    setSimilar((now) => ({ ...now, loading: true, error: false }));
    api
      .getMoreSimilar({
        id: title.id,
        kind: title.kind,
        exclude: allSimilar.map((item) => item.title.id),
        hidden: state.hidden,
        limit: 12,
        cursor: similar.cursor,
      })
      .then(
        ({ items, nextCursor, hasMore }) =>
          setSimilar((now) => ({
            extra: [...now.extra, ...items],
            cursor: nextCursor,
            hasMore,
            expanded: true,
            loading: false,
            error: false,
          })),
        () => setSimilar((now) => ({ ...now, loading: false, error: true })),
      );
  };

  // Which streams there are follows the sources: one switched off takes its streams with it.
  // And their alignment follows the subtitles: a new revision or an imported file is another thing to align with.
  const revision = target.subtitles?.revision ?? null;
  const streams = useWatched('sources', (api) => api.getStreams({ titleId: title.id, episodeId }), [
    title.id,
    episodeId,
    revision,
  ]);
  const offered = streams.status === 'ready' ? streams.data : null;
  const [chosen, setChosen] = useState<string | null>(null);
  const stream = offered
    ? (offered.find((entry) => entry.id === chosen) ?? pickStream(offered, target.progress?.streamId))
    : null;
  /*
   * Known to be unplayable once the streams have answered with nothing, or
   * the sources that could play it ask for their check: the way on is then
   * the one the streams area offers, not the player.
   */
  const playable =
    !(offered && offered.length === 0) && !(streams.status === 'error' && needsVerification(streams.error));
  const streamId = stream?.id ?? null;

  return (
    <Page backdrop={title.cover}>
      <div className={styles.view}>
        <TitleHeader title={title} target={target} streamId={streamId} playable={playable} />

        <div className={styles.sections}>
          {title.episodes.length > 0 && (
            <section aria-labelledby="title-episodes">
              <SectionHeader id="title-episodes" title={t('title.episodes')} />
              <EpisodeList labelledBy="title-episodes">
                {title.episodes.map((episode) => {
                  const progress = getProgress(state, { titleId: title.id, episodeId: episode.id });
                  return (
                    <EpisodeRow
                      key={episode.id}
                      episode={episode}
                      progress={progress}
                      current={episode.id === episodeId}
                      // No time: the player goes on from where this episode was left, or starts it.
                      to={href.play(title.id, { episode: episode.id })}
                    />
                  );
                })}
              </EpisodeList>
            </section>
          )}

          <div className={styles.pair}>
            <section className={styles.subtitles} aria-labelledby="title-subtitles">
              <SectionHeader id="title-subtitles" title={t('title.subtitles')} />
              <SubtitleInfo title={title} target={target} stream={stream} />
            </section>

            <section className={styles.streams} aria-labelledby="title-streams">
              <SectionHeader
                id="title-streams"
                title={
                  offered && offered.length > 0 && new Set(offered.map((entry) => entry.sourceId)).size >= 2
                    ? `${t('title.streams')} · ${t('title.streams.sourcesCount', {
                        n: new Set(offered.map((entry) => entry.sourceId)).size,
                      })}`
                    : t('title.streams')
                }
                action={
                  offered && offered.length > 0 ? (
                    <Button variant="quiet" onClick={streams.reload}>
                      {t('title.streams.refresh')}
                    </Button>
                  ) : undefined
                }
              />
              {streams.status === 'loading' && (
                <div className={styles.streamsLoading} role="status" aria-label={t('state.loading')}>
                  <Skeleton height={44} radius="md" />
                  <Skeleton height={44} radius="md" />
                  <Skeleton height={44} radius="md" />
                </div>
              )}
              {streams.status === 'error' &&
                (needsVerification(streams.error) ? (
                  // The sources that could play it want their human check: that is seen to on Sources.
                  <Notice
                    tone="attention"
                    title={t('title.streams.verify')}
                    action={<Button href={href.sources()}>{t('title.streams.verify.action')}</Button>}
                  />
                ) : (
                  <EmptyState
                    size="section"
                    icon="warning"
                    title={t('state.error')}
                    action={<Button onClick={streams.reload}>{t('action.retry')}</Button>}
                  />
                ))}
              {offered && offered.length === 0 && (
                // None installed, none on, or none of those on has it.
                <EmptyState
                  size="section"
                  icon="sources"
                  title={t(
                    gap === 'none' ? 'title.sources.none' : gap === 'off' ? 'title.sources.off' : 'title.streams.empty',
                  )}
                  action={
                    <Button href={href.sources()}>
                      {t(gap === 'none' ? 'title.sources.add' : 'title.sources.manage')}
                    </Button>
                  }
                />
              )}
              {offered && offered.length > 0 && (
                <StreamPicker
                  streams={offered}
                  selectedId={streamId}
                  onSelect={setChosen}
                  target={target.ref}
                  subtitles={target.subtitles}
                  labelledBy="title-streams"
                />
              )}
            </section>
          </div>

          {title.stills.length > 0 && <Stills titleId={title.id} stills={title.stills} />}

          {(allSimilar.length > 0 || (similar.hasMore && api.getMoreSimilar)) && (
            <section aria-labelledby="title-similar">
              <SectionHeader id="title-similar" title={t('title.similar')} />
              {similar.expanded ? (
                <>
                  <Grid labelledBy="title-similar">
                    {allSimilar.map(({ title: other, reason }) => (
                      <TitleCard key={other.id} title={other} note={describeReason(reason)} coverRatio={coverRatio} />
                    ))}
                  </Grid>
                  {similar.hasMore && api.getMoreSimilar && (
                    <MoreButton loading={similar.loading} failed={similar.error} onMore={loadMoreSimilar} />
                  )}
                </>
              ) : allSimilar.length < SHELF_FROM ? (
                <>
                  {allSimilar.length > 0 && (
                    <TitleList labelledBy="title-similar">
                      {allSimilar.map(({ title: other, reason }) => (
                        <TitleRow key={other.id} title={other} detail={describeReason(reason)} />
                      ))}
                    </TitleList>
                  )}
                  {similar.hasMore && api.getMoreSimilar && (
                    <MoreButton loading={similar.loading} failed={similar.error} onMore={loadMoreSimilar} />
                  )}
                </>
              ) : (
                <Shelf labelledBy="title-similar" coverRatio={coverRatio}>
                  {allSimilar.map(({ title: other, reason }) => (
                    <TitleCard key={other.id} title={other} note={describeReason(reason)} coverRatio={coverRatio} />
                  ))}
                  {similar.hasMore && api.getMoreSimilar && (
                    <MoreCard
                      ratio={coverRatio}
                      loading={similar.loading}
                      failed={similar.error}
                      onMore={loadMoreSimilar}
                    />
                  )}
                </Shelf>
              )}
            </section>
          )}
        </div>
      </div>
    </Page>
  );
}

function TitleSkeleton({ known }: { known: TitleSummary | null }) {
  return (
    <div className={styles.view}>
      <TitleHeaderSkeleton known={known} />
      <div className={styles.sections} role="status" aria-label={t('state.loading')}>
        <div className={styles.pair}>
          <div className={styles.subtitles}>
            <Skeleton width={44} height={22} className={styles.skeletonHeading} />
            <Skeleton width="min(100%, 180px)" height={15} />
          </div>
          <div className={styles.streams}>
            <Skeleton width={88} height={22} className={styles.skeletonHeading} />
            <div className={styles.streamsLoading}>
              <Skeleton height={44} radius="md" />
              <Skeleton height={44} radius="md" />
              <Skeleton height={44} radius="md" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
