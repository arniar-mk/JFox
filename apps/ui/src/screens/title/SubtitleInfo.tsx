import { useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { MetaLine } from '../../components/MetaLine';
import { StatusDot } from '../../components/StatusDot';
import { useToast } from '../../components/Toast';
import { useApi } from '../../data/ApiContext';
import type { Stream, TitleDetail } from '../../data/types';
import { t } from '../../i18n';
import { formatCount, formatDay, formatEpisode, formatList, formatOffset, languageName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { readTextFile } from '../../lib/textFile';
import { useCapabilities, useIsComputer } from '../../shell/CatalogContext';
import { SUBTITLE_EXTENSIONS } from '../../state/localPlayback';
import { useUserState } from '../../state/UserStoreContext';
import { getSubtitleOffset } from '../../state/userStore';
import { manualOffsetOf } from '../player/logic';
import { readDraft } from '../subtitles/importDraft';
import { aboutLanguages } from '../subtitles/text';
import { useUndoToast } from '../subtitles/useUndoToast';
import { alignmentOf, inPhrase, type AlignmentView, type PlayTarget } from './model';
import { alignmentTone } from './StreamPicker';
import styles from './SubtitleInfo.module.css';

export interface SubtitleInfoProps {
  title: TitleDetail;
  /** The unit the page plays: its subtitles are the ones described. */
  target: PlayTarget;
  /** The stream chosen beside this; `null` while there is none. */
  stream: Stream | null;
  /** All that are offered: an offset set for one quality counts for the others of the same cut. */
  streams: readonly Stream[];
}

/** Whether the subtitles fit the chosen stream, as a sentence about that stream. */
function describeFit(view: AlignmentView): string | null {
  switch (view.kind) {
    case 'none':
      return null;
    case 'local':
      return t('title.subtitles.localFit');
    case 'reference':
      return t('title.subtitles.reference');
    case 'estimated':
      return t('title.subtitles.estimated', { offset: formatOffset(view.offsetMs) });
    case 'manual':
      return t('title.subtitles.manual', { offset: formatOffset(view.offsetMs) });
    case 'unknown':
      return t('title.subtitles.unknown');
  }
}

/** `12 月 10 日` from an ISO timestamp, in local time. */
function dayOf(iso: string): string | null {
  const day = new Date(iso);
  return Number.isNaN(day.getTime()) ? null : formatDay(day);
}

/**
 * What there is to read the unit the page plays with: languages, revision
 * and when it arrived, and whether it sits right on the chosen stream. For a
 * series, also how many of its episodes have subtitles. Without subtitles:
 * the way to bring a file of one's own, on the computer and where the library
 * takes imports.
 * Plain text on the page, beside the list of streams.
 */
export function SubtitleInfo({ title, target, stream, streams }: SubtitleInfoProps) {
  const state = useUserState();
  // Imports go into the subtitle library: a backend without one takes none.
  const library = useCapabilities().subtitles;
  const imports = useIsComputer() && library;
  const { subtitles, episode } = target;
  const coverage = title.coverage && title.coverage.withSubtitles > 0 ? title.coverage : null;
  const strip = coverage && (
    <div className={styles.coverage}>
      <p className={cx(styles.coverageText, 'num')}>
        {t('band.coverage', { n: coverage.withSubtitles, total: coverage.total })}
      </p>
    </div>
  );

  if (!subtitles) {
    return (
      <div className={styles.info}>
        <p className={styles.lead}>
          {episode && coverage
            ? t('title.subtitles.noneEpisode', { episode: inPhrase(formatEpisode(episode), 'start') })
            : t('band.none')}
        </p>
        {strip}
        {imports && <ImportButton target={target} />}
      </div>
    );
  }

  const local = subtitles.origin === 'local';
  const day = subtitles.updatedAt ? dayOf(subtitles.updatedAt) : null;
  // An imported file is aligned with no stream, so it reads the same whichever is chosen (unless the viewer moved it).
  const view = stream
    ? alignmentOf(
        stream,
        manualOffsetOf(stream, streams, (id) => getSubtitleOffset(state, target.ref, id)),
        subtitles,
      )
    : local
      ? ({ kind: 'local' } as const)
      : null;
  const fit = view ? describeFit(view) : null;

  return (
    <div className={styles.info}>
      <p className={styles.lead}>{formatList(subtitles.languages.map(languageName))}</p>
      <MetaLine
        size="sm"
        separator="dot"
        className={styles.meta}
        items={[
          episode && { text: formatEpisode(episode), numeric: true },
          !local && { text: t('title.subtitles.revision', { n: subtitles.revision }), numeric: true },
          day && {
            text: t(local ? 'title.subtitles.importedOn' : 'title.subtitles.updated', { date: day }),
            numeric: true,
          },
        ]}
      />
      {strip}
      {view && fit && (
        <StatusDot tone={stream ? alignmentTone(view, stream) : 'idle'} label={fit} className={cx(styles.fit, 'num')} />
      )}
      {imports && local && <ImportButton target={target} />}
    </div>
  );
}

/**
 * Bringing a subtitle file for a unit that has none. The file is read here
 * (whatever its encoding) and handed to the Api; the page then loads the
 * title again by itself, because the library says it changed.
 */
function ImportButton({ target }: { target: PlayTarget }) {
  const api = useApi();
  const toast = useToast();
  const undoToast = useUndoToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const take = async (file: File) => {
    setBusy(true);
    try {
      const draft = readDraft(file.name, await readTextFile(file));
      if (typeof draft === 'string') {
        toast(t(draft === 'tooLarge' ? 'subtitles.import.tooLarge' : 'title.subtitles.importFailed'));
        return;
      }
      const { filename, content, language } = draft;
      const { cueCount, replaced } = await api.importSubtitles({ target: target.ref, filename, content, language });
      if (!replaced) toast(t('title.subtitles.imported', { n: formatCount(cueCount) }));
      else undoToast(aboutLanguages('subtitles.imported.replaced', [language]), target.ref, [replaced]);
    } catch {
      toast(t('title.subtitles.importFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.actions}>
      <Button icon="import" busy={busy} busyLabel={t('state.loading')} onClick={() => input.current?.click()}>
        {t('title.subtitles.import')}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        tabIndex={-1}
        accept={SUBTITLE_EXTENSIONS.join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void take(file);
        }}
      />
    </div>
  );
}
