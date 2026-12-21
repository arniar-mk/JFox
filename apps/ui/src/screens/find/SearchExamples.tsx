import floating from '../../components/Floating.module.css';
import type { ContentKind } from '../../data/types';
import { Icon } from '../../design/icons';
import { t, tKind } from '../../i18n';
import { Link } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useCapabilities, useContentKind } from '../../shell/CatalogContext';
import { useUserState } from '../../state/UserStoreContext';
import { selectFollows } from '../../state/userStore';
import { exampleSources, type ExampleSource } from './request';
import styles from './SearchExamples.module.css';

function exampleText(source: ExampleSource, kind: ContentKind): string {
  switch (source.kind) {
    case 'release':
      return tKind('find.example.release', kind);
    case 'dialogue':
      return t('find.example.dialogue');
    case 'series':
      return t('find.example.series', { name: source.name });
    case 'person':
      return t('find.example.person', { name: source.name });
    case 'languages':
      return t('find.example.languages');
    case 'recent':
      return tKind('find.example.recent', kind);
    case 'short':
      return t('find.example.short');
    case 'long':
      return tKind('find.example.long', kind);
    case 'seriesRecent':
      return t('find.example.seriesRecent', { name: source.name });
    case 'personRecent':
      return t('find.example.personRecent', { name: source.name });
  }
}

/** Examples are ordinary links, so opening one in another tab still works. */
export function SearchExamples({ onChoose }: { onChoose: (text: string) => void }) {
  const { kind } = useContentKind();
  const library = useCapabilities().subtitles;
  const follows = selectFollows(useUserState(), kind);

  return (
    // Keep the input focused until the link is activated, even on browsers that blur it on a tap.
    <div className={styles.examples} onMouseDown={(event) => event.preventDefault()}>
      <div id="find-examples" className={styles.heading}>
        {t('find.examples')}
      </div>
      <ul aria-labelledby="find-examples">
        {exampleSources(follows, library).map((source) => {
          const text = exampleText(source, kind);
          return (
            <li key={source.kind}>
              <Link
                to={href.find(text)}
                className={floating.item}
                onClick={(event) => {
                  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onChoose(text);
                }}
              >
                <Icon name="search" size={14} className={floating.itemIcon} />
                <span className={floating.itemLabel}>{text}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
