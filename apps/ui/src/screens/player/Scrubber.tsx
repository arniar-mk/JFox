import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { t } from '../../i18n';
import { formatClock } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { valueAfterKey, valueAtX } from '../../lib/strip';
import { useMediaClock, type MediaClock } from '../../state/mediaClock';
import { SEEK_STEP_MS } from './logic';
import styles from './Scrubber.module.css';

export interface ScrubberProps {
  clock: MediaClock;
  /** A finger is on it, or has left it. */
  onHold: (held: boolean) => void;
}

/**
 * The seek bar of a phone. A finger drags the handle and reads the time over
 * it; the video goes there once, when the finger lifts, instead of loading
 * every place it passes.
 */
export function Scrubber({ clock, onHold }: ScrubberProps) {
  const { currentTime, duration } = useMediaClock(clock);
  const [dragMs, setDragMs] = useState<number | null>(null);
  const pointer = useRef<number | null>(null);
  const shownMs = dragMs ?? currentTime;
  const at = duration > 0 ? Math.min(1, Math.max(0, shownMs / duration)) : 0;

  const under = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return valueAtX(event.clientX - rect.left, rect.width, duration);
  };
  const release = () => {
    pointer.current = null;
    setDragMs(null);
    onHold(false);
  };

  return (
    <div
      role="slider"
      tabIndex={duration > 0 ? 0 : -1}
      aria-label={t('player.seek')}
      aria-disabled={duration > 0 ? undefined : true}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration / 1000)}
      aria-valuenow={Math.round(shownMs / 1000)}
      aria-valuetext={formatClock(shownMs)}
      className={cx(styles.scrubber, dragMs !== null && styles.dragging)}
      style={{ '--at': at } as CSSProperties}
      onPointerDown={(event) => {
        if (duration <= 0 || event.button !== 0 || pointer.current !== null) return;
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragMs(under(event));
        onHold(true);
      }}
      onPointerMove={(event) => {
        if (pointer.current === event.pointerId) setDragMs(under(event));
      }}
      onPointerUp={(event) => {
        if (pointer.current !== event.pointerId) return;
        clock.seek(under(event));
        release();
      }}
      onPointerCancel={(event) => {
        // Taken over by the system (a call, a gesture): nothing was chosen.
        if (pointer.current === event.pointerId) release();
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        const next = valueAfterKey(event.key, currentTime, SEEK_STEP_MS, duration);
        if (next === null || duration <= 0) return;
        event.preventDefault();
        clock.seek(next);
      }}
    >
      <div className={styles.track} />
      <div className={styles.played} />
      <div className={styles.knob} />
      {dragMs !== null && (
        <span className={cx(styles.time, 'num')} aria-hidden="true">
          {formatClock(dragMs)}
        </span>
      )}
    </div>
  );
}
