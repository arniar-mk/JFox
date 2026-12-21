import { useRef, useState, type DragEvent } from 'react';
import { Button } from '../../components/Button';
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
import { episodeKey, useEpisodes, useFoldedRows } from './rows';
import styles from './SubtitlesScreen.module.css';
import { rowLead } from './text';
import type { LibraryState } from './useLibrary';

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/**
 * For titles the library has nothing for: bind a subtitle file of one's own
 * to a title, or play a local video with its own subtitles. Under them, the
 * files imported on this device. A file can also be dropped here (the screen
 * takes it; the section lights up while one is over it).
 */
export function LocalSubtitles({
  library,
  kind,
  onFiles,
}: {
  library: LibraryState;
  kind: ContentKind;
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

  return (
    <section
      className={cx(styles.local, over && styles.dropping)}
      aria-labelledby="subtitles-missing"
      onDragEnter={(event) => {
        if (!carriesFiles(event)) return;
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
      <SectionHeader
        id="subtitles-missing"
        className={styles.localHeader}
        title={t('subtitles.missing')}
        action={
          <div className={styles.localActions}>
            <Button icon="import" onClick={() => picker.current?.click()}>
              {t('subtitles.import')}
            </Button>
            <Button icon="play" href={href.playLocal()}>
              {t('subtitles.local.open')}
            </Button>
          </div>
        }
      />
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
      {imported.length > 0 && <ImportedList imported={imported} />}
    </section>
  );
}

/** Subtitle files imported on this device, most recent first. Each row opens its title; its menu removes the import. */
function ImportedList({ imported }: { imported: readonly ImportedSubtitles[] }) {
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
      <TitleList label={t('subtitles.imported')} endWidth={84}>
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
              lead={rowLead(entry.title, episode, fact, folded)}
              detail={fact}
              subtitles={episode ? episode.subtitles : undefined}
              trailing={formatMoment(entry.importedAt)}
              actions={
                <MenuButton
                  label={t('action.more')}
                  size="sm"
                  align="end"
                  items={[{ value: 'remove', label: t('subtitles.imported.remove'), icon: 'trash' }]}
                  onSelect={(_, trigger) => void remove(entry, trigger)}
                />
              }
            />
          );
        })}
      </TitleList>
    </div>
  );
}
