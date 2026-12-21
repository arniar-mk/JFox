import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { t } from '../i18n';
import { href } from '../lib/routes';
import { Page } from './Page';

/** A path that names no screen (and, in a release build, the component gallery's). */
export function NotFound() {
  return (
    <Page>
      <EmptyState
        icon="find"
        title={t('state.notFound')}
        action={
          <Button variant="primary" href={href.home()}>
            {t('nav.home')}
          </Button>
        }
      />
    </Page>
  );
}
