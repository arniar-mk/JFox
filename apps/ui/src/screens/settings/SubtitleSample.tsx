import { useMemo, type CSSProperties } from 'react';
import { t } from '../../i18n';
import { coverBackground } from '../../lib/cover';
import { SUBTITLE_SCALE, type SubtitleMode, type SubtitleSize } from '../../state/userStore';
import { SAMPLE_STILL } from './samples';
import styles from './SettingsScreen.module.css';
import { normaliseMode } from './subtitleModes';

/** The sample line in a subtitle language. A language without one borrows the Chinese line. */
function sampleLine(language: string): string {
  if (language === 'ja') return t('settings.subtitleSample.ja');
  if (language === 'en') return t('settings.subtitleSample.en');
  return t('settings.subtitleSample.zh');
}

/** A subtitle language as a `lang` attribute, which picks the typeface. */
const langOf = (language: string) => (language === 'zh' ? 'zh-Hans' : language);

/**
 * One line of dialogue over a frame, set the way the player sets it: the
 * same type tokens, at the size and in the languages chosen below it. It
 * changes as those two settings change.
 */
export function SubtitleSample({ mode, size }: { mode: SubtitleMode; size: SubtitleSize }) {
  const { primary, secondary } = normaliseMode(mode);
  const background = useMemo(() => coverBackground(SAMPLE_STILL, 'settings', 32 / 9), []);
  return (
    <figure
      className={styles.still}
      style={{ background, '--scale': SUBTITLE_SCALE[size] } as CSSProperties}
      aria-label={t('settings.subtitleSample')}
    >
      {primary === null ? (
        <p className={styles.stillOff}>{t('settings.subtitleSample.off')}</p>
      ) : (
        <>
          {secondary !== null && (
            <p className={styles.lineSecondary} lang={langOf(secondary)}>
              {sampleLine(secondary)}
            </p>
          )}
          <p className={styles.linePrimary} lang={langOf(primary)}>
            {sampleLine(primary)}
          </p>
        </>
      )}
    </figure>
  );
}
