import { useId } from 'react';
import { StatusDot, type StatusTone } from '../../components/StatusDot';
import type { PlayableRef, Stream, SubtitleSummary } from '../../data/types';
import { Icon } from '../../design/icons';
import { t } from '../../i18n';
import { editionLabel, qualityLabel } from '../../i18n/content';
import { formatOffset } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useUserState } from '../../state/UserStoreContext';
import { getSubtitleOffset } from '../../state/userStore';
import { manualOffsetOf } from '../player/logic';
import { alignmentOf, leadInDifference, type AlignmentView } from './model';
import styles from './StreamPicker.module.css';

export interface StreamPickerProps {
  streams: readonly Stream[];
  selectedId: string | null;
  onSelect: (streamId: string) => void;
  /** The unit the streams play: manual subtitle offsets are kept per unit and stream. */
  target: PlayableRef;
  /** That unit's subtitles. Without them a stream has no alignment to show; an imported file has none either. */
  subtitles: Pick<SubtitleSummary, 'origin'> | null;
  /** Id of the heading that names the group. */
  labelledBy: string;
}

export interface StreamGroup {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly streams: Stream[];
}

/** Formats a stream's quality and optional edition label (e.g. `1080p · 中字`). */
export function streamOptionLabel(stream: Pick<Stream, 'quality' | 'edition'>): string {
  return [qualityLabel(stream.quality), stream.edition ? editionLabel(stream.edition) : null]
    .filter(Boolean)
    .join(' · ');
}

/** Groups streams by sourceId while preserving order of first appearance. */
export function groupStreamsBySource(streams: readonly Stream[]): StreamGroup[] {
  const bySource = new Map<string, StreamGroup>();
  for (const stream of streams) {
    const existing = bySource.get(stream.sourceId);
    if (existing) {
      existing.streams.push(stream);
    } else {
      bySource.set(stream.sourceId, {
        sourceId: stream.sourceId,
        sourceName: stream.sourceName,
        streams: [stream],
      });
    }
  }
  return [...bySource.values()];
}

/** Below this the automatic offset is a guess worth a second look. */
const TRUSTED_CONFIDENCE = 0.6;

/** How the subtitles sit on a stream, in the few words a row has room for. */
export function describeAlignment(view: AlignmentView): string | null {
  switch (view.kind) {
    case 'none':
    case 'local':
      return null;
    case 'reference':
      return t('title.stream.reference');
    case 'estimated':
      return t('title.stream.estimated', { offset: formatOffset(view.offsetMs) });
    case 'manual':
      return t('title.stream.manual', { offset: formatOffset(view.offsetMs) });
    case 'unknown':
      return t('title.stream.unknown');
  }
}

export function alignmentTone(view: AlignmentView, stream: Pick<Stream, 'alignment'>): StatusTone {
  // Not a fault: the viewer's own file, which nothing has aligned.
  if (view.kind === 'local') return 'idle';
  if (view.kind === 'unknown') return 'attention';
  if (view.kind === 'estimated' && (stream.alignment.confidence ?? 1) < TRUSTED_CONFIDENCE) return 'attention';
  return 'ok';
}

/** What sets this stream's cut apart from the subtitle master: 片头多 2.4 秒. */
function describeCut(stream: Stream, subtitles: Pick<SubtitleSummary, 'origin'> | null): string | null {
  const difference = leadInDifference(stream, subtitles);
  if (difference === null) return null;
  const n = (Math.abs(difference) / 1000).toFixed(1);
  return t(difference > 0 ? 'title.stream.leadLonger' : 'title.stream.leadShorter', { n });
}

/**
 * The streams that can play the unit. With one source, renders a compact radio
 * list; with multiple sources, renders a two-level picker (source tabs on top,
 * quality/edition choices for the active source below) so parallel lines stay
 * scannable even across 3–4 sources.
 */
export function StreamPicker({ streams, selectedId, onSelect, target, subtitles, labelledBy }: StreamPickerProps) {
  const state = useUserState();
  const name = useId();
  const groups = groupStreamsBySource(streams);
  const setFor = (id: string) => getSubtitleOffset(state, target, id);

  if (groups.length >= 2) {
    const activeGroup = groups.find((group) => group.streams.some((entry) => entry.id === selectedId)) ?? groups[0]!;
    return (
      <div className={styles.grouped}>
        <div className={styles.sourceTabs} role="tablist" aria-label={t('title.streams.sourceGroup')}>
          {groups.map((group) => {
            const active = group.sourceId === activeGroup.sourceId;
            const summary = streamOptionLabel(group.streams[0]!);
            return (
              <button
                key={group.sourceId}
                type="button"
                role="tab"
                aria-selected={active}
                className={cx(styles.sourceTab, active && styles.sourceTabActive)}
                onClick={() => onSelect(group.streams[0]!.id)}
              >
                <span className={styles.sourceTabDot} aria-hidden="true" />
                <span className={styles.sourceTabName}>{group.sourceName}</span>
                {summary && <span className={cx(styles.sourceTabMeta, 'num')}>{summary}</span>}
              </button>
            );
          })}
        </div>

        <div className={styles.streams} role="radiogroup" aria-label={t('title.streams.qualityGroup')}>
          {activeGroup.streams.map((stream) => {
            const view = alignmentOf(stream, manualOffsetOf(stream, streams, setFor), subtitles);
            const alignment = describeAlignment(view);
            const cut = describeCut(stream, subtitles);
            const optionLabel = streamOptionLabel(stream);
            return (
              <label key={stream.id} className={styles.stream}>
                <input
                  type="radio"
                  className={styles.input}
                  name={name}
                  checked={stream.id === selectedId}
                  onChange={() => onSelect(stream.id)}
                />
                <span className={styles.mark} aria-hidden="true">
                  <Icon name="check" size={16} />
                </span>
                <span className={styles.text}>
                  <span className={cx(styles.source, 'num')}>{optionLabel || stream.sourceName}</span>
                  {cut && <span className={cx(styles.detail, 'num')}>{cut}</span>}
                </span>
                {alignment && (
                  <StatusDot tone={alignmentTone(view, stream)} label={alignment} className={cx(styles.state, 'num')} />
                )}
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.streams} role="radiogroup" aria-labelledby={labelledBy}>
      {streams.map((stream) => {
        const view = alignmentOf(stream, manualOffsetOf(stream, streams, setFor), subtitles);
        const alignment = describeAlignment(view);
        const cut = describeCut(stream, subtitles);
        const optionLabel = streamOptionLabel(stream);
        return (
          <label key={stream.id} className={styles.stream}>
            <input
              type="radio"
              className={styles.input}
              name={name}
              checked={stream.id === selectedId}
              onChange={() => onSelect(stream.id)}
            />
            <span className={styles.mark} aria-hidden="true">
              <Icon name="check" size={16} />
            </span>
            <span className={styles.text}>
              <span className={styles.source}>{stream.sourceName}</span>
              <span className={cx(styles.detail, 'num')}>
                <span>{optionLabel}</span>
                {cut && <span>{cut}</span>}
              </span>
            </span>
            {alignment && (
              <StatusDot tone={alignmentTone(view, stream)} label={alignment} className={cx(styles.state, 'num')} />
            )}
          </label>
        );
      })}
    </div>
  );
}
