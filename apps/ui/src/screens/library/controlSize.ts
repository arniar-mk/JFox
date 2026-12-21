import { useMediaQuery } from '../../lib/hooks';

/** A mouse or trackpad in a window wide enough for the sidebar. */
const FINE_AND_WIDE = '(hover: hover) and (pointer: fine) and (min-width: 860px)';

/**
 * Size of the controls at the end of a line or on a cover: small beside a
 * mouse, one step up for a finger and on a phone's layout. (The shared
 * controls are 44px to a finger either way; the larger drawing is what the
 * eye aims at.)
 */
export function useControlSize(): 'sm' | 'md' {
  return useMediaQuery(FINE_AND_WIDE) ? 'sm' : 'md';
}
