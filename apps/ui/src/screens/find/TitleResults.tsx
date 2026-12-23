import { dialogueShare } from '@jfox/subtitle-core';
import { Button } from '../../components/Button';
import { coverRatioFor } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { MoreButton } from '../../components/More';
import { Grid } from '../../components/Shelf';
import { TitleCard, TitleCardSkeleton } from '../../components/TitleCard';
import type { FilterToken, TitleSearchResult, TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { countText } from '../../i18n/format';
import { needsVerification } from '../../lib/apiErrors';
import type { AsyncState } from '../../lib/hooks';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import { clipLabel, foundText, soughtName, type DropSuggestion } from './request';

export interface TitleResultsProps {
  /** The search; `loading` also while the request is still being read. */
  results: AsyncState<TitleSearchResult>;
  onRetry: () => void;
  tokens: readonly FilterToken[];
  /** Extra context in the card's tooltip (see `resultFact`). */
  fact: 'dialogue' | 'released' | 'runtime' | null;
  onMore: () => void;
  loadingMore: boolean;
  /** The titles after the ones shown could not be read. */
  moreFailed: boolean;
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
  const { results, fact } = props;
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
  // Nothing found because a source did not answer is no answer either.
  if (results.status === 'error' || (results.data.total === 0 && results.data.unanswered)) {
    return (
      <EmptyState
        icon="warning"
        title={t('state.error')}
        action={
          <Button variant="primary" busy={results.refreshing} onClick={props.onRetry}>
            {t('action.retry')}
          </Button>
        }
      />
    );
  }
  const { titles, total, hasMore = false } = results.data;

  if (total === 0) return <NoTitles {...props} />;
  return (
    <>
      <Grid label={t('find.tab.titles')}>
        {titles.map((title) => (
          <TitleCard key={title.id} title={title} note={factOf(title, fact)} />
        ))}
      </Grid>
      {(titles.length < total || hasMore) && (
        <MoreButton loading={props.loadingMore} failed={props.moreFailed} onMore={props.onMore} />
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
function NoTitles({
  results,
  tokens,
  drop,
  lineCount,
  onMore,
  loadingMore,
  onRemove,
  onClear,
  onShowLines,
  withoutSources,
}: TitleResultsProps) {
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

  const without = drop && (
    <span className="num">{t('find.none.drop', { label: drop.label, n: foundText(drop.found) })}</span>
  );

  // The sources have more titles than were looked through.
  if (results.data?.hasMore) {
    return (
      <EmptyState
        icon="find"
        title={t('find.none.soFar')}
        detail={without}
        action={
          <Button variant="primary" busy={loadingMore} onClick={onMore}>
            {t('find.none.goOn')}
          </Button>
        }
      />
    );
  }

  const title = tokens.length === 1 ? t('find.none.single') : t('find.none.title', { n: tokens.length });

  // The words may be a line of dialogue rather than a title: then that is where to look.
  if (lineCount > 0) {
    return (
      <EmptyState
        icon="find"
        title={title}
        detail={<span className="num">{countText('find.none.inLines', lineCount)}</span>}
        action={
          <Button variant="primary" onClick={onShowLines}>
            {t('find.none.showLines')}
          </Button>
        }
      />
    );
  }
  // One token: taking it away is starting over.
  if (tokens.length === 1) {
    const name = soughtName(tokens[0]!);
    return (
      <EmptyState
        icon="find"
        title={name === null ? title : t('find.none.named', { name: clipLabel(name) })}
        action={
          <Button variant="primary" onClick={onClear}>
            {t(name === null ? 'find.none.dropAction' : 'find.none.clearSearch')}
          </Button>
        }
      />
    );
  }
  if (drop === undefined) return <EmptyState icon="find" title={title} />;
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
      detail={without}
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
          <TitleCardSkeleton key={i} ratio={ratio} />
        ))}
      </Grid>
    </div>
  );
}
