import { useEffect, type ReactNode } from 'react';
import { IconButton } from '../../components/IconButton';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import { goBack } from '../../lib/navigation';
import styles from './Frame.module.css';

export interface PlayerFrameProps {
  /** Where the way back leads when the player was opened directly. */
  backFallback: string;
  /**
   * `centre`: one thing in the middle (nothing to play, a failed load).
   * `stage`: a wide composition of its own, in the middle of a tall window
   * and from the top of a phone (choosing local files). Default `centre`.
   */
  layout?: 'centre' | 'stage';
  /** Behind everything, filling the window: a soft light. */
  backdrop?: ReactNode;
  children?: ReactNode;
}

/**
 * The player when nothing plays: the same black window and the same way
 * back, with something to say or to choose in it. Escape leaves, as it does
 * while playing.
 */
export function PlayerFrame({ backFallback, layout = 'centre', backdrop, children }: PlayerFrameProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input, textarea, select')) return;
      if (document.querySelector('[role="menu"], [role="dialog"], dialog[open]') || document.fullscreenElement) return;
      goBack(backFallback);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [backFallback]);

  return (
    <div className={styles.frame}>
      {backdrop}
      <div className={styles.top}>
        <IconButton icon="chevronLeft" label={t('action.back')} tooltip="right" onClick={() => goBack(backFallback)} />
      </div>
      <div className={cx(styles.body, styles[layout])}>{children}</div>
    </div>
  );
}
