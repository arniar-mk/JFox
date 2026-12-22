import { Skeleton } from '../../components/Skeleton';
import { t } from '../../i18n';
import { formatClock } from '../../i18n/format';
import styles from './LibraryScreen.module.css';

/**
 * Room the end of a title row needs, px: the longest thing the Library
 * writes there, sized roughly (a CJK character is as wide as the text is
 * high, anything else a little over half of that). A language with longer
 * words gets more; the list never gives it more than 40% of a row. Every
 * list of the screen takes the same, so their bands line up.
 */
export function rowEndWidth(): number {
  const written = [t('band.position', { time: formatClock(0) }), t('episode.watched')];
  const widths = written.map((text) => [...text].reduce((px, char) => px + (char > '⹿' ? 14 : 8.2), 0));
  return Math.max(84, Math.ceil(Math.max(...widths) / 4) * 4);
}

/** A row that is still loading: the height and the thumbnail of a title row. */
export function RowSkeleton() {
  return (
    <li className={styles.skeletonRow} role="status" aria-label={t('state.loading')}>
      <Skeleton width={88} height={50} radius="xs" />
      <span className={styles.skeletonText}>
        <Skeleton width={132} height={14} />
        <Skeleton width={64} height={12} />
      </span>
    </li>
  );
}
