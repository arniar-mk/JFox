import type { CSSProperties } from 'react';
import { cx } from '../lib/cx';
import { hashString } from '../lib/random';
import styles from './Avatar.module.css';

export interface AvatarProps {
  /** The person, series or studio. One character of it becomes the monogram: 演员甲 gives 甲, Taro Sato T, 夜话系列 夜. */
  name: string;
  /** A real portrait, when a metadata source provides one. */
  imageUrl?: string | null;
  /** px. Default 36. */
  size?: number;
  /** `round` for people, `square` (rounded) for series and studios. Default `round`. */
  shape?: 'round' | 'square';
  className?: string;
}

/**
 * A quiet monogram for someone or something followed. Decorative: the name
 * is always written next to it. The fill is a neutral grey that varies a
 * little by name, so a list of people is not a column of identical discs.
 */
export function Avatar({ name, imageUrl, size = 36, shape = 'round', className }: AvatarProps) {
  const trimmed = name.trim();
  const characters = [...trimmed];
  // People are told apart by the end of a name in characters (演员甲, 演员乙); every other name by its start.
  const atEnd = shape === 'round' && /[\u3040-\u9fff]$/.test(trimmed);
  const initial = characters.at(atEnd ? -1 : 0)?.toUpperCase() ?? '';
  const lightness = 17 + (hashString(trimmed) % 5) * 2;
  return (
    <span
      className={cx(styles.avatar, styles[shape], className)}
      style={{ '--size': `${size}px`, '--l': `${lightness}%` } as CSSProperties}
      aria-hidden="true"
    >
      {imageUrl ? <img className={styles.image} src={imageUrl} alt="" loading="lazy" draggable={false} /> : initial}
    </span>
  );
}
