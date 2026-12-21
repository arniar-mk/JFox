import { bandRuns, type Interval } from '@jfox/subtitle-core';
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { SubtitleCoverage } from '../data/types';
import { t } from '../i18n';
import { formatClock } from '../i18n/format';
import type { Box } from '../lib/anchor';
import { cx } from '../lib/cx';
import { rectOf } from '../lib/floating';
import { useElementWidth } from '../lib/hooks';
import { runsToGradient, segmentRuns, tickTimes, valueAfterKey, valueAtX } from '../lib/strip';
import styles from './DialogueBand.module.css';

export interface BandHover {
  /** Time under the pointer, ms. */
  readonly timeMs: number;
  /** Pointer position inside the band, px from its left edge. */
  readonly x: number;
  /** The band's box in the viewport, for placing a `FloatingTip`: `x = rect.left + hover.x`, `y = rect.top`. */
  readonly rect: Box;
}

export interface DialogueBandProps {
  /** Where speech occurs. `null` or empty: the empty state (or the episode strip, see `coverage`). */
  band: readonly Interval[] | null | undefined;
  /** Length the band is drawn against, ms. */
  durationMs: number | null | undefined;
  /**
   * `sm`: 3px, under covers and in rows. `md`: 4px, the lead title.
   * `lg`: 8px, a title's header. `xl`: a 36px map for the title page, with
   * `ticks`. `seek`: the player's seek bar.
   */
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'seek';
  /** Draws a playhead here, ms. */
  positionMs?: number | null;
  /** Tints the track up to the playhead. Default: only for `seek`. */
  showPlayed?: boolean;
  /** Writes "暂无字幕" after an empty strip (inside it, centred, for `xl`). */
  emptyLabel?: boolean;
  /**
   * An episodic work has no band of its own. With `coverage` (and no `band`)
   * the strip is drawn in segments, one per episode, lit where the episode
   * has subtitles.
   */
  coverage?: SubtitleCoverage | null;
  /**
   * Accessible name of the episode strip when its lit segments mean
   * something else than "has subtitles" (Find: the episodes with a hit).
   * Default: "N of M episodes have subtitles".
   */
  coverageLabel?: string;
  /** Round-minute time marks under the strip. Meant for `xl`. */
  ticks?: boolean;
  /** Shows the time under the pointer above the strip. Meant for `xl` and `seek`. */
  readout?: boolean;
  /** Accessible name. Without it the band is decorative. */
  label?: string;
  /** Makes the band a slider: click, drag and arrow keys seek. */
  onSeek?: (timeMs: number) => void;
  /** The pointer over the band (`null` on leave), for a preview of the line there. */
  onHover?: (hover: BandHover | null) => void;
  /** Arrow-key step, ms. Default 5000. Page Up and Page Down move ten steps. */
  stepMs?: number;
  className?: string;
}

/** Narrowest mark per size. Short strips always use 1px so that marks do not swell into each other. */
const MIN_RUN_PX = { sm: 1, md: 2, lg: 2, xl: 1, seek: 2 } as const;
/**
 * Marks closer than this share of the strip's width are drawn as one, so that
 * a small strip shows stretches of conversation instead of a row of equal
 * dots: 2px under a cover, 5px on the Home lead at full width, 3px on a
 * phone. The price is a strip that looks a little fuller than the film is;
 * the seek bar and the title page's map stay exact.
 */
const MERGE_SHARE = { sm: 0.009, md: 0.008, lg: 0.005, xl: 0, seek: 0 } as const;
const SHORT_STRIP_PX = 480;
/** Resolution used before the element has been measured. */
const UNMEASURED = 1000;
/** Room one tick label needs, px. */
const TICK_ROOM_PX = 92;

/**
 * The dialogue band: a strip showing where speech occurs across the runtime.
 * White marks on a faint track; an empty, dotted track when a title has no
 * subtitles. Marks snap to whole pixels at the drawn width.
 */
