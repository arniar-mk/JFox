import type { SubtitleMode } from '../../state/userStore';

/*
 * The default subtitle mode as one choice. `Preferences.subtitleMode` is a
 * pair of languages; Settings offers the combinations the player's own switch
 * has, and keeps whatever else another screen may have set.
 */

/** In menu order: bilingual first (the default), then one language, then none. */
export const SUBTITLE_MODE_PRESETS: readonly SubtitleMode[] = [
  { primary: 'zh', secondary: 'ja' },
  { primary: 'zh', secondary: null },
  { primary: 'en', secondary: null },
  { primary: 'ja', secondary: null },
  { primary: null, secondary: null },
];

/** A mode as it takes effect: no second line without a first, and no line twice. */
export function normaliseMode(mode: SubtitleMode): SubtitleMode {
  if (mode.primary === null) return { primary: null, secondary: null };
  if (mode.secondary === null || mode.secondary === mode.primary) return { primary: mode.primary, secondary: null };
  return { primary: mode.primary, secondary: mode.secondary };
}

/** A string that identifies a mode: `off`, `zh`, `zh+ja`. */
export function modeKey(mode: SubtitleMode): string {
  const { primary, secondary } = normaliseMode(mode);
  if (primary === null) return 'off';
  return secondary === null ? primary : `${primary}+${secondary}`;
}

/** The modes to offer: the presets, led by the current mode when it is none of them. */
export function subtitleModeChoices(current: SubtitleMode): SubtitleMode[] {
  const key = modeKey(current);
  const known = SUBTITLE_MODE_PRESETS.some((preset) => modeKey(preset) === key);
  return known ? [...SUBTITLE_MODE_PRESETS] : [normaliseMode(current), ...SUBTITLE_MODE_PRESETS];
}

/** The mode behind a key from `modeKey`, among those on offer. */
export function modeFromKey(key: string, choices: readonly SubtitleMode[]): SubtitleMode | null {
  return choices.find((choice) => modeKey(choice) === key) ?? null;
}
