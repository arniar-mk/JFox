import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './ControlBar.module.css';

export interface ControlBarProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /** `capsule`: a floating pill of controls. `panel`: a wider rounded bar that can hold the seek bar above a row of controls. Default `capsule`. */
  shape?: 'capsule' | 'panel';
  /** Fades the bar out and takes it out of the tab order: pass `!autoHide.visible`. */
  hidden?: boolean;
}

/**
 * The container for controls that float over the picture in the player, on
 * the translucent material. Put `IconButton variant="plain"`, `Segmented`,
 * `MenuButton glass` and the seek `DialogueBand` inside; do not nest another
 * translucent surface in it.
 */
export function ControlBar({ children, shape = 'capsule', hidden, className, ...rest }: ControlBarProps) {
  return (
    <div
      className={cx(styles.bar, styles[shape], hidden && styles.hidden, className)}
      inert={hidden || undefined}
      {...rest}
    >
      {children}
    </div>
  );
}

/** Pushes what follows it to the far end of a `ControlBar`. */
export function ControlBarSpace() {
  return <span className={styles.space} />;
}
