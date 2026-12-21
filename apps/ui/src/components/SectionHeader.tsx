import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './SectionHeader.module.css';

export interface SectionHeaderProps {
  title: string;
  /** A control on the right of the heading line. */
  action?: ReactNode;
  /** Heading level. Default 2. */
  level?: 2 | 3;
  id?: string;
  className?: string;
}

/** The heading of a section of a screen. */
export function SectionHeader({ title, action, level = 2, id, className }: SectionHeaderProps) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div className={cx(styles.header, className)}>
      <Heading id={id} className={styles.title}>
        {title}
      </Heading>
      {action}
    </div>
  );
}
