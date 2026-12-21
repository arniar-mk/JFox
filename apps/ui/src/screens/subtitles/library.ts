import type { SubtitleLibraryStatus, SyncFailureReason } from '../../data/types';

/*
 * Where the subtitle library stands, as this screen says it. Pure: the screen
 * reads `SubtitleLibraryStatus` (useLibrary) and hands it in.
 */

export type SyncPhase = 'syncing' | 'failed' | 'idle';

/**
 * `starting`: a sync was asked for here and has not come back yet. It counts
 * as running from the press, before the library reports it.
 */
export function syncPhase(status: Pick<SubtitleLibraryStatus, 'state' | 'failure'>, starting: boolean): SyncPhase {
  if (status.state === 'syncing' || starting) return 'syncing';
  if (status.state === 'error' || status.failure !== null) return 'failed';
  return 'idle';
}

/** The line beside the sync button. `null`: nothing to say (the facts above already tell when it last synced). */
export type SyncLine =
  | { readonly kind: 'syncing'; readonly progress: number | null }
  /** `reason` and `at` are `null` when the library failed without saying why. */
  | { readonly kind: 'failed'; readonly reason: SyncFailureReason | null; readonly at: string | null }
  /** A sync went through in this session: what it brought. */
  | { readonly kind: 'synced'; readonly added: number; readonly updated: number };

export function syncLine(
  status: Pick<SubtitleLibraryStatus, 'state' | 'failure' | 'progress' | 'lastSync'>,
  starting: boolean,
): SyncLine | null {
  switch (syncPhase(status, starting)) {
    case 'syncing':
      // Pressed a moment ago, the library may not report it yet: no figure until it does.
      return { kind: 'syncing', progress: status.state === 'syncing' ? status.progress : null };
    case 'failed':
      return { kind: 'failed', reason: status.failure?.reason ?? null, at: status.failure?.at ?? null };
    case 'idle':
      return status.lastSync ? { kind: 'synced', ...status.lastSync } : null;
  }
}
