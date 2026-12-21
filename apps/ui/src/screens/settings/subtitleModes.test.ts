import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES } from '../../state/userStore';
import { SUBTITLE_MODE_PRESETS, modeFromKey, modeKey, normaliseMode, subtitleModeChoices } from './subtitleModes';

describe('subtitle modes', () => {
  it('offers the default mode first', () => {
    expect(SUBTITLE_MODE_PRESETS[0]).toEqual(DEFAULT_PREFERENCES.subtitleMode);
    expect(subtitleModeChoices(DEFAULT_PREFERENCES.subtitleMode)).toEqual(SUBTITLE_MODE_PRESETS);
  });

  it('gives every preset a key of its own', () => {
    const keys = SUBTITLE_MODE_PRESETS.map(modeKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(['zh+ja', 'zh', 'en', 'ja', 'off']);
  });

  it('reads a mode as it takes effect', () => {
    // No second line without a first, and the same language is not shown twice.
    expect(normaliseMode({ primary: null, secondary: 'ja' })).toEqual({ primary: null, secondary: null });
    expect(normaliseMode({ primary: 'zh', secondary: 'zh' })).toEqual({ primary: 'zh', secondary: null });
    expect(modeKey({ primary: null, secondary: 'ja' })).toBe('off');
    expect(modeKey({ primary: 'zh', secondary: 'zh' })).toBe('zh');
  });

  it('keeps a mode set elsewhere on offer, ahead of the presets', () => {
    const choices = subtitleModeChoices({ primary: 'en', secondary: 'ja' });
    expect(choices).toHaveLength(SUBTITLE_MODE_PRESETS.length + 1);
    expect(choices[0]).toEqual({ primary: 'en', secondary: 'ja' });
    expect(modeFromKey('en+ja', choices)).toEqual({ primary: 'en', secondary: 'ja' });
  });

  it('finds the mode behind a key, and nothing behind an unknown one', () => {
    for (const preset of SUBTITLE_MODE_PRESETS) {
      expect(modeFromKey(modeKey(preset), SUBTITLE_MODE_PRESETS)).toEqual(preset);
    }
    expect(modeFromKey('ko', SUBTITLE_MODE_PRESETS)).toBeNull();
  });
});
