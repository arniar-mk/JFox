import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Cover, coverRatioFor } from '../../components/Cover';
import { Drawer } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { MetaLine } from '../../components/MetaLine';
import { Spinner } from '../../components/Progress';
import { SearchField } from '../../components/SearchField';
import { Segmented } from '../../components/Segmented';
import { Select } from '../../components/Select';
import { StatusDot, type StatusTone } from '../../components/StatusDot';
import { useToast } from '../../components/Toast';
import { useApi } from '../../data/ApiContext';
import { ApiError } from '../../data/api';
import {
  isEpisodic,
  type ContentKind,
  type LanguageCode,
  type SubtitleSummary,
  type TitleSummary,
} from '../../data/types';
import { Icon } from '../../design/icons';
import { t } from '../../i18n';
import {
  formatClock,
  formatCount,
  formatEpisode,
  formatRuntime,
  languageName,
  localized,
  titleName,
} from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useAsync } from '../../lib/hooks';
import { readTextFile } from '../../lib/textFile';
import { SUBTITLE_EXTENSIONS } from '../../state/localPlayback';
import styles from './ImportDrawer.module.css';
import {
  arrangeChoices,
  canImportInto,
  firstLines,
  languageChoices,
  readDraft,
  replacesImport,
  runtimeFit,
  unitTakesImport,
  type ImportDraft,
} from './importDraft';
import { aboutLanguages } from './text';
import { useUndoToast } from './useUndoToast';

const FORMAT_NAMES = { srt: 'SubRip', vtt: 'WebVTT' } as const;
/** A long list of problems starts with this many; a list of up to `PROBLEMS_ALL` is shown whole. */
const PROBLEMS_SHOWN = 4;
const PROBLEMS_ALL = 6;

export interface ImportDrawerProps {
  /** The file to import; `null` closes the drawer. Give the drawer a new `key` with every file. */
  file: File | null;
  /** How many files come after this one. */
  waiting: number;
  /** The content kind in view: the titles offered belong to it. */
  kind: ContentKind;
  /** This file is imported, or skipped. */
  onNext: () => void;
  /** No file any more, the waiting ones neither. */
  onClose: () => void;
  /** Another file was picked in place of one that could not be read. */
  onAnother: (files: File[]) => void;
}

/**
 * Binds a local subtitle file to a title: what the file holds and what was
 * wrong with it, the language it is in, the title it belongs to, and the
 * confirmation. The file is read and checked here; it goes to the `Api` only
 * on confirmation and never leaves the device. The library lists the import
 * from then on (`SubtitleLibraryStatus.imported`).
 */
