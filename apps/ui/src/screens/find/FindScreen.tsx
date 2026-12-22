import { useEffect, useMemo, useRef } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { MenuButton } from '../../components/Menu';
import { Skeleton } from '../../components/Skeleton';
import { Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { Token } from '../../components/Token';
import { useApi, useWatched } from '../../data/ApiContext';
import { encodeTokens } from '../../data/filters';
import type { ContentKind, FilterToken, FollowKind, SearchFacets, TitleSearchResult } from '../../data/types';
import { Icon } from '../../design/icons';
import { t, tKind } from '../../i18n';
import { followLabel, genreLabel } from '../../i18n/content';
import { describeToken, formatCount } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useAsync, useStable, type AsyncState } from '../../lib/hooks';
import { useKept } from '../../lib/kept';
import { navigate, useRoute } from '../../lib/navigation';
import { useCapabilities, useContentKind } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { useUserState, useUserStore } from '../../state/UserStoreContext';
import { isFollowing } from '../../state/userStore';
import styles from './FindScreen.module.css';
import { FilterBar } from './FilterBar';
import { LineResults } from './LineResults';
import { searchLines, type LineResults as Lines } from './lines';
import {
  clipLabel,
  defaultSort,
  filterChips,
  keywordsOf,
  kindInEffect,
  mentionsSubtitleConditions,
  mentionsSubtitles,
  offeredTokens,
  readRequest,
  requestHref,
  resultFact,
  scopeOf,
  sortInEffect,
  sortsFor,
  sourceBeside,
  suggestDrop,
  textAfterEdit,
  toggleTokenNegated,
  toggleValueToken,
  withOnlySubtitled,
  withoutToken,
  type FindSort,
  type FindTab,
} from './request';
import { TitleResults } from './TitleResults';

/** Titles asked for at a time. */
const PAGE_SIZE = 48;

const EMPTY_FACETS: SearchFacets = { categories: [], studios: [], people: [], series: [], directors: [], years: [] };
const FOLLOWABLE_TYPES: ReadonlySet<FilterToken['type']> = new Set(['person', 'series', 'studio', 'director', 'genre']);
const NEGATABLE_TYPES: ReadonlySet<FilterToken['type']> = new Set([
  'genre',
  'studio',
  'person',
  'series',
  'director',
  'keyword',
  'hasSubtitles',
  'subtitleLanguage',
]);

const LOADING = { status: 'loading', data: undefined, error: undefined, refreshing: false } as const;

/** A search that answered `undefined` had nothing to search with yet: for the screen that is still loading. */
function settled<T>(state: AsyncState<T | undefined>): AsyncState<T> {
  return state.status === 'ready' && state.data === undefined ? LOADING : (state as AsyncState<T>);
}

const kindWord = (kind: ContentKind) => tKind('kind', kind);

/** The top bar's search field: where keyboard focus goes when nothing of the request is left to stand on. */
const searchField = () => document.querySelector<HTMLElement>('header input[type=search]');
const tabOf = (tab: FindTab) => document.getElementById(`find-tab-${tab}`);

/** Whether focus is shown (it came from the keyboard). An engine without `:focus-visible` (WebKit before 15.4) throws: then no. */
function focusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return false;
  }
}

/**
 * The control keyboard focus is on is about to go away (a removed token, an
 * action that empties the view): once the change is drawn, focus goes to
 * `next` instead of falling back to the start of the page. Focus left by a
 * pointer is not moved: a tap must not raise a phone's keyboard.
 */
function handOverFocus(next: () => Element | null | undefined) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !focusVisible(active)) return;
  requestAnimationFrame(() => {
    const target = next();
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  });
}

/**
 * Find (#/find?q=&f=&tab=&sort=). The request typed into the top bar's
 * search field is read into filter tokens, which are shown and can be taken
 * away one by one; what matches them is listed as titles or as lines of
 * dialogue. Everything the screen shows is in the address (see request.ts).
 */
