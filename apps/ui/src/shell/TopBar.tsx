import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { IconButton } from '../components/IconButton';
import { SearchField } from '../components/SearchField';
import { t, tKind } from '../i18n';
import { cx } from '../lib/cx';
import { tabbablesIn } from '../lib/floating';
import { useCompact, useDismiss } from '../lib/hooks';
import { goBack, navigate, useCanGoBack } from '../lib/navigation';
import { isApplePlatform } from '../lib/platform';
import { href, type RouteMatch } from '../lib/routes';
import { SearchSuggestions } from '../screens/find/SearchSuggestions';
import { usePreference, useUserState, useUserStore } from '../state/UserStoreContext';
import { useContentKind } from './CatalogContext';
import { KindSwitch } from './KindSwitch';
import styles from './TopBar.module.css';

export interface TopBarProps {
  route: RouteMatch;
  /** Receives the element that screen actions are rendered into. */
  onActionsSlot: (element: HTMLElement | null) => void;
}

/**
 * The top bar: Back, which takes one step at a time and stands in the same
 * place on every page, the search field (Enter goes to Find; until something
 * new is typed it offers the last searches), the reserved place for
 * the content-kind switch, the slot for a screen's own actions, and the
 * incognito toggle. It floats over the content and stays in view.
 */
export function TopBar({ route, onActionsSlot }: TopBarProps) {
  const compact = useCompact();
  const back = useCanGoBack();
  const search = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [incognito, setIncognito] = usePreference('incognito');
  const { kind } = useContentKind();
  const routeQuery = route.name === 'find' ? (route.query.q ?? '') : '';
  const [text, setText] = useState(routeQuery);
  const store = useUserStore();
  const recent = useUserState().searches.filter((entry) => entry !== text);
  // Over a query already run only the other searches are of use; examples are for an empty field.
  const examples = route.name === 'find' && text === '';
  const [suggesting, setSuggesting] = useState(false);
  const suggestionsOpen = suggesting && (text === '' || text === routeQuery) && (recent.length > 0 || examples);
  useDismiss(suggestionsOpen, () => setSuggesting(false), [search]);

  // The field mirrors the Find query, and empties when leaving Find.
  useEffect(() => {
    setText(routeQuery);
    setSuggesting(false);
  }, [routeQuery, route.name]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
        setSuggesting(document.activeElement === input.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onSearchKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!suggestionsOpen || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      input.current?.focus({ preventScroll: true });
      setSuggesting(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = tabbablesIn(event.currentTarget);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const at = items.indexOf(event.target as HTMLElement);
      items[(at + step + items.length) % items.length]?.focus();
    }
  };

  useEffect(() => {
    const element = sentinel.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry?.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={sentinel} className={styles.sentinel} aria-hidden="true" />
      {/* Desktop shell: the bar is the window's title bar; it is dragged by whatever is not a control. */}
      <header className={cx(styles.bar, 'window-drag')} data-scrolled={scrolled ? '' : undefined}>
        {/* With nowhere to go back to it is dim, so that the field keeps its place; a phone gives the field the room. */}
        {(back || !compact) && (
          <IconButton
            icon="chevronLeft"
            label={t('action.back')}
            tooltip={compact ? false : 'bottom'}
            disabled={!back}
            onClick={() => goBack(href.home())}
          />
        )}
        <div
          ref={search}
          className={styles.search}
          onFocus={(event) => {
            if (event.target === input.current) setSuggesting(true);
          }}
          onClick={(event) => {
            if (event.target === input.current) setSuggesting(true);
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSuggesting(false);
          }}
          onKeyDown={onSearchKey}
        >
          <SearchField
            ref={input}
            value={text}
            onChange={(value) => {
              setText(value);
              if (value === '') input.current?.focus();
              setSuggesting(value === '');
            }}
            onSubmit={(value) => {
              setSuggesting(false);
              store.rememberSearch(value);
              navigate(href.find(value));
            }}
            label={t('search.label')}
            placeholder={tKind(compact ? 'search.placeholder.short' : 'search.placeholder', kind)}
            hint={compact ? undefined : isApplePlatform() ? '⌘K' : 'Ctrl K'}
          />
          {suggestionsOpen && (
            <SearchSuggestions
              recent={recent}
              examples={examples}
              onChoose={(value) => {
                store.rememberSearch(value);
                // Picking the current request again after clearing the field does not change routeQuery.
                setText(value);
                setSuggesting(false);
              }}
              onClear={() => {
                store.clearSearches();
                input.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </div>
        <KindSwitch className={styles.kind} block={compact} />
        <div className={styles.space} />
        <div ref={onActionsSlot} className={styles.actions} />
        <IconButton
          icon="incognito"
          label={t('incognito.label')}
          pressed={incognito}
          onClick={() => setIncognito(!incognito)}
          tooltip="left"
        />
      </header>
    </>
  );
}