export function ImportDrawer({ file, waiting, kind, onNext, onClose, onAnother }: ImportDrawerProps) {
  const api = useApi();
  const toast = useToast();
  const undoToast = useUndoToast();
  const read = useAsync(async () => (file ? readDraft(file.name, await readTextFile(file)) : null), [file]);
  const result = read.status === 'ready' ? read.data : null;
  const draft = typeof result === 'string' ? null : result;
  const unreadable = read.status !== 'loading' && !draft;
  const picker = useRef<HTMLInputElement>(null);

  const [chosenLanguage, setLanguage] = useState<LanguageCode | null>(null);
  const [title, setTitle] = useState<TitleSummary | null>(null);
  const [episodeId, setEpisodeId] = useState<string | null>(null);
  const [allProblems, setAllProblems] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'invalid' | 'notFound' | 'other' | null>(null);
  const language = chosenLanguage ?? draft?.language ?? 'zh';

  // A catalogue code in the file name finds the title without asking, among the titles of the kind in view.
  const codeHint = draft?.codeHint ?? null;
  useEffect(() => {
    if (!codeHint) return;
    let cancelled = false;
    (async () => {
      const { tokens } = await api.interpretRequest(codeHint);
      const { titles } = await api.searchTitles({ tokens, kind, limit: 2 });
      const only = titles.length === 1 ? titles[0] : undefined;
      if (!cancelled && only && canImportInto(only)) setTitle((current) => current ?? only);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, codeHint, kind]);

  // An episodic title takes subtitles per episode.
  const episodicId = title && isEpisodic(title) ? title.id : null;
  const detail = useAsync(
    async () => (episodicId ? { of: episodicId, title: await api.getTitle(episodicId) } : null),
    [api, episodicId],
  );
  // Until it is answered for this title, the answer for the one chosen before is still there.
  const answered = detail.data?.of === episodicId;
  const episodes = (answered && detail.data?.title?.episodes) || [];
  const episode =
    episodes.find((e) => e.id === episodeId) ?? episodes.find((e) => unitTakesImport(e.subtitles)) ?? null;

  // What the chosen film, or episode, has so far.
  const present = (episodicId ? episode?.subtitles : title?.subtitles) ?? null;
  const runtime = title ? (episodicId ? (episode?.runtimeMinutes ?? null) : title.runtimeMinutes) : null;
  const fit = draft && title ? runtimeFit(draft.lastEndMs, runtime) : null;
  const folded = !allProblems && draft !== null && draft.diagnostics.length > PROBLEMS_ALL;
  const ready =
    draft !== null &&
    title !== null &&
    (episodicId === null || (episode !== null && unitTakesImport(episode.subtitles)));

  const confirm = async () => {
    if (!draft || !title || !ready) return;
    setBusy(true);
    setFailure(null);
    const target = { titleId: title.id, episodeId: episode?.id ?? null };
    try {
      const { cueCount, replaced } = await api.importSubtitles({
        target,
        filename: draft.filename,
        content: draft.content,
        language,
      });
      const done = replaced
        ? aboutLanguages('subtitles.imported.replaced', [language])
        : t('subtitles.import.done', { n: formatCount(cueCount) });
      // Behind the drawer of the next file the toast can be read, but its Undo not be pressed.
      if (replaced && waiting === 0) undoToast(done, target, [replaced]);
      else toast(done);
      onNext();
    } catch (error) {
      const code = error instanceof ApiError ? error.code : null;
      setFailure(code === 'invalid' ? 'invalid' : code === 'not-found' ? 'notFound' : 'other');
      setBusy(false);
    }
  };

  return (
    <Drawer
      open={file !== null}
      onClose={onClose}
      title={t('subtitles.import')}
      actions={
        unreadable ? (
          <Button onClick={onNext}>{t(waiting > 0 ? 'subtitles.import.skip' : 'action.close')}</Button>
        ) : (
          <>
            <Button onClick={onNext}>{t(waiting > 0 ? 'subtitles.import.skip' : 'action.cancel')}</Button>
            <Button
              variant="primary"
              busy={busy}
              busyLabel={t('subtitles.import.importing')}
              disabled={!ready}
              onClick={() => void confirm()}
            >
              {t('subtitles.import.confirm')}
            </Button>
          </>
        )
      }
    >
      {read.status === 'loading' && (
        <div className={styles.reading} role="status">
          <Spinner />
          <span>{t('subtitles.import.reading')}</span>
        </div>
      )}
      {unreadable && (
        <>
          <p className={cx(styles.filename, 'selectable')}>{file?.name}</p>
          <EmptyState
            size="inline"
            icon="file"
            title={t(result === 'tooLarge' ? 'subtitles.import.tooLarge' : 'subtitles.import.unreadable')}
            detail={result === 'tooLarge' ? undefined : t('subtitles.import.unreadable.detail')}
            action={<Button onClick={() => picker.current?.click()}>{t('file.choose')}</Button>}
          />
          <input
            ref={picker}
            type="file"
            hidden
            tabIndex={-1}
            accept={SUBTITLE_EXTENSIONS.join(',')}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              if (files.length > 0) onAnother(files);
            }}
          />
        </>
      )}
      {draft && (
        <div className={styles.form}>
          <FileSummary draft={draft} language={language} />

          {draft.diagnostics.length > 0 && (
            <div className={styles.group}>
              <Remark tone="attention" title={describeProblems(draft)} />
              <ul className={styles.problems}>
                {(folded ? draft.diagnostics.slice(0, PROBLEMS_SHOWN) : draft.diagnostics).map((problem, i) => (
                  <li key={i} className={styles.problem}>
                    <span className={cx(styles.problemLine, 'num')}>
                      {t('subtitles.import.line', { n: problem.line })}
                    </span>
                    <span>{t(`subtitles.problem.${problem.code}`)}</span>
                  </li>
                ))}
              </ul>
              {folded && (
                <Button className={styles.more} onClick={() => setAllProblems(true)}>
                  {t('subtitles.import.all', { n: draft.diagnostics.length })}
                </Button>
              )}
            </div>
          )}

          <Group label={t('subtitles.import.language')}>
            <Segmented
              block
              label={t('subtitles.import.language')}
              options={languageChoices(draft.language).map((value) => ({ value, label: languageName(value) }))}
              value={language}
              onChange={setLanguage}
            />
          </Group>

          <Group label={t('subtitles.import.target')}>
            <TitlePicker
              kind={kind}
              language={language}
              chosen={title}
              present={present}
              onChoose={(next) => {
                setTitle(next);
                setEpisodeId(null);
                setFailure(null);
              }}
            />
            {episodicId && episodes.length > 0 && (
              <Select
                className={styles.episode}
                label={t('subtitles.import.episode')}
                options={episodes.map((e) => ({
                  value: e.id,
                  label: [formatEpisode(e), localized(e.name)].filter(Boolean).join(' '),
                  disabled: !unitTakesImport(e.subtitles),
                }))}
                value={episode?.id ?? episodes[0]!.id}
                onChange={setEpisodeId}
              />
            )}
            {fit && (
              <Remark
                tone="attention"
                title={
                  fit.kind === 'longer'
                    ? t('subtitles.import.longer', { n: fit.minutes })
                    : t('subtitles.import.shorter', {
                        time: formatClock(draft.lastEndMs),
                        runtime: formatRuntime(runtime ?? 0),
                      })
                }
              />
            )}
          </Group>

          {failure && (
            <Remark
              tone="error"
              title={t('subtitles.import.failed')}
              detail={t(`subtitles.import.failed.${failure}`)}
            />
          )}
        </div>
      )}
    </Drawer>
  );
}

