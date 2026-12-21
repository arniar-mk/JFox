import { MenuButton } from '../../components/Menu';
import { Row } from '../../components/Row';
import { t } from '../../i18n';
import type { Preferences } from '../../state/userStore';
import { usePreference } from '../../state/UserStoreContext';
import styles from './SubtitlesScreen.module.css';

type Schedule = Preferences['subtitleSync'];
const SCHEDULES: readonly Schedule[] = ['daily', 'manual'];

/**
 * When the library syncs, as one row under the sync button. The languages
 * shown are chosen in Settings and in the player, not here.
 */
export function SyncSchedule() {
  const [schedule, setSchedule] = usePreference('subtitleSync');
  const title = t('subtitles.schedule');
  return (
    <div id="subtitles-schedule" className={styles.schedule}>
      <Row
        flush
        title={title}
        trailing={
          <MenuButton
            label={title}
            text={t(`subtitles.schedule.${schedule}`)}
            align="start"
            items={SCHEDULES.map((value) => ({
              value,
              label: t(`subtitles.schedule.${value}`),
              checked: value === schedule,
            }))}
            onSelect={setSchedule}
          />
        }
      />
    </div>
  );
}
