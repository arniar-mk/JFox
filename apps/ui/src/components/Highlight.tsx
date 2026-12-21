import { splitByRanges, type TextRange } from '@jfox/subtitle-core';
import styles from './Highlight.module.css';

export interface HighlightProps {
  text: string;
  /** Hit ranges in `text`, as `searchCues` and `Api.searchSubtitles` return them per language. */
  ranges?: readonly TextRange[];
}

/** Text with search hits marked. Hits get a soft white wash, never a colour. */
export function Highlight({ text, ranges }: HighlightProps) {
  return (
    <>
      {splitByRanges(text, ranges).map((piece, i) =>
        piece.hit ? (
          <mark key={i} className={styles.mark}>
            {piece.text}
          </mark>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}
