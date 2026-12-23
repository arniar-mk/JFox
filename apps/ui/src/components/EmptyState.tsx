import type { ReactNode } from 'react';
import { Icon, type IconName } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import { useFailedText } from '../lib/hooks';
import styles from './EmptyState.module.css';

export interface EmptyStateProps {
  icon?: IconName;
  title: string;
  /** One short line. Say what is the case, not how the feature works. */
  detail?: ReactNode;
  /**
   * A single action, usually a `Button`. Of a `page` empty state it is the
   * view's one primary (`variant="primary"`; a second one stays quiet); of
   * a `section` or `inline` one it is quiet.
   */
  action?: ReactNode;
  /**
   * `page` fills most of the viewport; `inline` sits centred inside a
   * section; `section` is one quiet line block, left-aligned, for one
   * section among several (it leaves no hole between them). Default `page`.
   */
  size?: 'page' | 'inline' | 'section';
  className?: string;
}

/**
 * Shown when there is nothing to show: no results, nothing yet, or a failed
 * load. Titled `state.error`, it says on a phone when it is the computer that
 * cannot be reached, so that no screen has to.
 */
export function EmptyState({ icon, title, detail, action, size = 'page', className }: EmptyStateProps) {
  const failed = useFailedText();
  return (
    <div className={cx(styles.empty, styles[size], className)}>
      {icon && <Icon name={icon} size={size === 'section' ? 20 : 28} className={styles.icon} />}
      <p className={styles.title}>{title === t('state.error') ? failed : title}</p>
      {detail && <p className={styles.detail}>{detail}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
