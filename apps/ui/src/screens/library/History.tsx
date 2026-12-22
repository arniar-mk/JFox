import { useState } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { MenuButton, type MenuEntry } from '../../components/Menu';
import { SectionHeader } from '../../components/SectionHeader';
import { TitleList, TitleRow } from '../../components/TitleRow';
import { useToast } from '../../components/Toast';
import { playableKey, type TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { formatClock, formatCount, formatEpisode, formatMoment, titleName } from '../../i18n/format';
import { navigate } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import { useUserState, useUserStore } from '../../state/UserStoreContext';
import { useControlSize } from './controlSize';
import { keepFocusNear } from './focus';
import { IncognitoNotice } from './IncognitoNotice';
import { placesOf, restartHref, resumeHref, unitsOf, type HistoryEntry } from './libraryData';
import styles from './LibraryScreen.module.css';
import { rowEndWidth, RowSkeleton } from './rows';
import type { TitleLookup } from './useLibraryTitles';

/** Lines shown at first, and added by each press of "更早的记录". */
const PAGE = 20;

type RowAction = 'details' | 'restart' | 'remove';

export interface HistoryProps {
  history: readonly HistoryEntry[];
  titles: TitleLookup;
  id: string;
  /** Nothing new is recorded meanwhile: said at the top of the section. */
  incognito: boolean;
}

/**
 * 最近看过: one line per title, most recent first, with where it stopped on
 * its dialogue band. The play button goes on from there (while positions are
 * not remembered it starts over, and no place is named); the menu removes
 * the line (the toast puts it back); "清除" empties the list after asking.
 */
export function History({ history, titles, id, incognito }: HistoryProps) {
  const store = useUserStore();
  const toast = useToast();
  const { kind } = useContentKind();
  const [shown, setShown] = useState(PAGE);
  const [confirming, setConfirming] = useState(false);
  const headingId = `${id}-title`;
  const firstControl = () => document.getElementById(id)?.querySelector<HTMLElement>('a[href], button');

  const remove = (entry: HistoryEntry, title: TitleSummary, item: Element | null) => {
    // Where each of its units sat, so that "undo" puts the line back where it was, progress and all.
    const places = placesOf(store.getState().history, entry);
    keepFocusNear(item, firstControl);
    for (const unit of unitsOf(entry)) store.removeFromHistory(unit);
    toast({
      message: t('library.history.removed', { name: titleName(title) }),
      action: {
        label: t('action.undo'),
        onAction: () => {
          // A unit played again meanwhile has a newer place of its own.
          const { progress } = store.getState();
          for (const { unit, index } of places) if (!(playableKey(unit) in progress)) store.restoreHistory(unit, index);
        },
      },
    });
  };

  const clear = () => {
    setConfirming(false);
    keepFocusNear(null, firstControl);
    // Only the kind on screen: what the list showed is what is cleared.
    store.clearHistory(kind);
    toast(t('library.history.cleared'));
  };

  return (
    <section id={id} className={styles.section} aria-labelledby={headingId}>
      <SectionHeader
        id={headingId}
        title={t('library.history')}
        className={history.length > 0 ? styles.headerWithAction : undefined}
        action={
          history.length > 0 && (
            <Button aria-label={t('library.history.clear.label')} onClick={() => setConfirming(true)}>
              {t('library.history.clear')}
            </Button>
          )
        }
      />
      {incognito && <IncognitoNotice />}
      {history.length === 0 ? (
        // While nothing is being recorded, the notice above already says why the list is empty.
        !incognito && (
          <EmptyState
            size="section"
            icon="history"
            title={t('library.empty.history')}
            action={<Button href={href.home()}>{t('library.empty.home')}</Button>}
          />
        )
      ) : (
        <>
          <TitleList labelledBy={headingId} endWidth={rowEndWidth()}>
            {history.slice(0, shown).map((entry) => (
              <HistoryRow key={entry.titleId} entry={entry} titles={titles} onRemove={remove} />
            ))}
          </TitleList>
          {history.length > shown && (
            <div className={styles.more}>
              <Button onClick={() => setShown(shown + PAGE)}>{t('library.history.earlier')}</Button>
            </div>
          )}
        </>
      )}

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('library.history.clear.title')}
        actions={
          <>
            <Button onClick={() => setConfirming(false)}>{t('action.cancel')}</Button>
            <Button variant="primary" onClick={clear}>
              {t('library.history.clear')}
            </Button>
          </>
        }
      >
        <p>{t('library.history.clear.detail', { n: formatCount(history.length) })}</p>
      </Dialog>
    </section>
  );
}

function HistoryRow({
  entry,
  titles,
  onRemove,
}: {
  entry: HistoryEntry;
  titles: TitleLookup;
  onRemove: (entry: HistoryEntry, title: TitleSummary, item: Element | null) => void;
}) {
  const size = useControlSize();
  const { rememberPosition } = useUserState().preferences;
  const { latest } = entry;
  const resumable = rememberPosition && !latest.completed;
  const title = titles.get(entry.titleId);
  if (!title) return <RowSkeleton />;

  // A line about an episode shows that episode: its label under the name, its own band.
  const episode = latest.episodeId ? titles.episodes(title.id).find((e) => e.id === latest.episodeId) : undefined;
  const watchedAt = latest.updatedAt > 0 ? formatMoment(new Date(latest.updatedAt).toISOString()) : null;

  // What is left of a title the catalogue no longer has can only be taken off the list.
  const known = titles.known(entry.titleId);
  const items: MenuEntry<RowAction>[] = [
    ...(known ? [{ value: 'details' as const, label: t('action.details'), icon: 'info' as const }] : []),
    ...(known && resumable
      ? [{ value: 'restart' as const, label: t('library.history.restart'), icon: 'refresh' as const }]
      : []),
    ...(known ? ['separator' as const] : []),
    { value: 'remove', label: t('library.history.remove'), icon: 'trash' },
  ];

  return (
    <TitleRow
      title={title}
      lead={episode ? formatEpisode(episode) : undefined}
      subtitles={episode ? episode.subtitles : undefined}
      episodeId={latest.episodeId}
      saysWatched
      trailing={
        <span className={styles.when}>
          {latest.completed && <span>{t('episode.watched')}</span>}
          {resumable && (
            <>
              <span className={styles.whenFull}>{t('band.position', { time: formatClock(latest.positionMs) })}</span>
              {/* Where a line is narrow, the bar on the cover says "watched to"; the time alone is enough. */}
              <span className={styles.whenShort}>{formatClock(latest.positionMs)}</span>
            </>
          )}
          {watchedAt && <span className={styles.whenDate}>{watchedAt}</span>}
        </span>
      }
      actions={
        <span className={styles.rowActions}>
          {known && (
            <IconButton
              variant="plain"
              size={size}
              icon="play"
              label={t(latest.completed ? 'library.history.restart' : resumable ? 'action.resume' : 'action.play')}
              href={resumeHref(latest)}
            />
          )}
          <MenuButton
            label={t('action.more')}
            size={size}
            align="end"
            items={items}
            onSelect={(action, anchor) => {
              if (action === 'details') navigate(href.title(title.id));
              else if (action === 'restart') navigate(restartHref(latest));
              else onRemove(entry, title, anchor?.closest('li') ?? null);
            }}
          />
        </span>
      }
    />
  );
}
