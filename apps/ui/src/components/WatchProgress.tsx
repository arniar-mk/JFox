import { cx } from '../lib/cx';
import styles from './WatchProgress.module.css';

export interface WatchProgressProps {
  /** How much was watched, 0..1. */
  fraction: number;
  /** `sm`: on the small cover of a row. Default `md`. */
  size?: 'sm' | 'md';
}

/**
 * How far a title was watched, as a thin bar along the bottom of its cover.
 * Goes inside a positioned box that clips (a `Cover`, a card's thumbnail).
 * Decorative: the card or row says the same in words.
 */
export function WatchProgress({ fraction, size = 'md' }: WatchProgressProps) {
  return (
    <span className={cx(styles.scrim, size === 'sm' && styles.small)} data-watch-progress="" aria-hidden="true">
      <span className={styles.track}>
        <span className={styles.fill} style={{ width: `${Math.round(fraction * 1000) / 10}%` }} />
      </span>
    </span>
  );
}
