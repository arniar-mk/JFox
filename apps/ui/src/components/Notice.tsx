import type { ReactNode } from 'react';
import { renderIcon, type IconSource } from '../design/icons';
import { cx } from '../lib/cx';
import styles from './Notice.module.css';
import { StatusDot, type StatusTone } from './StatusDot';

export interface NoticeProps {
  /** Colour of the dot. `idle`: a state the user chose (incognito), no colour. Default `attention`. */
  tone?: Extract<StatusTone, 'ok' | 'attention' | 'error' | 'busy' | 'idle'>;
  /** An icon in place of the dot, for a state the user chose rather than a problem (incognito). */
  icon?: IconSource;
  /** What is the case, in a few words. */
  title: string;
  /** One more line when the title is not enough. */
  detail?: ReactNode;
  /** One control at the end, usually a quiet `Button`. */
  action?: ReactNode;
  className?: string;
}

/**
 * Something the user should know about a section, said in place: a source
 * cannot be reached, a check is needed, an imported file had problems. A
 * quiet opaque strip with a status dot; never a coloured banner.
 */
export function Notice({ tone = 'attention', icon, title, detail, action, className }: NoticeProps) {
  return (
    <div className={cx(styles.notice, className)} role={tone === 'error' ? 'alert' : 'status'}>
      {icon ? (
        <span className={styles.icon}>{renderIcon(icon, 18)}</span>
      ) : (
        <StatusDot tone={tone} className={styles.dot} />
      )}
      <div className={styles.text}>
        <p className={styles.title}>{title}</p>
        {detail && <p className={styles.detail}>{detail}</p>}
      </div>
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
