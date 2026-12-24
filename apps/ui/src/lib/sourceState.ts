import type { Source } from '../data/types';

/*
 * What the sources leave the screens able to offer. A screen reads the list
 * with `getSources` (and watches `sources`); these decide, the same way on
 * every screen, which way on it shows when nothing plays or nothing is found.
 */

/** Which sources are on, as one value: with others a list is another one. */
export function sourceSet(sources: readonly Source[]): string {
  return sources
    .filter((source) => source.enabled)
    .map((source) => source.id)
    .join(' ');
}

/** Whether a list made with the sources of `then` still stands. Until both are known, it does. */
export function sameSources(then: string | null, now: string | null): boolean {
  return then === null || now === null || then === now;
}

/** A source that can play: a video source that is on and that this build can load. */
export function plays(source: Source): boolean {
  return source.enabled && source.role === 'video' && source.problem !== 'unsupported';
}

/**
 * The way to something to play while no source plays: add a first one
 * (`add`), or see to the ones there are (`manage`). `null`: a source plays.
 */
export function wayToPlay(sources: readonly Source[]): 'add' | 'manage' | null {
  if (sources.some(plays)) return null;
  return sources.length === 0 ? 'add' : 'manage';
}

/**
 * Why there may be nothing to show, as far as the sources say: none is
 * installed (`none`), none is on (`off`), or one that is on waits for its
 * site's check (`verify`). `null`: the sources say nothing about it.
 */
export function sourceGap(sources: readonly Source[]): 'none' | 'off' | 'verify' | null {
  if (sources.length === 0) return 'none';
  if (!sources.some((source) => source.enabled)) return 'off';
  if (sources.some((source) => source.enabled && source.health === 'needs-verification')) return 'verify';
  return null;
}
