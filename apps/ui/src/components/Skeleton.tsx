import type { CSSProperties } from 'react';
import { cx } from '../lib/cx';
import styles from './Skeleton.module.css';

export interface SkeletonProps {
  /** CSS width. Default 100%. */
  width?: number | string;
  /** CSS height. Default 1em (one line of the current text size). */
  height?: number | string;
  /** Corner radius token. Default `sm`. */
  radius?: 'xs' | 'sm' | 'md' | 'lg' | 'full';
  /** Sets `aspect-ratio` instead of a height, e.g. `3 / 2`. */
  ratio?: string;
  className?: string;
  style?: CSSProperties;
}

/** A placeholder with the shape of content that is loading. Decorative. */
export function Skeleton({ width, height, radius = 'sm', ratio, className, style }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={cx(styles.skeleton, className)}
      style={{
        width,
        height: ratio ? undefined : (height ?? '1em'),
        aspectRatio: ratio,
        borderRadius: `var(--r-${radius})`,
        ...style,
      }}
    />
  );
}
