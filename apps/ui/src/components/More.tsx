import type { CSSProperties } from 'react';
import { Icon } from '../design/icons';
import { t } from '../i18n';
import { useFailedText } from '../lib/hooks';
import { Button } from './Button';
import type { CoverRatio } from './Cover';
import styles from './More.module.css';
import { Spinner } from './Progress';

export interface MoreProps {
  loading: boolean;
  /** The last press brought nothing back: says so, and offers to try again. */
  failed?: boolean;
  onMore: () => void;
}

/** 显示更多 under a list. Lists grow when it is pressed, never by themselves. */
export function MoreButton({ loading, failed = false, onMore }: MoreProps) {
  const failedText = useFailedText();
  return (
    <div className={styles.more}>
      {failed && !loading && (
        <span role="status" className={styles.failed}>
          {failedText}
        </span>
      )}
      <Button icon={failed ? 'refresh' : undefined} busy={loading} busyLabel={t('state.loading')} onClick={onMore}>
        {t(failed ? 'action.retry' : 'action.showMore')}
      </Button>
    </div>
  );
}

/** 显示更多 as the last card of a `Shelf`. */
export function MoreCard({ loading, failed = false, onMore, ratio }: MoreProps & { ratio: CoverRatio }) {
  return (
    <button
      type="button"
      className={styles.card}
      style={{ aspectRatio: ratio } as CSSProperties}
      // Not `disabled`, which would drop the keyboard's place.
      aria-disabled={loading || undefined}
      onClick={loading ? undefined : onMore}
    >
      {loading ? (
        <Spinner size={20} label={t('state.loading')} />
      ) : (
        <>
          <Icon name={failed ? 'refresh' : 'plus'} size={20} />
          <span>{t(failed ? 'action.retry' : 'action.showMore')}</span>
        </>
      )}
    </button>
  );
}
