/*
 * What the player keeps for the rest of a visit, across titles: how loud it
 * was. In memory only; the user store has no field for it.
 */
export const audioMemory = { volume: 1, muted: false };

export function rememberAudio(clock: { readonly volume: number; readonly muted: boolean }): void {
  audioMemory.volume = clock.volume;
  audioMemory.muted = clock.muted;
}
