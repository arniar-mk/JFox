import { Icon } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import styles from './Token.module.css';
import { Tooltip } from './Tooltip';

export interface TokenProps {
  label: string;
  /** Shows a remove button. */
  onRemove?: () => void;
  /** Whether the condition excludes matching titles (`不要…`). */
  negated?: boolean;
  /** Clicking the token label flips between include and exclude. */
  onToggleNegated?: () => void;
  /** Accessible hint for the include/exclude button. */
  toggleTitle?: string;
  /**
   * The words of the request the token was read from (`剧情片` for 类型：剧情),
   * shown on hover and keyboard focus. Leave it out when the label says them already.
   */
  source?: string;
  className?: string;
}

/** One interpreted filter, removable. Not a decorative tag: use it only for things the user can take away. */
export function Token({
  label,
  onRemove,
  negated,
  onToggleNegated,
  toggleTitle,
  source,
  className,
}: TokenProps) {
  const token = (
    <span className={cx(styles.token, onRemove && styles.removable, negated && styles.negated, className)}>
      {onToggleNegated ? (
        <button
          type="button"
          className={cx(styles.label, styles.toggle)}
          title={toggleTitle}
          aria-pressed={negated || undefined}
          onClick={onToggleNegated}
        >
          {label}
        </button>
      ) : (
        <span className={styles.label}>{label}</span>
      )}
      {onRemove && (
        <button type="button" className={styles.remove} aria-label={t('token.remove', { label })} onClick={onRemove}>
          <Icon name="close" size={11} />
        </button>
      )}
    </span>
  );
  return source ? (
    <Tooltip label={t('token.source', { source })} className={styles.sourced}>
      {token}
    </Tooltip>
  ) : (
    token
  );
}
