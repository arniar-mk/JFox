import { EmptyState } from '../../components/EmptyState';
import { SectionHeader } from '../../components/SectionHeader';
import { TitleList, TitleRow } from '../../components/TitleRow';
import type { ContentKind } from '../../data/types';
import { t } from '../../i18n';
import { formatMoment } from '../../i18n/format';
import { episodeKey, RowSkeleton, useEpisodes, useFoldedRows } from './rows';
import styles from './SubtitlesScreen.module.css';
import { describeChange, rowLead } from './text';
import type { LibraryState } from './useLibrary';

/** What the library changed lately, newest first, for the content kind in view. Each row opens its title. */
export function RecentUpdates({ library, kind }: { library: LibraryState; kind: ContentKind }) {
  const recent = library.status === 'ready' ? library.data.recent.filter((update) => update.title.kind === kind) : [];
  const episodes = useEpisodes(recent.filter((update) => update.episodeId !== null).map((update) => update.title.id));
  const [measure, folded] = useFoldedRows();

  // Before the first sync there is nothing to list, and nothing to say about it.
  if (library.status === 'error') return null;
  if (library.status === 'ready' && library.data.lastSyncedAt === null) return null;

  return (
    <section ref={measure} className={styles.section} aria-labelledby="subtitles-recent">
      <SectionHeader id="subtitles-recent" title={t('subtitles.recent')} />
      {library.status === 'loading' ? (
        <TitleList label={t('state.loading')}>
          {Array.from({ length: 4 }, (_, i) => (
            <RowSkeleton key={i} />
          ))}
        </TitleList>
      ) : recent.length === 0 ? (
        <EmptyState size="section" title={t('subtitles.recent.none')} />
      ) : (
        <TitleList labelledBy="subtitles-recent" endWidth={84}>
          {recent.map((update) => {
            const episode = update.episodeId
              ? (episodes.get(episodeKey(update.title.id, update.episodeId)) ?? null)
              : null;
            const change = describeChange(update);
            return (
              <TitleRow
                key={`${update.title.id}#${update.episodeId ?? ''}#${update.revision}`}
                title={update.title}
                episodeId={update.episodeId}
                lead={rowLead(update.title, episode, change, folded)}
                detail={t('subtitles.change.revision', { change, n: update.revision })}
                subtitles={episode ? episode.subtitles : undefined}
                trailing={formatMoment(update.at)}
              />
            );
          })}
        </TitleList>
      )}
    </section>
  );
}
