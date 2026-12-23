import { Children, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from '../design/icons';
import { cx } from '../lib/cx';
import { coverRatioFor, ratioValue, type CoverRatio } from './Cover';
import styles from './Shelf.module.css';

export interface ShelfProps {
  children: ReactNode;
  /** Accessible name, usually the section heading's id via `labelledBy`. */
  label?: string;
  labelledBy?: string;
  /** Picture aspect ratio for centring the paging buttons. */
  coverRatio?: CoverRatio;
  /** One row on a phone too, where a shelf of titles folds into two: for pictures without words under them. */
  singleRow?: boolean;
  /** Everything at once, on as many rows as it takes, in the place of a page at a time. */
  open?: boolean;
  /** Supply a heading with its own controls instead of covering the pictures with arrows. */
  renderHeader?: (paging: { before: boolean; after: boolean; page: (direction: 1 | -1) => void }) => ReactNode;
  className?: string;
}

/** Where a card stands on a phone, in pages of two rows of two that are read line by line as `Grid` is. */
const phonePlace = (index: number) =>
  ({
    '--row': 1 + (Math.floor(index / 2) % 2),
    '--column': 1 + Math.floor(index / 4) * 2 + (index % 2),
  }) as CSSProperties;

/** Scroll a page of four cards at a time, with optional controls in the heading. */
export function Shelf({
  children,
  label,
  labelledBy,
  coverRatio = coverRatioFor('live-action'),
  singleRow = false,
  open = false,
  renderHeader,
  className,
}: ShelfProps) {
  const aspect = ratioValue(coverRatio);
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const childCount = Children.count(children);

  const update = useCallback(() => {
    const element = list.current;
    if (!element) return;
    const before = element.scrollLeft > 8;
    const after = element.scrollLeft + element.clientWidth < element.scrollWidth - 8;
    setMore((current) => (current.before === before && current.after === after ? current : { before, after }));
  }, []);

  useEffect(() => {
    const element = list.current;
    if (!element) return;
    update();
    element.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [update]);

  useEffect(() => {
    const frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [childCount, update]);

  const page = (direction: 1 | -1) => {
    const element = list.current;
    if (!element) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Fixed, whole columns advance by the content width plus the gap to the next column.
    const css = getComputedStyle(element);
    const step =
      element.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) + parseFloat(css.columnGap);
    element.scrollBy({ left: direction * step, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <div className={cx(styles.wrap, className)} style={{ '--cover-ratio': aspect } as CSSProperties}>
      {renderHeader?.({ ...more, page })}
      {/* data-scroll-memory: Back brings the row back to where it was scrolled (lib/scrollMemory.ts). */}
      <ul
        ref={list}
        className={cx(open ? styles.grid : styles.shelf, singleRow && styles.single)}
        aria-label={label}
        aria-labelledby={labelledBy}
        data-scroll-memory=""
      >
        {Children.map(Children.toArray(children), (child, index) => (
          <li className={styles.item} style={phonePlace(index)}>
            {child}
          </li>
        ))}
      </ul>
      {/* Pointer-only shortcuts: the keyboard reaches every card by itself. */}
      {!renderHeader && more.before && (
        <button
          type="button"
          className={cx(styles.pager, styles.before)}
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => page(-1)}
        >
          <Icon name="chevronLeft" />
        </button>
      )}
      {!renderHeader && more.after && (
        <button
          type="button"
          className={cx(styles.pager, styles.after)}
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => page(1)}
        >
          <Icon name="chevronRight" />
        </button>
      )}
    </div>
  );
}

export interface GridProps {
  children: ReactNode;
  label?: string;
  labelledBy?: string;
  /**
   * For content that is not title cards: fill each row with as many columns
   * of at least this width, px, as fit, instead of the shelf's columns.
   */
  minColumn?: number;
  className?: string;
}

/** Wrap results and collections on the same columns as a shelf. */
export function Grid({ children, label, labelledBy, minColumn, className }: GridProps) {
  return (
    <div className={cx(styles.gridWrap, className)}>
      <ul
        className={cx(styles.grid, minColumn !== undefined && styles.fill)}
        aria-label={label}
        aria-labelledby={labelledBy}
        style={minColumn !== undefined ? ({ '--grid-min': `${minColumn}px` } as CSSProperties) : undefined}
      >
        {Children.map(
          children,
          (child) => child != null && child !== false && <li className={styles.item}>{child}</li>,
        )}
      </ul>
    </div>
  );
}
