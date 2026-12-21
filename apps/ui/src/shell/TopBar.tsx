import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { IconButton } from '../components/IconButton';
import { SearchField } from '../components/SearchField';
import { t, tKind } from '../i18n';
import { cx } from '../lib/cx';
import { tabbablesIn } from '../lib/floating';
import { useCompact, useDismiss } from '../lib/hooks';
import { navigate } from '../lib/navigation';
import { isApplePlatform } from '../lib/platform';
import { href, type RouteMatch } from '../lib/routes';
import { SearchExamples } from '../screens/find/SearchExamples';
import { usePreference } from '../state/UserStoreContext';
import { useContentKind } from './CatalogContext';
import { KindSwitch } from './KindSwitch';
import styles from './TopBar.module.css';

export interface TopBarProps {
  route: RouteMatch;
  /** Receives the element that screen actions are rendered into. */
  onActionsSlot: (element: HTMLElement | null) => void;
}

/**
 * The top bar: the search field (Enter goes to Find), the reserved place for
 * the content-kind switch, the slot for a screen's own actions, and the
 * incognito toggle. It floats over the content and stays in view.
 */
export function TopBar({ route, onActionsSlot }: TopBarProps) {
  const compact = useCompact();
  const search = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [incognito, setIncognito] = usePreference('incognito');
  const { kind } = useContentKind();
  const routeQuery = route.name === 'find' ? (route.query.q ?? '') : '';
  const [text, setText] = useState(routeQuery);
  const [showExamples, setShowExamples] = useState(false);
  const examplesOpen = route.name === 'find' && text === '' && showExamples;
  useDismiss(examplesOpen, () => setShowExamples(false), [search]);

  // The field mirrors the Find query, and empties when leaving Find.
  useEffect(() => {
    setText(routeQuery);
    setShowExamples(false);
  }, [routeQuery, route.name]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
        setShowExamples(document.activeElement === input.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onSearchKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!examplesOpen || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      input.current?.focus({ preventScroll: true });
      setShowExamples(false);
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
        <div
          ref={search}
          className={styles.search}
          onFocus={(event) => {
            if (event.target === input.current) setShowExamples(true);
          }}
          onClick={(event) => {
            if (event.target === input.current) setShowExamples(true);
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setShowExamples(false);
          }}
          onKeyDown={onSearchKey}
        >
          <SearchField
            ref={input}
            value={text}
            onChange={(value) => {
              setText(value);
              if (value === '' && route.name === 'find') input.current?.focus();
              setShowExamples(value === '');
            }}
            onSubmit={(value) => {
              setShowExamples(false);
              navigate(href.find(value));
            }}
            label={t('search.label')}
            placeholder={tKind('search.placeholder', kind)}
            hint={compact ? undefined : isApplePlatform() ? '⌘K' : 'Ctrl K'}
          />
          {examplesOpen && (
            <SearchExamples
              onChoose={(value) => {
                // Picking the current request again after clearing the field does not change routeQuery.
                setText(value);
                setShowExamples(false);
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
