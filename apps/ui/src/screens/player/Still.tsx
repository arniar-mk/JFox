import { useMemo } from 'react';
import type { CoverArt } from '../../data/types';
import { coverBackground, quietPalette } from '../../lib/cover';
import { useRetryableImage } from '../../lib/useRetryableImage';
import styles from './Still.module.css';

export interface StillProps {
  cover: CoverArt;
  /** The title id: varies the composition as it does on the title's cover. */
  seed: string;
}

/**
 * The picture of a stream that has no media behind it yet: the title's cover
 * as a wide, out-of-focus frame with grain, filling the stage. A real cover
 * image is blurred beyond recognition, whatever the cover-blur preference;
 * one that does not load leaves the frame as it is drawn without it.
 */
export function Still({ cover, seed }: StillProps) {
  const { src: image, onError } = useRetryableImage(cover.imageUrl);
  const background = useMemo(
    () => coverBackground(cover.palette ?? quietPalette(seed), seed, 16 / 9),
    [cover.palette, seed],
  );
  return (
    <div className={styles.still} style={{ background }} aria-hidden="true">
      {image && <img className={styles.image} src={image} alt="" draggable={false} onError={onError} />}
    </div>
  );
}