export function DialogueBand({
  band,
  durationMs,
  size = 'sm',
  positionMs,
  showPlayed,
  emptyLabel,
  coverage,
  coverageLabel,
  ticks,
  readout,
  label,
  onSeek,
  onHover,
  stepMs = 5000,
  className,
}: DialogueBandProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const dragging = useRef(false);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const duration = durationMs && durationMs > 0 ? durationMs : 0;
  const hasBand = Boolean(band && band.length > 0 && duration > 0);
  const episodes = !hasBand && coverage && coverage.total > 0 && coverage.withSubtitles > 0 ? coverage : null;
  const empty = !hasBand && !episodes;
  const measured = Math.floor(width);

  const marks = useMemo(() => {
    if (!hasBand || !band) return undefined;
    if (measured <= 0)
      return runsToGradient(bandRuns(band, duration, UNMEASURED), 'var(--band)', '%', 100 / UNMEASURED);
    const runs = bandRuns(band, duration, measured, {
      minRunPx: measured < SHORT_STRIP_PX ? 1 : MIN_RUN_PX[size],
      mergeGapPx: Math.round(measured * MERGE_SHARE[size]),
    });
    return runsToGradient(runs, 'var(--band)');
  }, [band, duration, hasBand, measured, size]);

  // One segment per episode; the lit ones have subtitles.
  const segments = useMemo(() => {
    if (!episodes) return null;
    const [strip, unit, scale] =
      measured > 0 ? ([measured, 'px', 1] as const) : ([UNMEASURED, '%', 100 / UNMEASURED] as const);
    const all = segmentRuns(episodes.total, strip, size === 'sm' ? 2 : 3);
    return {
      track: runsToGradient(all, 'var(--band-track)', unit, scale),
      lit: runsToGradient(
        all.filter((_, i) => episodes.available[i]),
        'var(--band)',
        unit,
        scale,
      ),
    };
  }, [episodes, measured, size]);

  const fraction = positionMs != null && duration > 0 ? Math.min(1, Math.max(0, positionMs / duration)) : null;
  const played = (showPlayed ?? size === 'seek') && fraction !== null;
  const tickMarks =
    ticks && hasBand ? tickTimes(duration, Math.max(1, Math.floor((measured || 640) / TICK_ROOM_PX))) : [];

  const at = (event: PointerEvent<HTMLDivElement>): BandHover => {
    const rect = rectOf(event.currentTarget);
    const x = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
    return { timeMs: valueAtX(x, rect.width, duration), x, rect };
  };

  const interactive = onSeek !== undefined && duration > 0;
  const tracksPointer = duration > 0 && (interactive || onHover !== undefined || readout);
  const pointerProps = tracksPointer
    ? {
        onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
          if (!interactive || event.button !== 0) return;
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          onSeek(at(event).timeMs);
        },
        onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
          const hover = at(event);
          if (dragging.current && interactive) onSeek(hover.timeMs);
          if (readout) setHoverMs(hover.timeMs);
          onHover?.(hover);
        },
        onPointerUp: () => {
          dragging.current = false;
        },
        onPointerCancel: () => {
          dragging.current = false;
        },
        onPointerLeave: () => {
          setHoverMs(null);
          onHover?.(null);
        },
      }
    : {};

  const roleProps = interactive
    ? {
        role: 'slider' as const,
        tabIndex: 0,
        'aria-label': label ?? t('band.label'),
        'aria-valuemin': 0,
        'aria-valuemax': Math.round(duration / 1000),
        'aria-valuenow': Math.round((positionMs ?? 0) / 1000),
        'aria-valuetext': formatClock(positionMs ?? 0),
        onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
          const next = valueAfterKey(event.key, positionMs ?? 0, stepMs, duration);
          if (next === null) return;
          event.preventDefault();
          onSeek(next);
        },
      }
    : episodes
      ? {
          role: 'img' as const,
          'aria-label': coverageLabel ?? t('band.coverage', { n: episodes.withSubtitles, total: episodes.total }),
        }
      : label
        ? { role: 'img' as const, 'aria-label': empty ? `${label}，${t('band.none')}` : label }
        : { 'aria-hidden': true };

  const labelled = Boolean(emptyLabel) && empty;
  const wrapped = labelled || tickMarks.length > 0;

  const strip = (
    <div
      ref={ref}
      className={cx(
        styles.band,
        styles[size],
        empty && styles.empty,
        episodes && styles.episodes,
        interactive && styles.interactive,
        !wrapped && className,
      )}
      {...roleProps}
      {...pointerProps}
    >
      <div className={styles.track} style={segments ? { backgroundImage: segments.track } : undefined}>
        {played && <div className={styles.played} style={{ width: `${fraction * 100}%` }} />}
        {marks && <div className={styles.marks} style={{ backgroundImage: marks }} />}
        {segments?.lit && <div className={styles.marks} style={{ backgroundImage: segments.lit }} />}
      </div>
      {fraction !== null && <div className={styles.head} style={{ '--at': fraction } as CSSProperties} />}
      {readout && hoverMs !== null && (
        <div className={styles.hover} style={{ '--at': hoverMs / duration } as CSSProperties} aria-hidden="true">
          <span className={cx(styles.hoverTime, 'num')}>{formatClock(hoverMs)}</span>
        </div>
      )}
    </div>
  );

  if (!wrapped) return strip;
  if (labelled) {
    return (
      <div className={cx(size === 'xl' ? styles.labelledInside : styles.labelled, className)}>
        {strip}
        <span className={styles.none}>{t('band.none')}</span>
      </div>
    );
  }
  return (
    <div className={cx(styles.withTicks, className)}>
      {strip}
      <div className={cx(styles.ticks, 'num')} aria-hidden="true">
        {tickMarks.map((ms) => (
          <span key={ms} className={styles.tick} style={{ '--at': ms / duration } as CSSProperties}>
            {formatClock(ms)}
          </span>
        ))}
      </div>
    </div>
  );
}
