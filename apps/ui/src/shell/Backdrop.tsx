import type { CoverArt } from '../data/types';
import { backdropBackground } from '../lib/cover';
import { useRetryableImage } from '../lib/useRetryableImage';
import styles from './Backdrop.module.css';

/**
 * The large soft light behind a screen's lead title, made from that title's
 * cover and fading to black. It belongs to the page, not the window: it
 * scrolls away with the content. An image that does not load gives way to
 * what the cover is without it: its palette, or plain black.
 */
export function Backdrop({ cover }: { cover: CoverArt | null }) {
  const { src: image, onError } = useRetryableImage(cover?.imageUrl ?? null);
  const palette = cover?.palette ?? null;
  if (!image && !palette) return null;
  const key = image ?? palette?.join();
  return (
    <div className={styles.backdrop} aria-hidden="true">
      {image ? (
        <img key={key} className={styles.light} src={image} alt="" onError={onError} />
      ) : (
        palette && <div key={key} className={styles.light} style={{ background: backdropBackground(palette) }} />
      )}
      <div className={styles.fade} />
    </div>
  );
}
