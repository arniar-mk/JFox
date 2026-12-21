import { useEffect, useRef } from 'react';
import { dialogueShare } from '@jfox/subtitle-core';
import { Button } from '../../components/Button';
import { coverRatioFor } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { Grid } from '../../components/Shelf';
import { HomeCardSkeleton, TitleCard } from '../../components/TitleCard';
import type { FilterToken, TitleSearchResult, TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { formatCount } from '../../i18n/format';
import { needsVerification } from '../../lib/apiErrors';
import type { AsyncState } from '../../lib/hooks';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import type { DropSuggestion } from './request';
import styles from './TitleResults.module.css';

export interface TitleResultsProps {
  /** The search; `loading` also while the request is still being read. */
  results: AsyncState<TitleSearchResult>;
  onRetry: () => void;
  tokens: readonly FilterToken[];
  /** Extra context in the card's tooltip (see `resultFact`). */
  fact: 'dialogue' | 'released' | 'runtime' | null;
  onMore: () => void;
  /**
   * With no results: the token to give up, with its label. `undefined` while
   * that is being worked out, `null` when no single token brings results back.
   */
  drop: (DropSuggestion & { readonly label: string }) | null | undefined;
  /** With no results: lines of dialogue that do match, if any. */
  lineCount: number;
  onRemove: (index: number) => void;
  onClear: () => void;
  onShowLines: () => void;
  /** No source is on: `none`, there is none at all; `off`, every one is switched off. `null`: some source is on. */
  withoutSources: 'none' | 'off' | null;
}

/** The 作品 tab: the titles that match every token, as cards on the shelf grid. */
export function TitleResults(props: TitleResultsProps) {
  const { results, fact, onMore } = props;
  const readyData = results.status === 'ready' ? results.data : undefined;
  const hasMore = readyData ? readyData.titles.length < readyData.total || readyData.hasMore === true : false;
  const refreshing = results.refreshing;
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = sentinelRef.current;
    if (!target || !hasMore || refreshing) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onMore();
      },
      { rootMargin: '600px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, onMore, refreshing]);

  if (results.status === 'loading') return <TitleSkeleton />;
  // The sources were asked and want their human check: where that is seen to is Sources.
  if (results.status === 'error' && needsVerification(results.error)) {
    return (
      <EmptyState
        size="section"
        icon="sources"
        title={t('find.verify.title')}
        action={<Button href={href.sources()}>{t('find.verify.action')}</Button>}
      />
    );
  }
  if (results.status === 'error') {
    return (
      <EmptyState
        icon="warning"
        title={t('state.error')}
        action={
          <Button variant="primary" onClick={props.onRetry}>
            {t('action.retry')}
          </Button>
        }
      />
    );
  }
  const { titles, total } = results.data;

  if (total === 0) return <NoTitles {...props} />;
  return (
    <>
      <Grid label={t('find.tab.titles')}>
        {titles.map((title) => (
          <TitleCard variant="home" key={title.id} title={title} note={factOf(title, fact)} />
        ))}
      </Grid>
      {hasMore && (
        <div ref={sentinelRef} className={styles.more}>
          <Button onClick={props.onMore} disabled={refreshing}>
            {refreshing ? t('state.loading') : t('find.more')}
          </Button>
        </div>
      )}
    </>
  );
}

function factOf(title: TitleSummary, fact: TitleResultsProps['fact']): string | undefined {
  if (fact === 'released') {
    const date = /^(\d{4})-(\d{2})/.exec(title.releaseDate ?? '');
    return date ? t('find.fact.released', { y: date[1]!, m: Number(date[2]) }) : undefined;
  }
  if (fact === 'dialogue' && title.subtitles) {
    const share = dialogueShare(title.subtitles.band, title.subtitles.durationMs);
    return t('find.fact.dialogue', { percent: Math.round(share * 100) });
  }
  if (fact === 'runtime' && title.runtimeMinutes !== null && title.runtimeMinutes > 0) {
    return t('find.fact.runtime', { n: title.runtimeMinutes });
  }
  return undefined;
}

/** Nothing matches: says so in terms of the tokens, and names the one to give up. */
function NoTitles({ tokens, drop, lineCount, onRemove, onClear, onShowLines, withoutSources }: TitleResultsProps) {
  // Titles come from sources: with none on, adding (or switching on) one is the way to any result.
  if (withoutSources) {
    return (
      <EmptyState
        icon="sources"
        title={t(withoutSources === 'none' ? 'find.none.noSources' : 'find.none.sourcesOff')}
        action={
          <Button variant="primary" icon="sources" href={href.sources()}>
            {t('find.none.addSources')}
          </Button>
        }
      />
    );
  }
  if (tokens.length === 0) return <EmptyState icon="find" title={t('find.none.catalog')} />;

  const title = tokens.length === 1 ? t('find.none.single') : t('find.none.title', { n: tokens.length });

  // The words may be a line of dialogue rather than a title: then that is where to look.
  if (lineCount > 0) {
    return (
      <EmptyState
        icon="find"
        title={title}
        detail={<span className="num">{t('find.none.inLines', { n: formatCount(lineCount) })}</span>}
        action={
          <Button variant="primary" onClick={onShowLines}>
            {t('find.none.showLines')}
          </Button>
        }
      />
    );
  }
  // One token: taking it away is not a suggestion, it is starting over.
  if (tokens.length === 1 || drop === undefined) return <EmptyState icon="find" title={title} />;
  if (drop === null) {
    return (
      <EmptyState
        icon="find"
        title={title}
        detail={t('find.none.stuck')}
        action={
          <Button variant="primary" onClick={onClear}>
            {t('find.none.clear')}
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      icon="find"
      title={title}
      detail={<span className="num">{t('find.none.drop', { label: drop.label, n: formatCount(drop.total) })}</span>}
      action={
        <Button variant="primary" onClick={() => onRemove(drop.index)}>
          {t('find.none.dropAction')}
        </Button>
      }
    />
  );
}

function TitleSkeleton() {
  const { kind } = useContentKind();
  const ratio = coverRatioFor(kind);
  return (
    <div role="status" aria-label={t('state.loading')}>
      <Grid>
        {Array.from({ length: 12 }, (_, i) => (
          <HomeCardSkeleton key={i} ratio={ratio} />
        ))}
      </Grid>
    </div>
  );
}
