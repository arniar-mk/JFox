import { useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CoverArt } from '../data/types';
import { cx } from '../lib/cx';
import styles from './Page.module.css';
import { useShell } from './ShellContext';

export interface PageProps {
  /** A heading at the top of the screen. Leave out when the screen has a lead title of its own. */
  title?: string;
  /** Cover of the screen's lead title: sets the backdrop. Leave out (or `null`) for a plain black page. */
  backdrop?: CoverArt | null;
  /** Controls for the top bar's action slot, usually `IconButton`s. */
  actions?: ReactNode;
  /** `wide`: the full content width. `narrow`: a reading column for forms and settings. Default `wide`. */
  width?: 'wide' | 'narrow';
  children: ReactNode;
  className?: string;
}

/**
 * The root of every screen in the standard frame. It tells the shell what
 * the screen needs (backdrop, top bar actions) and lays out the content.
 */
export function Page({ title, backdrop = null, actions, width = 'wide', children, className }: PageProps) {
  const shell = useShell();
  const { setBackdrop } = shell;
  const palette = backdrop?.palette?.join() ?? null;
  const image = backdrop?.imageUrl ?? null;

  useLayoutEffect(() => {
    setBackdrop(palette || image ? backdrop : null);
    return () => setBackdrop(null);
    // The cover is identified by its content, not by object identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setBackdrop, palette, image]);

  return (
    <div className={cx(styles.page, styles[width], className)}>
      {actions && shell.actionsSlot && createPortal(actions, shell.actionsSlot)}
      {title && <h1 className={styles.title}>{title}</h1>}
      {children}
    </div>
  );
}
