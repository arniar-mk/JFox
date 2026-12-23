import type { ReactNode } from 'react';
import floating from '../../components/Floating.module.css';
import { IconButton } from '../../components/IconButton';
import { nameOf } from '../../data/names';
import { Icon, type IconName } from '../../design/icons';
import { t } from '../../i18n';
import { followLabel } from '../../i18n/content';
import { Link } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useContentKind } from '../../shell/CatalogContext';
import { useUserState } from '../../state/UserStoreContext';
import { selectFollows } from '../../state/userStore';
import { exampleSources, exampleText } from './request';
import styles from './SearchSuggestions.module.css';
import { useAnySubtitles } from './useAnySubtitles';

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
  const subtitles = useAnySubtitles(kind);
  const follows = selectFollows(useUserState(), kind);

  return (
    // Keep the input focused until the link is activated, even on browsers that blur it on a tap.
    <div className={styles.suggestions} onMouseDown={(event) => event.preventDefault()}>
      {recent.length > 0 && (
        <Group
          id="find-recent"
          heading={t('find.recent')}
          icon="history"
          searches={recent.map((text) => ({ text, label: text }))}
          onChoose={onChoose}
        >
          <IconButton variant="plain" size="sm" icon="trash" label={t('find.recent.clear')} onClick={onClear} />
        </Group>
      )}
      {examples && (
        <Group
          id="find-examples"
          heading={t('find.examples')}
          icon="search"
          searches={exampleSources(follows, subtitles).map((source) => ({
            text: exampleText(source, kind, nameOf),
            label: exampleText(source, kind, followLabel),
          }))}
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
  searches,
  onChoose,
  children,
}: {
  id: string;
  heading: string;
  icon: IconName;
  /** What each asks for, and how it is shown. */
  searches: ReadonlyArray<{ readonly text: string; readonly label: string }>;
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
        {searches.map(({ text, label }) => (
          <li key={text}>
            <Link
              to={href.find(text)}
              className={floating.item}
              onClick={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onChoose(text);
              }}
            >
              <Icon name={icon} size={14} className={floating.itemIcon} />
              <span className={floating.itemLabel}>{label}</span>
            </Link>
          </li>
        ))}
      </ul>
      {children && <div className={styles.action}>{children}</div>}
    </div>
  );
}
