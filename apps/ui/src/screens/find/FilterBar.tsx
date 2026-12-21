import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { useApi } from '../../data/ApiContext';
import type { ContentKind, FilterToken, SearchFacets } from '../../data/types';
import { Icon } from '../../design/icons';
import { t, tKind } from '../../i18n';
import { genreLabel, localizeContentText } from '../../i18n/content';
import { formatList } from '../../i18n/format';
import { useCompact } from '../../lib/hooks';
import styles from './FilterBar.module.css';
import { setDurationRange, setYearRange, toggleValueToken } from './request';

type FilterBarProps = {
  kind: ContentKind;
  tokens: readonly FilterToken[];
  facets: SearchFacets;
  loading: boolean;
  disabled: boolean;
  onChange: (tokens: readonly FilterToken[]) => void;
};

function Field({ label, summary, children }: { label: string; summary?: string; children: ReactNode }) {
  return (
    <details className={styles.field} name="find-facet">
      <summary>
        {label}
        <span className={styles.value}>{summary || t('find.filter.any')}</span>
        <Icon name="chevronDown" size={16} />
      </summary>
      <div className={styles.options}>{children}</div>
    </details>
  );
}

interface ValuesProps {
  kind: ContentKind;
  label: string;
  type: 'genre' | 'person' | 'studio' | 'series' | 'director';
  options: readonly string[];
  tokens: readonly FilterToken[];
  loading: boolean;
  formatOption?: (value: string) => string;
  onChange: (tokens: FilterToken[]) => void;
}

const INITIAL_VISIBLE = 80;
const VISIBLE_STEP = 160;

function Values({ kind, label, type, options, tokens, loading, formatOption, onChange }: ValuesProps) {
  const api = useApi();
  const display = (value: string) => (formatOption ? formatOption(value) : value);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);
  const [remote, setRemote] = useState<{ key: string; items: readonly string[]; busy: boolean }>({
    key: '',
    items: [],
    busy: false,
  });
  const selected = tokens.flatMap((token) => (token.type === type && !token.negated ? [token.value] : []));
  const term = query.trim();
  const needle = term.toLowerCase();
  const canSearchRemote = (type === 'studio' || type === 'person') && typeof api.searchFacetValues === 'function';
  const remoteKey = canSearchRemote && term.length >= 2 ? `${kind}:${type}:${term}` : '';

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE);
  }, [needle]);

  useEffect(() => {
    if (!remoteKey || !api.searchFacetValues || (type !== 'studio' && type !== 'person')) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setRemote({ key: remoteKey, items: [], busy: true });
      api
        .searchFacetValues!(kind, type, term)
        .then((items) => {
          if (active) setRemote({ key: remoteKey, items, busy: false });
        })
        .catch(() => {
          if (active) setRemote({ key: remoteKey, items: [], busy: false });
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [api, kind, remoteKey, term, type]);

  const remoteItems = remote.key === remoteKey ? remote.items : [];
  const remoteBusy = remoteKey !== '' && remote.key === remoteKey && remote.busy;

  const combined = [...new Set([...selected, ...options, ...remoteItems])];
  const filtered = combined.filter(
    (item) =>
      !needle ||
      item.toLowerCase().includes(needle) ||
      item.normalize('NFKC').toLowerCase().includes(needle) ||
      display(item).toLowerCase().includes(needle) ||
      display(item).normalize('NFKC').toLowerCase().includes(needle),
  );
  const seen = new Set<string>();
  const choices: string[] = [];
  for (const item of filtered) {
    const key = display(item).normalize('NFKC').trim().toLowerCase();
    if (seen.has(key) && !selected.includes(item)) continue;
    seen.add(key);
    choices.push(item);
  }
  // A person or studio may be known to a source before the local index has seen it.
  if (type !== 'genre' && term && !choices.some((c) => c.toLowerCase() === needle)) choices.push(term);

  const visible = choices.slice(0, visibleCount);
  const remaining = choices.length - visible.length;

  const choose = (value: string) => {
    onChange(toggleValueToken(tokens, type, value));
    setQuery('');
  };

  return (
    <Field label={label} summary={formatList(selected.map(display))}>
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          const value = type === 'genre' ? choices[0] : term;
          if (term && value) choose(value);
        }}
        placeholder={t(
          type === 'person'
            ? 'find.filter.personPlaceholder'
            : type === 'series'
              ? 'find.filter.seriesPlaceholder'
              : type === 'director'
                ? 'find.filter.directorPlaceholder'
                : 'find.filter.searchPlaceholder',
        )}
        className={styles.searchInput}
        aria-label={label}
      />
      {(choices.length > 0 || remoteBusy) && (
        <div className={styles.meta}>
          <span>{remoteBusy ? t('find.filter.searching') : t('find.filter.totalCount', { n: choices.length })}</span>
        </div>
      )}
      <div className={styles.choices}>
        {choices.length === 0 && (
          <span>{t(loading || remoteBusy ? (remoteBusy ? 'find.filter.searching' : 'state.loading') : 'find.filter.empty')}</span>
        )}
        {visible.map((value) => (
          <button key={value} type="button" aria-pressed={selected.includes(value)} onClick={() => choose(value)}>
            {display(value)}
          </button>
        ))}
        {remaining > 0 && (
          <button
            type="button"
            className={styles.moreButton}
            onClick={() => setVisibleCount((prev) => prev + VISIBLE_STEP)}
          >
            {t('find.filter.showMore', { n: remaining })}
          </button>
        )}
      </div>
    </Field>
  );
}

