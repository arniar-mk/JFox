import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './Steps.module.css';

export interface StepsProps {
  /** One short instruction per step. */
  steps: readonly ReactNode[];
  /** Steps already done (from the start) are drawn quieter. Default 0. */
  done?: number;
  className?: string;
}

/** A short numbered procedure: pairing a phone. Three or four steps; more than that is a different design. */
export function Steps({ steps, done = 0, className }: StepsProps) {
  return (
    <ol className={cx(styles.steps, className)}>
      {steps.map((step, i) => (
        <li key={i} className={cx(styles.step, i < done && styles.done)}>
          <span className={cx(styles.number, 'num')} aria-hidden="true">
            {i + 1}
          </span>
          <span className={styles.text}>{step}</span>
        </li>
      ))}
    </ol>
  );
}
