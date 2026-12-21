import { Fragment, type ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './MetaLine.module.css';

export type MetaItem = ReactNode | { text: ReactNode; numeric?: boolean; lang?: string };

export interface MetaLineProps {
  /** Shown in order; `null`, `undefined`, `false` and empty strings are skipped. */
  items: readonly MetaItem[];
  /** `space`: set apart by room alone, as under the Home lead. `dot`: a middle dot between items, for dense lines. Default `space`. */
  separator?: 'space' | 'dot';
  /** `md` body size, `sm` secondary size. Default `md`. */
  size?: 'sm' | 'md';
  className?: string;
}

const isObject = (item: MetaItem): item is { text: ReactNode; numeric?: boolean; lang?: string } =>
  typeof item === 'object' && item !== null && 'text' in item;

/**
 * One quiet line of facts about a title: code, cast, series, date, runtime.
 * Whatever a title lacks is simply left out, so a sparse title never shows a
 * dangling separator. Mark codes and figures `numeric` for tabular numerals.
 */
export function MetaLine({ items, separator = 'space', size = 'md', className }: MetaLineProps) {
  const present = items
    .map((item) => (isObject(item) ? item : { text: item }))
    .filter((item) => item.text !== null && item.text !== undefined && item.text !== false && item.text !== '');
  if (present.length === 0) return null;
  return (
    <p className={cx(styles.line, styles[separator], styles[size], className)}>
      {present.map((item, i) => (
        <Fragment key={i}>
          {separator === 'dot' && i > 0 && (
            <span className={styles.dotMark} aria-hidden="true">
              ·
            </span>
          )}
          <span className={item.numeric ? 'num' : undefined} lang={item.lang}>
            {item.text}
          </span>
        </Fragment>
      ))}
    </p>
  );
}