function describeProblems({ problems }: ImportDraft): string {
  if (problems.skipped > 0 && problems.repaired > 0) return t('subtitles.import.problems', problems);
  if (problems.skipped > 0) return t('subtitles.import.skipped', { n: problems.skipped });
  return t('subtitles.import.repaired', { n: problems.repaired });
}

/** The file: its name, how much it holds and how it starts. */
function FileSummary({ draft, language }: { draft: ImportDraft; language: LanguageCode }) {
  return (
    <div>
      <p className={cx(styles.filename, 'selectable')}>{draft.filename}</p>
      <MetaLine
        size="sm"
        separator="dot"
        items={[
          FORMAT_NAMES[draft.format],
          { text: t('subtitles.import.cues', { n: formatCount(draft.cues.length) }), numeric: true },
          { text: t('subtitles.import.until', { time: formatClock(draft.lastEndMs) }), numeric: true },
        ]}
      />
      <div className={styles.start} lang={language}>
        {firstLines(draft).map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </div>
  );
}

/** A labelled part of the form. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className={styles.group} role="group" aria-labelledby={id}>
      <p id={id} className={styles.label}>
        {label}
      </p>
      {children}
    </div>
  );
}

/** Something to know about the file, said in a line: a status dot, what is the case, one more line if needed. */
function Remark({ tone, title, detail }: { tone: StatusTone; title: string; detail?: string }) {
  return (
    <div className={styles.remark} role={tone === 'error' ? 'alert' : undefined}>
      <StatusDot tone={tone} className={styles.remarkDot} />
      <p className={styles.remarkTitle}>{title}</p>
      {detail && <p className={styles.remarkDetail}>{detail}</p>}
    </div>
  );
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/**
 * Chooses the title a file belongs to: a search by name or code, over a short
 * list that starts with the titles the library has nothing for. A title the
 * library already covers cannot be chosen; one with an import in this
 * language says that it is replaced.
 */
function TitlePicker({
  kind,
  language,
  chosen,
  present,
  onChoose,
}: {
  kind: ContentKind;
  language: LanguageCode;
  chosen: TitleSummary | null;
  /** The subtitles of the chosen title, or of the episode chosen in it. */
  present: SubtitleSummary | null;
  onChoose: (title: TitleSummary) => void;
}) {
  const api = useApi();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 160);
  const found = useAsync(async () => {
    const tokens = query === '' ? [] : (await api.interpretRequest(query)).tokens;
    return (await api.searchTitles({ tokens, kind, limit: query === '' ? 48 : 12 })).titles;
  }, [api, query, kind]);
  const listed = arrangeChoices(found.status === 'ready' ? found.data : [], chosen, query === '');

  return (
    <>
      <SearchField
        glass={false}
        value={text}
        onChange={setText}
        label={t('subtitles.import.target')}
        placeholder={t('subtitles.import.search')}
      />
      <ul className={styles.choices}>
        {listed.map((title) => {
          const open = canImportInto(title);
          const isChosen = title.id === chosen?.id;
          // What a row of the app says under a name: the code, or for a series how many episodes; then the runtime.
          const facts = [
            title.code ?? (title.episodeCount ? t('unit.episodes', { n: title.episodeCount }) : null),
            title.runtimeMinutes !== null ? formatRuntime(title.runtimeMinutes) : null,
          ].filter((fact): fact is string => fact !== null);
          return (
            <li key={title.id}>
              <button
                type="button"
                className={styles.choice}
                aria-pressed={isChosen}
                disabled={!open}
                onClick={() => onChoose(title)}
              >
                <Cover
                  cover={title.cover}
                  seed={title.id}
                  ratio={coverRatioFor(title.kind)}
                  radius="xs"
                  className={styles.thumb}
                />
                <span className={styles.choiceText}>
                  <span className={styles.choiceName}>{titleName(title)}</span>
                  {facts.length > 0 && (
                    <span className={cx(styles.choiceFacts, 'num')}>
                      {facts.map((fact, i) => (
                        <span key={fact} className={i > 0 ? styles.nextFact : undefined}>
                          {fact}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
                <span className={styles.choiceEnd}>
                  {!open
                    ? t('subtitles.import.inLibrary')
                    : replacesImport(isChosen ? present : title.subtitles, language) &&
                      aboutLanguages('subtitles.import.replaces', [language])}
                  {isChosen && <Icon name="check" size={16} className={styles.check} />}
                </span>
              </button>
            </li>
          );
        })}
        {found.status === 'ready' && listed.length === 0 && query !== '' && (
          <li className={styles.noMatch}>{t('subtitles.import.noMatch')}</li>
        )}
      </ul>
    </>
  );
}
