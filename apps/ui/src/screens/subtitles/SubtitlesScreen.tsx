import { useCallback, useState, type DragEvent } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { useToast } from '../../components/Toast';
import { t } from '../../i18n';
import { navigate } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useCapabilities, useContentKind, useIsComputer } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { setLocalSession, sortLocalFiles } from '../../state/localPlayback';
import { ImportDrawer } from './ImportDrawer';
import { subtitleFiles } from './importDraft';
import { after, putFirst, type ImportQueue } from './importQueue';
import { LocalSubtitles } from './LocalSubtitles';
import { RecentUpdates } from './RecentUpdates';
import styles from './SubtitlesScreen.module.css';
import { SyncSchedule } from './SyncSchedule';
import { SyncStatus } from './SyncStatus';
import { useLibrary } from './useLibrary';

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/**
 * Subtitle library (#/subtitles): the subtitle files the user imported,
 * each bound to a title. Where the build has a central library as well
 * (`subtitleSync`), subtitles are made there and only downloaded: the screen
 * then leads with how current the local copy is, syncs it, says when it
 * syncs on its own and lists what changed lately, and importing is for the
 * titles it has nothing for. There is no upload anywhere. Which languages
 * show is chosen in Settings and in the player. A paired phone reads the
 * library; what is in it is decided on the computer.
 */
export default function SubtitlesScreen() {
  // Without the library (a backend that has none yet) only a local video with its own subtitles is left.
  if (!useCapabilities().subtitles) {
    return (
      <Page>
        <EmptyState
          icon="subtitles"
          title={t('subtitles.unavailable')}
          action={
            <Button variant="primary" icon="play" href={href.playLocal()}>
              {t('subtitles.local.open')}
            </Button>
          }
        />
      </Page>
    );
  }
  return <Library />;
}

function Library() {
  const library = useLibrary();
  const synced = useCapabilities().subtitleSync;
  const manage = useIsComputer();
  const { kind } = useContentKind();
  const toast = useToast();
  const [queue, setQueue] = useState<ImportQueue<File>>({ files: [], turn: 0 });
  const file = queue.files[0] ?? null;

  const receive = useCallback(
    (files: readonly File[]) => {
      const { video, subtitles } = sortLocalFiles(files);
      if (video) {
        // A video is for the player: it takes the subtitle files that came with it.
        setLocalSession({ video, subtitles });
        navigate(href.playLocal());
        return;
      }
      const added = subtitleFiles(files);
      if (added.length > 0) setQueue((previous) => putFirst(previous, added));
      else if (files.length > 0) toast(t('subtitles.import.rejected'));
    },
    [toast],
  );

  // A file dropped anywhere on the screen is taken; the part about files of one's own lights up while one is over it.
  const onDrop = (event: DragEvent) => {
    if (event.defaultPrevented || !carriesFiles(event)) return;
    event.preventDefault();
    receive([...event.dataTransfer.files]);
  };

  return (
    <Page title={t('subtitles.title')}>
      <div
        className={styles.screen}
        onDragOver={(event) => {
          if (manage && carriesFiles(event)) event.preventDefault();
        }}
        onDrop={manage ? onDrop : undefined}
      >
        {synced && (
          <>
            <div className={styles.lead}>
              <SyncStatus library={library} manage={manage} />
              {manage && <SyncSchedule />}
            </div>
            <RecentUpdates library={library} kind={kind} />
          </>
        )}
        <LocalSubtitles library={library} kind={kind} synced={synced} manage={manage} onFiles={receive} />

        <ImportDrawer
          key={queue.turn}
          file={file}
          waiting={Math.max(0, queue.files.length - 1)}
          kind={kind}
          onNext={() => setQueue((previous) => after(previous, file))}
          onClose={() => setQueue((previous) => ({ ...previous, files: [] }))}
          onAnother={receive}
        />
      </div>
    </Page>
  );
}
