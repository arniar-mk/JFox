import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { t } from '../../i18n';
import { usePreference } from '../../state/UserStoreContext';
import styles from './LibraryScreen.module.css';

/**
 * While incognito is on, nothing new arrives in the history. Said where
 * that would be missed, with the way out beside it.
 */
export function IncognitoNotice() {
  const [, setIncognito] = usePreference('incognito');
  return (
    <Notice
      tone="idle"
      icon="incognito"
      title={t('incognito.on')}
      action={<Button onClick={() => setIncognito(false)}>{t('library.incognito.off')}</Button>}
      className={styles.notice}
    />
  );
}
