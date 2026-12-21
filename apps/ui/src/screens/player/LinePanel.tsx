import {
  hasFlag,
  searchCues,
  toMediaTime,
  toSubtitleTime,
  type Cue,
  type CueIndex,
  type LanguageCode,
  type TextRange,
} from '@jfox/subtitle-core';
import {
  memo,
  useCallback,
  useDeferredValue,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { LineList, LineRow } from '../../components/LineRow';
import { SearchField } from '../../components/SearchField';
import { Skeleton } from '../../components/Skeleton';
import { t } from '../../i18n';
import { formatCount } from '../../i18n/format';
import { cx } from '../../lib/cx';
import type { MediaClock } from '../../state/mediaClock';
import { useClockValue } from './hooks';
import styles from './LinePanel.module.css';
import { followIndex } from './logic';
import type { LineWording } from './types';

export interface LinePanelProps {
  clock: MediaClock;
  index: CueIndex;
  /** How much later the subtitles appear on this stream, ms. */
  offsetMs: number;
  /** Languages of a row, main line first. Keep the array's identity while it says the same. */
  languages: readonly LanguageCode[];
  /** The lines are still being read. */
  loading: boolean;
  wording: LineWording;
  query: string;
  onQuery: (query: string) => void;
  /** Quiet lines under the list: how the subtitles were aligned to this stream. */
  note?: ReactNode;
  /** The panel is on screen: only then does it keep the current line in view. */
  shown: boolean;
  /** Puts the panel away. Absent where the list is part of the page. */
  onCollapse?: () => void;
}

/** After the viewer scrolled the list, it is left alone for this long. */
const HANDS_OFF_MS = 4000;
/** The current line rests this far down the list, as a share of its height. */
const REST_AT = 0.28;
/** Page Up and Page Down move this many lines. */
const PAGE_LINES = 8;

/** The rows of the list, in order: one button each. */
const rowsOf = (box: HTMLElement | null): HTMLElement[] =>
  box ? [...box.querySelectorAll<HTMLElement>(':scope > ul > li > button')] : [];

/**
 * Every line of the film: searchable, the one being spoken marked and kept
 * in view, a press on any of them seeks there.
 */
export const LinePanel = memo(function LinePanel({
  clock,
  index,
  offsetMs,
  languages,
  loading,
  wording,
  query,
  onQuery,
  note,
  shown,
  onCollapse,
}: LinePanelProps) {
  const headingId = useId();
  const current = useClockValue(clock, (snapshot) => index.indexAt(toSubtitleTime(snapshot.currentTime, offsetMs)));
  const anchor = useClockValue(clock, (snapshot) => followIndex(index, toSubtitleTime(snapshot.currentTime, offsetMs)));
  const deferred = useDeferredValue(query);
  // Every language is searched, shown or not: a line is often remembered in the other one.
  const matches = useMemo(() => (deferred.trim() === '' ? null : searchCues(index.cues, deferred)), [index, deferred]);
  const seek = useCallback((cue: Cue) => clock.seek(Math.max(0, toMediaTime(cue.start, offsetMs))), [clock, offsetMs]);

  const scroller = useRef<HTMLDivElement>(null);
  const touchedAt = useRef(-Infinity);
  const settled = useRef(false);
  const leaveAlone = () => {
    touchedAt.current = performance.now();
  };
  const searching = matches !== null;

  // Keeps the line being spoken (or the last one spoken) in view, a little below the top.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !shown || searching) {
      settled.current = false;
      return;
    }
    if (performance.now() - touchedAt.current < HANDS_OFF_MS) return;
    const rows = box.querySelector('ul')?.children;
    let top = 0;
    if (rows && anchor >= 0 && anchor < rows.length) {
      // The first row on show starts at the top edge, whole: never a line cut in half under the search field.
      const wanted = (rows[anchor] as HTMLElement).offsetTop - box.clientHeight * REST_AT;
      let first = anchor;
      while (first > 0 && (rows[first - 1] as HTMLElement).offsetTop >= wanted) first--;
      top = (rows[first] as HTMLElement).offsetTop - parseFloat(getComputedStyle(box).paddingTop);
    }
    top = Math.max(0, Math.min(top, box.scrollHeight - box.clientHeight));
    const distance = Math.abs(top - box.scrollTop);
    if (distance < 1) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The first placement and a jump across the film are not a journey to watch.
    const glide = settled.current && !calm && distance < box.clientHeight;
    box.scrollTo({ top, behavior: glide ? 'smooth' : 'auto' });
    settled.current = true;
  }, [anchor, searching, shown, index, loading]);

  /*
   * The list is one stop for Tab, however long the film: the row last
   * focused while the focus is in it, else the line being spoken (the first
   * hit while searching). Arrow keys, Home, End and Page keys move between
   * rows; Enter or Space seeks.
   */
  const homeRow = searching ? 0 : Math.max(0, anchor);
  useLayoutEffect(() => {
    const rows = rowsOf(scroller.current);
    const focused = rows.find((row) => row === document.activeElement);
    const home = focused ?? rows[Math.min(homeRow, rows.length - 1)];
    for (const row of rows) row.tabIndex = row === home ? 0 : -1;
  });
  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    leaveAlone();
    const rows = rowsOf(event.currentTarget);
    const at = rows.indexOf(event.target as HTMLElement);
    if (at === -1) return;
    const last = rows.length - 1;
    const to =
      event.key === 'ArrowDown'
        ? at + 1
        : event.key === 'ArrowUp'
          ? at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : event.key === 'PageDown'
                ? at + PAGE_LINES
                : event.key === 'PageUp'
                  ? at - PAGE_LINES
                  : null;
    if (to === null) return;
    event.preventDefault();
    const next = rows[Math.max(0, Math.min(last, to))]!;
    rows[at]!.tabIndex = -1;
    next.tabIndex = 0;
    next.focus({ preventScroll: false });
  };

  const count = searching ? matches.length : index.length;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <div className={styles.titleText}>
            <h2 id={headingId} className={styles.title}>
              {t('player.lines')}
            </h2>
            {index.length > 0 && (
              <span className={cx(styles.count, 'num')}>{t('player.lines.count', { n: formatCount(count) })}</span>
            )}
          </div>
          {onCollapse && (
            <IconButton
              variant="plain"
              size="sm"
              icon="chevronRight"
              label={t('player.lines.hide')}
              tooltip="left"
              onClick={onCollapse}
            />
          )}
        </div>
        {index.length > 0 && (
          <SearchField
            glass={false}
            value={query}
            onChange={onQuery}
            label={wording.search}
            placeholder={wording.search}
          />
        )}
      </div>

      <div
        ref={scroller}
        className={styles.scroller}
        data-player-lines=""
        onWheel={leaveAlone}
        onTouchMove={leaveAlone}
        onPointerDown={leaveAlone}
        onKeyDown={onListKey}
      >
        {loading ? (
          <div className={styles.loading} role="status" aria-label={t('state.loading')}>
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className={styles.loadingRow}>
                <Skeleton width={52} height={12} />
                <Skeleton width={`${46 + ((i * 17) % 40)}%`} height={14} />
              </div>
            ))}
          </div>
        ) : index.length === 0 ? (
          <EmptyState size="inline" icon="subtitles" title={wording.noLines} />
        ) : searching && matches.length === 0 ? (
          <EmptyState size="inline" title={wording.noMatch} />
        ) : (
          <LineList labelledBy={headingId}>
            {searching
              ? matches.map((match) => (
                  <Line
                    key={match.index}
                    cue={match.cue}
                    offsetMs={offsetMs}
                    languages={languages}
                    ranges={match.ranges}
                    current={match.index === current}
                    onSeek={seek}
                  />
                ))
              : index.cues.map((cue, i) => (
                  <Line
                    key={i}
                    cue={cue}
                    offsetMs={offsetMs}
                    languages={languages}
                    current={i === current}
                    onSeek={seek}
                  />
                ))}
          </LineList>
        )}
      </div>

      {note && <div className={styles.note}>{note}</div>}
    </div>
  );
});

interface LineProps {
  cue: Cue;
  offsetMs: number;
  languages: readonly LanguageCode[];
  ranges?: Readonly<Record<LanguageCode, readonly TextRange[]>>;
  current: boolean;
  onSeek: (cue: Cue) => void;
}

/** One row. Memoised: when the current line moves on, two rows render again, not the whole film. */
const Line = memo(function Line({ cue, offsetMs, languages, ranges, current, onSeek }: LineProps) {
  // A hit in a language that is not on show still has to be seen.
  const visible = useMemo(() => {
    if (!ranges) return languages;
    const extra = Object.keys(ranges).filter((language) => !languages.includes(language));
    return extra.length > 0 ? [...languages, ...extra] : languages;
  }, [languages, ranges]);
  return (
    <LineRow
      startMs={Math.max(0, toMediaTime(cue.start, offsetMs))}
      text={cue.text}
      languages={visible}
      ranges={ranges}
      unclear={hasFlag(cue, 'unclear')}
      current={current}
      onClick={() => onSeek(cue)}
    />
  );
});
