import { createContext, useContext } from 'react';
import type { CoverArt } from '../data/types';

export interface ShellApi {
  /** Sets (or clears, with `null`) the backdrop drawn behind the whole frame. */
  setBackdrop(cover: CoverArt | null): void;
  /** The top bar's slot for screen actions; `null` until mounted and in immersive mode. */
  actionsSlot: HTMLElement | null;
}

export const ShellContext = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('useShell must be used inside <AppFrame>.');
  return shell;
}
