import { toSubtitleTime, type CueIndex } from '@jfox/subtitle-core';
import { memo, useMemo, type CSSProperties } from 'react';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import type { MediaClock } from '../../state/mediaClock';
import type { SubtitleMode } from '../../state/userStore';
import { useClockValue } from './hooks';
import { activeCues, shownCue, type ShownLine } from './logic';
import styles from './Subtitles.module.css';

export interface SubtitlesProps {
  clock: MediaClock;
  index: CueIndex;
  /** How much later the subtitles appear on this stream, ms. */
  offsetMs: number;
  mode: SubtitleMode;
  /** What the viewer's subtitle size multiplies the two lines by (`SUBTITLE_SCALE`). */
  scale: number;
  className?: string;
}

/**
 * The lines being spoken, over the picture: for each, the secondary language
 * smaller above and the primary one larger below. Lines spoken at once (two
 * speakers, a sign over dialogue) stand one above the other in the order
 * they began. A line that could not be made out is said to be so. Where
 * nobody speaks, nothing is drawn.
 */
export const Subtitles = memo(function Subtitles({ clock, index, offsetMs, mode, scale, className }: SubtitlesProps) {
  // A string, so that the component renders again only when the set of lines changes.
  const active = useClockValue(clock, (snapshot) =>
    activeCues(index, toSubtitleTime(snapshot.currentTime, offsetMs)).join(','),
  );
  const lines = useMemo(() => {
    if (active === '') return [];
    // Two lines at once that carry the same translation (a sign paired with the dialogue under it) show it once.
    const said = new Set<string>();
    return active.split(',').flatMap((at) => {
      const shown = shownCue(index.cues[Number(at)], mode);
      if (!shown) return [];
      const fresh = (line: ShownLine | null) => {
        if (!line) return null;
        const key = `${line.language}:${line.text}`;
        if (said.has(key)) return null;
        said.add(key);
        return line;
      };
      const primary = fresh(shown.primary);
      const secondary = fresh(shown.secondary);
      return shown.unclear || primary || secondary ? [{ at, shown: { ...shown, primary, secondary } }] : [];
    });
  }, [active, index, mode]);

  return (
    <div className={cx(styles.subtitles, className)} style={{ '--subtitle-scale': scale } as CSSProperties}>
      {lines.map(({ at, shown }) => (
        <div key={at} className={styles.cue}>
          {shown.unclear && <p className={styles.unclear}>{t('player.unclear')}</p>}
          {shown.secondary && (
            <p className={styles.secondary} lang={shown.secondary.language}>
              {shown.secondary.text}
            </p>
          )}
          {shown.primary && (
            <p className={styles.primary} lang={shown.primary.language}>
              {shown.primary.text}
            </p>
          )}
        </div>
      ))}
    </div>
  );
});
