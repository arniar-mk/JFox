import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { useWatched } from '../../data/ApiContext';
import { t } from '../../i18n';
import { href } from '../../lib/routes';
import { wayToPlay } from '../../lib/sourceState';
import styles from './TitleNotFound.module.css';

/**
 * A title the catalogue does not know, on the title page and in the player:
 * the id as asked for, and the way on. Titles come from sources: with none
 * installed that way is to add one, with none playing it is to see to them
 * (Find, quiet beside it, may still know the title from a metadata source);
 * otherwise it is Find.
 */
export function TitleNotFound({ id }: { id: string }) {
  const sources = useWatched('sources', (api) => api.getSources(), []);
  const way = sources.status === 'ready' ? wayToPlay(sources.data) : null;
  const find = (primary: boolean) => (
    <Button variant={primary ? 'primary' : 'quiet'} href={href.find()}>
      {t('title.notFound.action')}
    </Button>
  );
  const add = (
    <Button variant="primary" icon="sources" href={href.sources()}>
      {t(way === 'add' ? 'title.sources.add' : 'title.sources.manage')}
    </Button>
  );

  return (
    <EmptyState
      icon="find"
      title={t('title.notFound')}
      detail={<span className="num selectable">{id}</span>}
      // Decided once the sources have answered, so the one primary does not change under the pointer.
      action={
        sources.status === 'loading' ? undefined : way === null ? (
          find(true)
        ) : way === 'add' ? (
          add
        ) : (
          <div className={styles.actions}>
            {add}
            {find(false)}
          </div>
        )
      }
    />
  );
}
