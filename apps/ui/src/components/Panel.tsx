import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './Panel.module.css';

export interface PanelProps {
  /** Heading inside the panel. */
  title?: string;
  /** Control on the heading line. */
  action?: ReactNode;
  /** `none` lets rows run edge to edge. Default `md`. */
  padding?: 'none' | 'md';
  children: ReactNode;
  className?: string;
}

/** A quiet, opaque surface that groups related content. Never nest panels. */
export function Panel({ title, action, padding = 'md', children, className }: PanelProps) {
  return (
    <section className={cx(styles.panel, styles[padding], className)}>
      {(title || action) && (
        <header className={styles.header}>
          {title && <h3 className={styles.title}>{title}</h3>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}
