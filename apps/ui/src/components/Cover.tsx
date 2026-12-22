import { useMemo, type ReactNode } from 'react';
import type { ContentKind, CoverArt } from '../data/types';
import { cx } from '../lib/cx';
import { coverBackground, quietPalette } from '../lib/cover';
import { useRetryableImage } from '../lib/useRetryableImage';
import { usePreference } from '../state/UserStoreContext';
import styles from './Cover.module.css';

/** `2 / 3`: a cover. `16 / 9`: a still taken from the video. `1 / 1`: a small square crop. */
export type CoverRatio = '2 / 3' | '16 / 9' | '1 / 1';

/** Covers default to landscape for live-action (`16 / 9`) and portrait (`2 / 3`) for animation. */
const COVER_RATIOS: Readonly<Record<ContentKind, CoverRatio>> = {
  'live-action': '16 / 9',
  animation: '2 / 3',
};

/** The shape covers of a content kind come in. */
export function coverRatioFor(kind: ContentKind): CoverRatio {
  return COVER_RATIOS[kind];
}

/** Width over height of a ratio: `2 / 3` is 0.667. */
export function ratioValue(ratio: CoverRatio): number {
  const [width = 1, height = 1] = ratio.split('/').map(Number);
  return width / height;
}

export interface CoverProps {
  cover: CoverArt;
  /** Varies the generated composition per title. Pass the title id. */
  seed?: string;
  /** Aspect ratio. Default `2 / 3`; live-action uses `16 / 9` via `coverRatioFor`. */
  ratio?: CoverRatio;
  /** Corner radius token. Default `lg`. */
  radius?: 'xs' | 'sm' | 'md' | 'lg';
  /** Describes a real image. Generated covers are decorative. */
  alt?: string;
  /** The page's own large cover: loaded and drawn with the page, not after it. */
  eager?: boolean;
  className?: string;
  /** Drawn over the picture: how far it was watched (`WatchProgress`). */
  children?: ReactNode;
}

/**
 * A title's cover: a portrait poster. Without a real image it is generated
 * from the palette to read as an out-of-focus photograph with fine grain,
 * composed for the frame's shape; a title with no palette either gets a dim,
 * nearly colourless one derived from its id. A real image, when a source
 * provides one, is blurred while the cover-blur preference is on and
 * revealed on hover; one that does not load (its source is off, or has no
 * cover after all) leaves the generated cover in its place, never a broken
 * image.
 */
export function Cover({
  cover,
  seed,
  ratio = '2 / 3',
  radius = 'lg',
  alt = '',
  eager,
  className,
  children,
}: CoverProps) {
  const [blur] = usePreference('coverBlur');
  const { src: image, onError } = useRetryableImage(cover.imageUrl);
  const background = useMemo(() => {
    const aspect = ratioValue(ratio);
    if (cover.palette) return coverBackground(cover.palette, seed, aspect);
    return seed ? coverBackground(quietPalette(seed), seed, aspect) : undefined;
  }, [cover.palette, seed, ratio]);
  return (
    <div
      className={cx(styles.cover, !background && styles.neutral, className)}
      style={{ aspectRatio: ratio, borderRadius: `var(--r-${radius})`, background }}
      data-cover=""
      data-blur={image && blur ? '' : undefined}
    >
      {image && (
        <img
          className={styles.image}
          src={image}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding={eager ? 'sync' : 'async'}
          draggable={false}
          onError={onError}
        />
      )}
      {children}
    </div>
  );
}
