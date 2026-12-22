import { useEffect, useRef } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { MetaLine } from '../../components/MetaLine';
import { Progress } from '../../components/Progress';
import { Skeleton } from '../../components/Skeleton';
import { StatusDot, type StatusTone } from '../../components/StatusDot';
import { t } from '../../i18n';
import { formatBytes, formatCount, formatMoment, spaceBefore } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { syncLine, syncPhase, type SyncLine } from './library';
import styles from './SyncStatus.module.css';
import type { LibraryState } from './useLibrary';

/**
 * The lead of the screen, on the rhythm of the Home lead: a quiet line, the
 * large figure, the facts, then the action with what it is doing beside it.
 * Before the first sync there is no figure: the line says so, over the action.
 * A paired phone (`manage` false) has no action, only what is being done.
 */
export function SyncStatus({ library, manage }: { library: LibraryState; manage: boolean }) {
  const syncing = library.status === 'ready' && syncPhase(library.data, library.starting) === 'syncing';
  const keepFocus = useKeptFocus(syncing);

  // The region is named by a heading only a screen reader sees, not by the figure.
  const headingId = 'subtitles-status-heading';
  const heading = (
    <h2 id={headingId} className="visually-hidden">
      {t('subtitles.status')}
    </h2>
  );

  if (library.status === 'loading') return <SyncStatusSkeleton />;
  if (library.status === 'error') {
    return (
      <section id="subtitles-status" className={styles.status} aria-labelledby={headingId}>
        {heading}
        <EmptyState
          size="section"
          icon="warning"
          title={t('state.error')}
          action={<Button onClick={library.reload}>{t('action.retry')}</Button>}
        />
      </section>
    );
  }

  const status = library.data;
  const phase = syncPhase(status, library.starting);
  const line = syncLine(status, library.starting);

  return (
    <section id="subtitles-status" className={styles.status} aria-labelledby={headingId}>
      {heading}
      {status.indexRevision === null ? (
        // Nothing held yet: no figure to lead with, only that.
        <p className={styles.never}>{t('subtitles.never')}</p>
      ) : (
        <>
          <p className={styles.kicker}>{t('subtitles.synced')}</p>
          <p className={styles.count}>
            <span className="num">{formatCount(status.titleCount)}</span>
            <span className={styles.unit}>{t('subtitles.count.unit')}</span>
          </p>
          <MetaLine
            items={[
              { text: t('subtitles.size', { size: formatBytes(status.sizeBytes) }), numeric: true },
              status.lastSyncedAt !== null && {
                text: t('subtitles.lastSync', { when: formatMoment(status.lastSyncedAt) }),
                numeric: true,
              },
              { text: t('subtitles.index', { n: status.indexRevision }), numeric: true },
            ]}
          />
        </>
      )}

      <div className={styles.actions}>
        {/* During a sync the line beside the button says how far it is; the button is only turned off. */}
        {manage && (
          <Button
            ref={keepFocus.button}
            variant="primary"
            size="lg"
            icon="refresh"
            disabled={syncing}
            onClick={() => {
              keepFocus.remember();
              library.sync();
            }}
          >
            {t(phase === 'failed' ? 'subtitles.syncAgain' : 'subtitles.syncNow')}
          </Button>
        )}
        {/* Always in place, so that what it comes to say is read out. */}
        <div className={styles.state} role="status">
          {line && <StateLine line={line} />}
        </div>
      </div>
    </section>
  );
}

/**
 * The sync button turns itself off while the sync runs, which takes the focus
 * away from it. When it comes back on and the focus is still nowhere, the
 * focus returns to it, so a keyboard can press it again where it was.
 */
function useKeptFocus(off: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const had = useRef(false);
  useEffect(() => {
    if (off || !had.current) return;
    had.current = false;
    const now = document.activeElement;
    if (now === null || now === document.body) button.current?.focus();
  }, [off]);
  return {
    button,
    remember: () => {
      had.current = document.activeElement === button.current;
    },
  };
}

function StateLine({ line }: { line: SyncLine }) {
  const { tone, text, detail } = describe(line);
  return (
    <>
      <StatusDot tone={tone} className={styles.dot} />
      <p className={styles.stateText}>
        {text}
        {line.kind === 'syncing' && line.progress !== null && (
          // The bar says how far; the figure is not read out with every step.
          <span className={cx(styles.figure, 'num')} aria-hidden="true">
            {t('subtitles.percent', { n: Math.round(line.progress * 100) })}
          </span>
        )}
      </p>
      {detail && <p className={cx(styles.stateDetail, 'num')}>{detail}</p>}
      {line.kind === 'syncing' && (
        <Progress className={styles.progress} value={line.progress} label={t('subtitles.syncProgress')} />
      )}
    </>
  );
}

function describe(line: SyncLine): { tone: StatusTone; text: string; detail?: string } {
  switch (line.kind) {
    case 'syncing':
      return { tone: 'busy', text: t('subtitles.syncing') };
    case 'failed':
      return {
        tone: 'error',
        text: t(line.reason ? `subtitles.failed.${line.reason}` : 'subtitles.failed.unknown'),
        // A time ends in digits (今天 07:12 中断), a date does not (12 月 9 日中断).
        detail: line.at ? t('subtitles.failed.at', { when: spaceBefore(formatMoment(line.at)) }) : undefined,
      };
    case 'synced': {
      const { added, updated } = line;
      const text =
        added > 0 && updated > 0
          ? t('subtitles.done.both', { added: formatCount(added), updated: formatCount(updated) })
          : added > 0
            ? t('subtitles.done.added', { n: formatCount(added) })
            : updated > 0
              ? t('subtitles.done.updated', { n: formatCount(updated) })
              : t('subtitles.done.unchanged');
      return { tone: 'ok', text };
    }
  }
}

function SyncStatusSkeleton() {
  return (
    <div className={styles.status} role="status" aria-label={t('state.loading')}>
      <Skeleton width={48} height={13} />
      <Skeleton width={190} height={44} radius="md" className={styles.skeletonCount} />
      <Skeleton width={300} height={14} />
      <Skeleton width={128} height={42} radius="full" className={styles.actions} />
    </div>
  );
}
