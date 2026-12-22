import { useRef, useState, type DragEvent } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { MenuButton } from '../../components/Menu';
import { SectionHeader } from '../../components/SectionHeader';
import { TitleList, TitleRow } from '../../components/TitleRow';
import { useToast } from '../../components/Toast';
import { useApi } from '../../data/ApiContext';
import type { ContentKind, ImportedSubtitles } from '../../data/types';
import { t } from '../../i18n';
import { formatCount, formatMoment, languageName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { href } from '../../lib/routes';
import { SUBTITLE_EXTENSIONS, sortLocalFiles } from '../../state/localPlayback';
import { episodeKey, RowSkeleton, useEpisodes, useFoldedRows } from './rows';
import styles from './SubtitlesScreen.module.css';
import { rowLead } from './text';
import type { LibraryState } from './useLibrary';

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/**
 * Subtitle files of one's own: bind one to a title, or play a local video
 * with its own subtitles, and under them the files imported on this device.
 * Beside a central library (`synced`) this is for the titles it has nothing
 * for; without one it is the whole of the screen. A file can also be dropped
 * here (the screen takes it; the section lights up while one is over it).
 * A paired phone lists what was imported and plays a video of its own.
 */
export function LocalSubtitles({
  library,
  kind,
  synced,
  manage,
  onFiles,
}: {
  library: LibraryState;
  kind: ContentKind;
  /** There is a central library above this section. */
  synced: boolean;
  /** This client is the computer (`useIsComputer`): only there is a file imported or removed. */
  manage: boolean;
  onFiles: (files: File[]) => void;
}) {
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  // How deep inside the section the dragged files are: entering a child comes before leaving its parent.
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const imported = library.status === 'ready' ? library.data.imported.filter((entry) => entry.title.kind === kind) : [];

  // The picker asks for .srt and .vtt; a system picker may still hand over something else.
  const pick = (list: FileList | null) => {
    const files = [...(list ?? [])];
    const subtitle = sortLocalFiles(files).subtitles[0];
    if (subtitle) onFiles([subtitle]);
    else if (files.length > 0) toast(t('subtitles.import.rejected'));
  };

  const leave = () => {
    depth.current = 0;
    setOver(false);
  };

  const actions = (
    <div className={styles.localActions}>
      {manage && (
        <Button variant={synced ? 'quiet' : 'primary'} icon="import" onClick={() => picker.current?.click()}>
          {t('subtitles.import')}
        </Button>
      )}
      <Button icon="play" href={href.playLocal()}>
        {t('subtitles.local.open')}
      </Button>
    </div>
  );
  const titles = new Set(imported.map((entry) => entry.title.id)).size;
  const heading = synced
    ? t('subtitles.missing')
    : titles > 0
      ? t('subtitles.imported.count', { n: formatCount(titles) })
      : t('subtitles.imported');

  return (
    <section
      className={cx(styles.local, !synced && styles.alone, over && styles.dropping)}
      aria-label={heading}
      onDragEnter={(event) => {
        if (!manage || !carriesFiles(event)) return;
        depth.current += 1;
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!carriesFiles(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      // The drop goes on to the screen, which takes the files.
      onDrop={leave}
    >
      {!synced && library.status === 'error' ? (
        <EmptyState
          icon="warning"
          title={t('state.error')}
          action={
            <Button variant="primary" onClick={library.reload}>
              {t('action.retry')}
            </Button>
          }
        />
      ) : !synced && library.status === 'ready' && imported.length === 0 ? (
        <EmptyState
          icon="subtitles"
          title={t('subtitles.none')}
          detail={manage ? undefined : t('subtitles.elsewhere')}
          action={actions}
        />
      ) : (
        <>
          <SectionHeader className={styles.localHeader} title={heading} action={actions} />
          {!synced && library.status === 'loading' && (
            <TitleList label={t('state.loading')}>
              {Array.from({ length: 4 }, (_, i) => (
                <RowSkeleton key={i} />
              ))}
            </TitleList>
          )}
          {imported.length > 0 && <ImportedList imported={imported} manage={manage} />}
        </>
      )}
      <input
        ref={picker}
        type="file"
        hidden
        tabIndex={-1}
        accept={SUBTITLE_EXTENSIONS.join(',')}
        onChange={(event) => {
          pick(event.target.files);
          event.target.value = '';
        }}
      />
    </section>
  );
}

/** Subtitle files imported on this device, most recent first. Each row opens its title; on the computer its menu removes the import. */
function ImportedList({ imported, manage }: { imported: readonly ImportedSubtitles[]; manage: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [measure, folded] = useFoldedRows();
  const episodes = useEpisodes(imported.filter((entry) => entry.target.episodeId).map((entry) => entry.title.id));

  const remove = async (entry: ImportedSubtitles, trigger: HTMLElement | null) => {
    // The row goes: the focus moves to the row after it, else the one before, else 导入字幕 above.
    const row = trigger?.closest('li');
    const next =
      (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('a') ??
      row?.closest('section')?.querySelector<HTMLElement>('button') ??
      null;
    try {
      await api.removeImportedSubtitles(entry.target);
      next?.focus();
      toast(t('subtitles.imported.removed'));
    } catch {
      toast(t('subtitles.imported.removeFailed'));
    }
  };

  return (
    <div ref={measure}>
      <TitleList label={t('subtitles.imported')} endWidth={manage ? 84 : undefined}>
        {imported.map((entry) => {
          const episodeId = entry.target.episodeId ?? null;
          const episode = episodeId ? (episodes.get(episodeKey(entry.title.id, episodeId)) ?? null) : null;
          const fact = t('subtitles.imported.detail', {
            language: languageName(entry.language),
            n: formatCount(entry.cueCount),
          });
          return (
            <TitleRow
              key={`${entry.title.id}#${episodeId ?? ''}`}
              title={entry.title}
              episodeId={episodeId}
              lead={rowLead(entry.title, episode, fact, folded)}
              detail={fact}
              subtitles={episode ? episode.subtitles : undefined}
              trailing={formatMoment(entry.importedAt)}
              actions={
                manage && (
                  <MenuButton
                    label={t('action.more')}
                    size="sm"
                    align="end"
                    items={[{ value: 'remove', label: t('subtitles.imported.remove'), icon: 'trash' }]}
                    onSelect={(_, trigger) => void remove(entry, trigger)}
                  />
                )
              }
            />
          );
        })}
      </TitleList>
    </div>
  );
}