export default function FindScreen() {
  const api = useApi();
  const userStore = useUserStore();
  const userState = useUserState();
  const toast = useToast();
  const { query } = useRoute();
  const { kind, kinds } = useContentKind();
  /*
   * The subtitle library. Lines of dialogue come from it: without it there is
   * no 台词 tab, and nothing has subtitles, so nothing is asked of them (no
   * condition on subtitles or dialogue, no 对白最多, no such example).
   */
  const library = useCapabilities().subtitles;
  const tokenList = useRef<HTMLUListElement>(null);

  const request = useMemo(() => readRequest(query), [query]);

  /*
   * The sentence as the interpreter reads it. Not read yet: its answer is
   * written into the address. Read: it says which words each token came from.
   */
  const { text } = request;
  const unread = request.tokens === null ? text : null;
  const reading = useAsync(async () => (text === '' ? null : api.interpretRequest(text)), [api, text]);
  const answer = reading.status === 'ready' && reading.data?.text === text ? reading.data : null;
  const { tab: chosenTab, sort: chosenSort } = request;
  useEffect(() => {
    if (unread === null || answer === null) return;
    const tokens = offeredTokens(answer.tokens, kinds, kindWord, library);
    // Conditions left out are not said by the search field either: it says what the tokens do.
    const dropped = !library && mentionsSubtitleConditions(answer.tokens);
    const text = dropped ? textAfterEdit(unread, tokens) : unread;
    // An order said in words (最新的剧情片) is the order, unless one was chosen.
    navigate(requestHref({ text, tokens, tab: chosenTab, sort: chosenSort ?? answer.sort }), {
      replace: true,
    });
  }, [unread, answer, kinds, library, chosenTab, chosenSort]);

  // The same list until what it says changes: switching tabs or the order does not search again.
  const tokens = useStable(request.tokens && offeredTokens(request.tokens, kinds, kindWord, library));
  const known = tokens ?? [];
  const wording = kindInEffect(known, kind);
  const facets = useAsync(
    async () => (api.getSearchFacets ? api.getSearchFacets(wording) : EMPTY_FACETS),
    [api, wording],
  );
  const available = facets.status === 'ready' && !facets.refreshing ? facets.data : EMPTY_FACETS;
  // While the sentence is being read, the order most requests end up with (no words to rank by).
  const sort = tokens === null ? (chosenSort ?? 'popular') : sortInEffect(chosenSort, tokens, library);

  /* Titles that match every token. */
  const searchKey = JSON.stringify([tokens, kind, sort]);
  // Back finds as many of them as were shown, at once: the sources take a while to answer again.
  const [pages, setPages] = useKept(`find.pages.${searchKey}`, () => 1);
  const [titlesLeft, keepTitles] = useKept<TitleSearchResult | null>(`find.titles.${searchKey}`, () => null);
  const titleSearch = useAsync(async () => {
    if (tokens === null) return null;
    return { of: searchKey, result: await api.searchTitles({ tokens, kind, sort, limit: pages * PAGE_SIZE }) };
  }, [api, tokens, kind, sort, pages, searchKey]);
  const found = titleSearch.data;
  useEffect(() => {
    if (found?.of === searchKey && found.result.titles.length > 0) keepTitles(found.result);
  }, [found, keepTitles, searchKey]);
  const titles = useMemo((): AsyncState<TitleSearchResult> => {
    const shown = found?.of === searchKey ? found.result : titlesLeft;
    if (shown) {
      const refreshing = titleSearch.status === 'loading' || titleSearch.refreshing;
      return { status: 'ready', data: shown, error: undefined, refreshing };
    }
    if (titleSearch.status === 'error') return titleSearch;
    // The last search's, until this one is answered.
    return found ? { status: 'ready', data: found.result, error: undefined, refreshing: true } : LOADING;
  }, [found, searchKey, titleSearch, titlesLeft]);
  const moreFailed = titleSearch.status === 'error';
  const loadingMore = titles.refreshing && titles.data.titles.length < pages * PAGE_SIZE;

  /* Lines of dialogue that contain its words, in the titles the rest of it allows. */
  const lineSearch = useAsync<Lines | null | undefined>(async () => {
    if (tokens === null) return undefined;
    if (!library) return null;
    return searchLines(api, { keywords: keywordsOf(tokens), scope: scopeOf(tokens), kind: wording });
  }, [api, tokens, wording, library]);
  const lines = settled(lineSearch);

  const titleTotal = titles.status === 'ready' ? titles.data.total : null;
  const lineTotal = lines.status === 'ready' && lines.data ? lines.data.total : null;
  // Words that match no title but do match dialogue are most likely a line someone remembers.
  const tab: FindTab = !library
    ? 'titles'
    : (chosenTab ?? (titleTotal === 0 && lineTotal !== null && lineTotal > 0 ? 'lines' : 'titles'));

  // Nothing is found without a source that is on: an empty result says where to add one.
  const sources = useWatched('sources', (api) => api.getSources(), []);
  const withoutSources =
    sources.status === 'ready' && !sources.data.some((source) => source.enabled)
      ? sources.data.length === 0
        ? 'none'
        : 'off'
      : null;

  /* Nothing matches all of them: how many titles match all but one, for each one. */
  const stuck = tokens !== null && tokens.length > 1 && titleTotal === 0 && !titles.refreshing;
  const without = useAsync(async () => {
    if (!stuck || tokens === null) return undefined;
    const answers = await Promise.all(
      tokens.map((_, index) => api.searchTitles({ tokens: withoutToken(tokens, index), kind, limit: 1 })),
    );
    return answers.map((result) => result.total);
  }, [api, tokens, kind, stuck]);
  const drop =
    stuck && without.status === 'ready' && without.data && !without.refreshing
      ? suggestDrop(known, without.data)
      : undefined;

  // Edited tokens rewrite the text too: the search field shows it, and sending it again must not bring one back.
  const go = (next: { tokens?: readonly FilterToken[]; tab?: FindTab | null; sort?: FindSort | null }) => {
    const text = next.tokens ? textAfterEdit(request.text, next.tokens) : request.text;
    navigate(requestHref({ text, tokens, tab: chosenTab, sort: chosenSort, ...next }), { replace: true });
  };

  const tokenButtons = () => [
    ...(tokenList.current?.querySelectorAll<HTMLButtonElement>(`.${styles.token} button:last-child`) ?? []),
  ];
  /**
   * Removed with its own button: keyboard focus stays in the row, on the
   * token that took its place; with the last one gone, in the search field.
   */
  const removeFromRow = (index: number, position: number, length: number) => {
    handOverFocus(() => {
      const buttons = tokenButtons();
      return buttons.length > 0 ? buttons[Math.min(position, buttons.length - 1)] : searchField();
    });
    go({ tokens: [...known.slice(0, index), ...known.slice(index + length)] });
  };
  /** The token the empty state suggested giving up: the results come back under the tabs. */
  const dropToken = (index: number) => {
    handOverFocus(() => tabOf('titles'));
    go({ tokens: withoutToken(known, index) });
  };
  const clearTokens = () => {
    handOverFocus(searchField);
    go({ tokens: [] });
  };
  const showLines = () => {
    handOverFocus(() => tabOf('lines'));
    go({ tab: 'lines' });
  };
  /** "只看有字幕" adds its token and gives way to it: focus goes to that token. */
  const onlySubtitled = () => {
    handOverFocus(() => {
      const buttons = tokenButtons();
      return buttons[buttons.length - 1];
    });
    go({ tokens: withOnlySubtitled(known) });
  };

  /** The words of the request a token was read from, when they are not already in its label (剧情片 for 类型：剧情). */
  const sourceOf = (token: FilterToken, label: string): string | undefined => {
    const index = answer ? answer.tokens.findIndex((read) => encodeTokens([read]) === encodeTokens([token])) : -1;
    return index >= 0 ? sourceBeside(text.slice(...answer!.spans[index]!), label) : undefined;
  };

  if (reading.status === 'error' && unread !== null) {
    return (
      <Page title={t('find.title')}>
        <EmptyState
          icon="warning"
          title={t('state.error')}
          action={
            <Button variant="primary" onClick={reading.reload}>
              {t('action.retry')}
            </Button>
          }
        />
      </Page>
    );
  }

  const handleMore = () => {
    if (moreFailed) titleSearch.reload();
    else if (!loadingMore) setPages((shown) => shown + 1);
  };

  const orders = sortsFor(known, library);
  const chips = filterChips(known);
  const shortcuts =
    tab === 'titles' && tokens?.length === 0
      ? (() => {
          const seen = new Set<string>();
          const deduped: Array<(typeof available.categories)[number]> = [];
          for (const category of available.categories) {
            const key = genreLabel(category.label).trim().toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            deduped.push(category);
            if (deduped.length >= 8) break;
          }
          return deduped;
        })()
      : [];
  const followableTokens =
    tab === 'titles'
      ? known
          .filter(
            (token): token is Extract<FilterToken, { type: FollowKind }> =>
              !token.negated && FOLLOWABLE_TYPES.has(token.type),
          )
          .filter(
            (token, index, list) =>
              list.findIndex((other) => other.type === token.type && other.value === token.value) === index,
          )
          .slice(0, 4)
      : [];
  const showSubtitles =
    tab === 'titles' && library && tokens !== null && !mentionsSubtitles(tokens) && titleTotal !== 0;

  return (
    <Page>
      <div className={styles.heading}>
        <h1>{t('find.title')}</h1>
        <div className={styles.tools}>
          {tab === 'titles' && titleTotal !== 0 && orders.length > 1 && (
            <MenuButton<FindSort>
              label={t('find.sort')}
              text={t(`find.sort.${sort}`)}
              icon="sort"
              align="end"
              disabled={tokens === null}
              onSelect={(value) => go({ sort: value === defaultSort(known) ? null : value })}
              items={orders.map((value) => ({
                value,
                label: t(`find.sort.${value}`),
                checked: value === sort,
              }))}
            />
          )}
          <FilterBar
            kind={wording}
            tokens={known}
            facets={available}
            loading={facets.status === 'loading' || facets.refreshing}
            disabled={tokens === null}
            onChange={(next) => go({ tokens: next })}
          />
        </div>
      </div>
      {(tokens === null || tokens.length > 0) && (
        <div className={styles.request}>
          {tokens === null ? (
            <>
              <span className={styles.label}>{t('find.request.understood')}</span>
              <span className={styles.tokens} role="status" aria-label={t('state.loading')}>
                <Skeleton width={136} height={28} />
                <Skeleton width={88} height={28} />
                <Skeleton width={96} height={28} />
              </span>
            </>
          ) : (
            <>
              <span id="find-request" className={styles.label}>
                {t(request.text === '' ? 'find.request.filters' : 'find.request.understood')}
              </span>
              <ul ref={tokenList} className={styles.tokens} aria-labelledby="find-request">
                {chips.map(({ token, index, range }, position) => {
                  const label = range ?? describeToken(token, wording);
                  const negatable = NEGATABLE_TYPES.has(token.type);
                  return (
                    <li key={JSON.stringify(token)} className={styles.token}>
                      <Token
                        label={label}
                        source={range ? undefined : sourceOf(token, label)}
                        negated={Boolean(token.negated)}
                        onToggleNegated={negatable ? () => go({ tokens: toggleTokenNegated(known, index) }) : undefined}
                        toggleTitle={negatable ? t('find.filter.toggleNegated') : undefined}
                        onRemove={() => removeFromRow(index, position, range ? 2 : 1)}
                      />
                    </li>
                  );
                })}
                {chips.length > 1 && (
                  <li>
                    <button className={styles.clear} type="button" onClick={clearTokens}>
                      {t('find.filter.clear')}
                    </button>
                  </li>
                )}
              </ul>
            </>
          )}
        </div>
      )}
      <div className={styles.bar}>
        <Tabs<FindTab>
          label={t('find.tabs')}
          idBase="find"
          value={tab}
          onChange={(value) => go({ tab: value })}
          tabs={[
            { value: 'titles', label: t('find.tab.titles'), count: titleTotal ?? undefined },
            ...(library
              ? [{ value: 'lines' as const, label: t('find.tab.lines'), count: lineTotal ?? undefined }]
              : []),
          ]}
        />
        {(showSubtitles || shortcuts.length > 0 || followableTokens.length > 0) && (
          <div className={styles.quick} role="group" aria-label={t('find.filter.quick')}>
            {followableTokens.map((token) => {
              const following = isFollowing(userState, { kind: token.type, name: token.value });
              const display = followLabel(token.type, token.value);
              return (
                <button
                  key={`follow:${token.type}:${token.value}`}
                  type="button"
                  aria-pressed={following}
                  className={cx(styles.followChip, following && styles.followActive)}
                  onClick={() => {
                    userStore.setFollowing({ kind: token.type, name: token.value, contentKind: wording }, !following);
                    toast(t(following ? 'find.unfollowed' : 'find.followed', { name: display }));
                  }}
                >
                  <Icon name={following ? 'check' : 'plus'} size={12} />
                  <span>{t(following ? 'find.following' : 'find.follow', { name: display })}</span>
                </button>
              );
            })}
            {showSubtitles && (
              <Button icon="subtitles" onClick={onlySubtitled} data-find-subtitles="">
                {t('find.onlySubtitled')}
              </Button>
            )}
            {shortcuts.map(({ label }) => (
              <button
                key={label}
                type="button"
                className={styles.chip}
                onClick={() => {
                  handOverFocus(() => tokenButtons()[0]);
                  go({ tokens: toggleValueToken(known, 'genre', label) });
                }}
              >
                {genreLabel(label)}
              </button>
            ))}
          </div>
        )}
        {tab === 'lines' && lines.status === 'ready' && lines.data && lines.data.groups.length > 0 && (
          <p className={cx(styles.summary, 'num')}>
            {t('find.lines.summary', { n: formatCount(lines.data.groups.length) })}
          </p>
        )}
      </div>

      {/* Each tab names its panel; only the one in view has anything in it. */}
      <div
        role="tabpanel"
        id="find-panel-titles"
        aria-labelledby="find-tab-titles"
        aria-busy={titles.refreshing || undefined}
        hidden={tab !== 'titles'}
      >
        {tab === 'titles' && (
          <TitleResults
            results={titles}
            onRetry={titleSearch.reload}
            tokens={known}
            fact={resultFact(sort, known)}
            onMore={handleMore}
            loadingMore={loadingMore}
            moreFailed={moreFailed}
            drop={drop && { label: clipLabel(describeToken(known[drop.index]!, wording)), ...drop }}
            lineCount={lineTotal ?? 0}
            onRemove={dropToken}
            onClear={clearTokens}
            onShowLines={showLines}
            withoutSources={withoutSources}
          />
        )}
      </div>
      {library && (
        <div
          role="tabpanel"
          id="find-panel-lines"
          aria-labelledby="find-tab-lines"
          aria-busy={lines.refreshing || undefined}
          hidden={tab !== 'lines'}
        >
          {tab === 'lines' && <LineResults results={lines} onRetry={lineSearch.reload} />}
        </div>
      )}
    </Page>
  );
}
