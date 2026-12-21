import type { TextRange } from '@jfox/subtitle-core';
import type { ReactNode } from 'react';
import type { LanguageCode, LocalizedText } from '../data/types';
import { t } from '../i18n';
import { formatClock } from '../i18n/format';
import { cx } from '../lib/cx';
import { Highlight } from './Highlight';
import styles from './LineRow.module.css';

export interface LineListProps {
  children: ReactNode;
  label?: string;
  labelledBy?: string;
  className?: string;
}

/** The list that holds `LineRow`s. */
export function LineList({ children, label, labelledBy, className }: LineListProps) {
  return (
    <ul className={cx(styles.list, className)} aria-label={label} aria-labelledby={labelledBy}>
      {children}
    </ul>
  );
}

export interface LineRowProps {
  /** Start of the line, ms. */
  startMs: number;
  text: LocalizedText;
  /** Languages to show, top to bottom. The first is the main line. Default: Japanese over Chinese. */
  languages?: readonly LanguageCode[];
  /** Search hits per language. */
  ranges?: Readonly<Record<LanguageCode, readonly TextRange[]>>;
  /** The line could not be made out (`hasFlag(cue, 'unclear')`): drawn fainter and said so to screen readers. */
  unclear?: boolean;
  /** The line being spoken now. */
  current?: boolean;
  /** Before the time: which title or episode the line is from (subtitle search across the library). */
  context?: ReactNode;
  /** Makes the row a link (to the player at this line). */
  href?: string;
  /** Makes the row a button (seek to this line). */
  onClick?: () => void;
  className?: string;
}

/**
 * One line of dialogue: its time, then the line in one or two languages,
 * with search hits marked. For the player's line list and for subtitle
 * search results. Must be a child of `LineList`.
 */
export function LineRow({
  startMs,
  text,
  languages = ['ja', 'zh'],
  ranges,
  unclear,
  current,
  context,
  href,
  onClick,
  className,
}: LineRowProps) {
  const lines = languages.flatMap((language) => {
    const value = text[language];
    return value ? [{ language, value }] : [];
  });
  const content = (
    <>
      <span className={cx(styles.time, 'num')}>{formatClock(startMs)}</span>
      <span className={styles.lines}>
        {context && <span className={styles.context}>{context}</span>}
        {lines.map(({ language, value }, i) => (
          <span
            key={language}
            className={cx(i === 0 ? styles.primary : styles.secondary, 'selectable')}
            lang={language}
          >
            <Highlight text={value} ranges={ranges?.[language]} />
          </span>
        ))}
        {unclear && <span className="visually-hidden">{t('line.unclear')}</span>}
      </span>
    </>
  );
  const classes = cx(styles.row, unclear && styles.unclear, className);
  return (
    <li className={styles.item}>
      {href !== undefined ? (
        <a className={classes} href={href} aria-current={current ? 'true' : undefined} draggable={false}>
          {content}
        </a>
      ) : onClick ? (
        <button type="button" className={classes} onClick={onClick} aria-current={current ? 'true' : undefined}>
          {content}
        </button>
      ) : (
        <div className={classes} aria-current={current ? 'true' : undefined}>
          {content}
        </div>
      )}
    </li>
  );
}