/** Only commit a new search once the viewer applies the complete set of filters. */
export function FilterBar({ kind, tokens, facets, loading, disabled, onChange }: FilterBarProps) {
  const [pending, setPending] = useState<{ original: readonly FilterToken[]; values: readonly FilterToken[] } | null>(
    null,
  );
  const compact = useCompact();
  const formId = useId();
  // Returning to a different query while the dialog is open discards the old draft.
  const draft = pending?.original === tokens ? pending.values : null;
  const setDraft = (values: readonly FilterToken[]) => setPending({ original: tokens, values });
  const close = () => setPending(null);
  const values = draft ?? tokens;
  const selected = values.filter((token) => !token.negated);
  const from = selected.find((token) => token.type === 'releasedFrom')?.year ?? null;
  const until = selected.find((token) => token.type === 'releasedUntil')?.year ?? null;
  const min = selected.find((token) => token.type === 'minRuntime')?.minutes ?? null;
  const max = selected.find((token) => token.type === 'maxRuntime')?.minutes ?? null;
  const year = new Date().getFullYear();
  const years = [...new Set([year, year - 1, year - 2, ...facets.years.slice(0, 5)])].sort((a, b) => b - a);
  const yearRanges = [
    { label: t('find.filter.any'), start: null, end: null },
    ...years.map((value) => ({ label: String(value), start: value, end: value })),
    { label: '2020–2023', start: 2020, end: 2023 },
    { label: t('find.filter.yearBefore', { year: 2020 }), start: null, end: 2019 },
  ];
  const durations = [
    { label: t('find.filter.any'), start: null, end: null },
    { label: t('find.filter.durationShort'), start: null, end: 60 },
    { label: t('find.filter.durationMedium'), start: 60, end: 150 },
    { label: t('find.filter.durationLong'), start: 150, end: null },
  ];
  const yearLabel =
    yearRanges.find((item) => item.start === from && item.end === until)?.label ??
    (from === null
      ? t('token.releasedUntil', { year: until! })
      : until === null
        ? t('token.releasedFrom', { year: from })
        : from === until
          ? String(from)
          : `${from}–${until}`);
  const durationLabel =
    durations.find((item) => item.start === min && item.end === max)?.label ?? `${min ?? 0}–${max ?? '∞'}m`;
  const shared = { kind, tokens: values, onChange: setDraft, loading };

  return (
    <>
      <Button
        icon="filter"
        aria-haspopup="dialog"
        aria-expanded={draft !== null}
        disabled={disabled}
        onClick={() => setDraft(tokens)}
      >
        {t('find.filter.open')}
      </Button>
      <Dialog
        open={draft !== null}
        variant={compact ? 'sheet' : 'dialog'}
        title={t('find.filter.bar')}
        closeButton
        onClose={close}
        actions={
          <>
            <Button disabled={values.length === 0} onClick={() => setDraft([])}>
              {t('find.filter.clear')}
            </Button>
            <Button variant="primary" form={formId} type="submit">
              {t('find.filter.show')}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (draft !== null && draft !== tokens) onChange(draft);
            close();
          }}
        >
          <Values
            {...shared}
            label={t('find.filter.category')}
            type="genre"
            options={facets.categories.map((item) => item.label)}
            formatOption={(v) => genreLabel(v)}
          />
          {kind === 'live-action' && (
            <Values
              {...shared}
              label={t('find.filter.studio')}
              type="studio"
              options={facets.studios}
              formatOption={(v) => localizeContentText(v)}
            />
          )}
          <Values
            {...shared}
            label={tKind('meta.cast', kind)}
            type="person"
            options={facets.people}
            formatOption={(v) => localizeContentText(v)}
          />
          <Values
            {...shared}
            label={t('find.filter.series')}
            type="series"
            options={facets.series ?? []}
            formatOption={(v) => localizeContentText(v)}
          />
          <Values
            {...shared}
            label={tKind('meta.director', kind)}
            type="director"
            options={facets.directors ?? []}
            formatOption={(v) => localizeContentText(v)}
          />
          <Field label={t('find.filter.year')} summary={yearLabel}>
            <div className={styles.choices}>
              {yearRanges.map(({ label, start, end }) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={from === start && until === end}
                  onClick={() => setDraft(setYearRange(values, start, end))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={styles.range}>
              <input
                type="number"
                min={1000}
                max={9999}
                inputMode="numeric"
                aria-label={t('find.filter.yearFrom')}
                placeholder={t('find.filter.yearFrom')}
                value={from ?? ''}
                onChange={(e) => setDraft(setYearRange(values, e.target.value ? Number(e.target.value) : null, until))}
              />
              <span>–</span>
              <input
                type="number"
                min={Math.max(1000, from ?? 0)}
                max={9999}
                inputMode="numeric"
                aria-label={t('find.filter.yearTo')}
                placeholder={t('find.filter.yearTo')}
                value={until ?? ''}
                onChange={(e) => setDraft(setYearRange(values, from, e.target.value ? Number(e.target.value) : null))}
              />
            </div>
          </Field>
          <Field label={t('find.filter.duration')} summary={durationLabel}>
            <div className={styles.choices}>
              {durations.map(({ label, start, end }) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={min === start && max === end}
                  onClick={() => setDraft(setDurationRange(values, start, end))}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
        </form>
      </Dialog>
    </>
  );
}
