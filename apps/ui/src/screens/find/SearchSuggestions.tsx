import type { ReactNode } from 'react';
import floating from '../../components/Floating.module.css';
import { IconButton } from '../../components/IconButton';
import type { ContentKind } from '../../data/types';
import { Icon, type IconName } from '../../design/icons';
import { t, tKind } from '../../i18n';
import { Link } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useCapabilities, useContentKind } from '../../shell/CatalogContext';
import { useUserState } from '../../state/UserStoreContext';
import { selectFollows } from '../../state/userStore';
import { exampleSources, type ExampleSource } from './request';
import styles from './SearchSuggestions.module.css';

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

export interface SearchSuggestionsProps {
  /** What was searched for before, most recent first. */
  recent: readonly string[];
  /** Also show what can be asked for. */
  examples: boolean;
  onChoose: (text: string) => void;
  onClear: () => void;
}

/** Under the search field while nothing new is typed: the last searches, and on Find a few examples. */
export function SearchSuggestions({ recent, examples, onChoose, onClear }: SearchSuggestionsProps) {
  const { kind } = useContentKind();
  const library = useCapabilities().subtitles;
  const follows = selectFollows(useUserState(), kind);

  return (
    // Keep the input focused until the link is activated, even on browsers that blur it on a tap.
    <div className={styles.suggestions} onMouseDown={(event) => event.preventDefault()}>
      {recent.length > 0 && (
        <Group id="find-recent" heading={t('find.recent')} icon="history" texts={recent} onChoose={onChoose}>
          <IconButton variant="plain" size="sm" icon="trash" label={t('find.recent.clear')} onClick={onClear} />
        </Group>
      )}
      {examples && (
        <Group
          id="find-examples"
          heading={t('find.examples')}
          icon="search"
          texts={exampleSources(follows, library).map((source) => exampleText(source, kind))}
          onChoose={onChoose}
        />
      )}
    </div>
  );
}

/** Searches as ordinary links, so opening one in another tab still works. */
function Group({
  id,
  heading,
  icon,
  texts,
  onChoose,
  children,
}: {
  id: string;
  heading: string;
  icon: IconName;
  texts: readonly string[];
  onChoose: (text: string) => void;
  /** An action at the end of the heading. After the list in the document, so that the arrows reach the searches first. */
  children?: ReactNode;
}) {
  return (
    <div className={styles.group}>
      <div id={id} className={styles.heading}>
        {heading}
      </div>
      <ul aria-labelledby={id}>
        {texts.map((text) => (
          <li key={text}>
            <Link
              to={href.find(text)}
              className={floating.item}
              onClick={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onChoose(text);
              }}
            >
              <Icon name={icon} size={14} className={floating.itemIcon} />
              <span className={floating.itemLabel}>{text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {children && <div className={styles.action}>{children}</div>}
    </div>
  );
}
