import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { Panel } from '../../components/Panel';
import { SectionHeader } from '../../components/SectionHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import type { Api } from '../../data/api';
import { useApi } from '../../data/ApiContext';
import type { Capabilities, RepositoryPreview, Source } from '../../data/types';
import { Icon } from '../../design/icons';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import { navigate, useRoute } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useCapabilities, useContentKind, useIsComputer } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { AddSourceForm } from './AddSourceForm';
import { describeCheckProblem } from './format';
import { InstallDialog } from './InstallDialog';
import { partition, uniqueRepositories, type Activity } from './logic';
import { checkRepository, chosenAtFirst, confirmation, findUpdates } from './repository';
import { SourceRow } from './SourceRow';
import styles from './SourcesScreen.module.css';
import { useNow, useSourceList } from './useSources';

/** Where the focus goes once what held it is gone: a source's switch, or the address field. */
type FocusTarget = { readonly source: string } | 'add';

const isVideo = (source: Source) => source.role === 'video';

/**
 * Sources (#/sources): the plugins that find and play video, and the ones
 * that describe it. The app ships with none; the user adds them from a
 * repository, after a look at what it holds. Only the computer sets them up
 * (they reach hosts and hold permissions): a paired phone sees the list and
 * nothing to change.
 */
export default function SourcesScreen() {
  const api = useApi();
  const { query } = useRoute();
  const { kind } = useContentKind();
  const manage = useIsComputer();
  const capabilities = useCapabilities();
  const toast = useToast();
  const sources = useSourceList(api);
  const { list, load } = sources;
  const now = Math.max(useNow(), sources.loadedAt ?? 0);
  const [video, metadata] = partition(list ?? [], isVideo);
  const fresh = list !== null && list.length === 0;
  const repos = list ? uniqueRepositories(list) : [];
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const handledAdd = useRef<string | null>(null);

  /*
   * What is being done to which source, and switches that were flipped. Both
   * are dropped only after the list has been read again, so a row goes from
   * "正在检查" straight to what the check found.
   */
  const [activities, setActivities] = useState<Readonly<Record<string, Activity>>>({});
  const [intents, setIntents] = useState<Readonly<Record<string, boolean>>>({});
  const [removing, setRemoving] = useState<Source | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const switches = useRef(new Map<string, HTMLButtonElement>());

  const adding = useAddSource(api, capabilities, load, (added) => {
    // From the invitation the form goes with the dialog; under the lists it stays and keeps the focus.
    if (!fresh) return;
    const [first] = [...added.filter(isVideo), ...added.filter((source) => !isVideo(source))];
    if (first) setFocusTarget({ source: first.id });
  });
  const { inputRef } = adding.form;
  const { checkAddress, offer } = adding;

  useEffect(() => {
    const incoming = query.add;
    if (!manage || !incoming || handledAdd.current === incoming) return;
    handledAdd.current = incoming;
    navigate(href.sources(), { replace: true });
    void checkAddress(incoming);
  }, [manage, query.add, checkAddress]);

  const checkAllUpdates = async () => {
    if (checkingUpdates || repos.length === 0) return;
    setCheckingUpdates(true);
    const { updates, incomplete } = await findUpdates(api, repos);
    setCheckingUpdates(false);
    if (updates.length > 0) offer(updates, incomplete);
    else toast(t(incomplete ? 'sources.updates.failed' : 'sources.updates.none'));
  };

  /*
   * The focus is handed on explicitly, once the dialog has closed and the
   * list that no longer has the row is on screen. (Closing the dialog gives
   * it back to the row's menu button, which is then unmounted.)
   */
  const dialogOpen = removing !== null || adding.dialog.offers.length > 0;
  useEffect(() => {
    if (focusTarget === null || dialogOpen) return;
    setFocusTarget(null);
    const element = focusTarget === 'add' ? inputRef.current : switches.current.get(focusTarget.source);
    (element ?? document.querySelector<HTMLElement>('main'))?.focus();
  }, [focusTarget, dialogOpen, list, inputRef]);

  const during = async (source: Source, activity: Activity, work: () => Promise<void>) => {
    setActivities((current) => ({ ...current, [source.id]: activity }));
    try {
      await work();
      await load();
    } finally {
      setActivities(({ [source.id]: _done, ...rest }) => rest);
    }
  };

  const toggle = async (source: Source, enabled: boolean) => {
    setIntents((current) => ({ ...current, [source.id]: enabled }));
    try {
      await api.setSourceEnabled(source.id, enabled);
      await load();
    } catch {
      toast(t('sources.failed'));
    } finally {
      setIntents(({ [source.id]: _settled, ...rest }) => rest);
    }
  };

  const check = (source: Source) =>
    during(source, 'checking', async () => {
      try {
        await api.checkSource(source.id);
      } catch {
        toast(t('sources.failed'));
      }
    });

  const verify = (source: Source) =>
    during(source, 'verifying', async () => {
      try {
        const after = await api.verifySource(source.id);
        toast(t(after.health === 'ok' ? 'sources.verify.done' : 'sources.verify.unfinished', { name: source.name }));
      } catch {
        toast(t('sources.verify.failed'));
      }
    });

  const remove = async (source: Source) => {
    // The row that Tab would have reached next takes the focus; after the last one, the one before it.
    const order = [...video, ...metadata];
    const at = order.findIndex((item) => item.id === source.id);
    const neighbour = order[at + 1] ?? order[at - 1];
    setRemoving(null);
    try {
      await api.removeSource(source.id);
      await load();
      setFocusTarget(neighbour ? { source: neighbour.id } : 'add');
      toast(t('sources.remove.done', { name: source.name }));
    } catch {
      toast(t('sources.failed'));
    }
  };

  const row = (source: Source) => (
    <SourceRow
      key={source.id}
      source={source}
      enabled={intents[source.id] ?? source.enabled}
      activity={activities[source.id]}
      manage={manage}
      verificationWindow={capabilities.verificationWindow}
      switchRef={(element) => {
        if (element) switches.current.set(source.id, element);
        else switches.current.delete(source.id);
      }}
      kind={kind}
      now={now}
      onToggle={(enabled) => void toggle(source, enabled)}
      onCheck={() => void check(source)}
      onVerify={() => void verify(source)}
      onRemove={() => setRemoving(source)}
    />
  );

  return (
    // A new installation is one invitation in the middle of the page; a list is a column to read down.
    <Page
      title={t('sources.title')}
      width={fresh || sources.status === 'error' ? 'wide' : 'narrow'}
      actions={
        manage && !fresh && repos.length > 0 ? (
          <Button
            variant="quiet"
            icon="refresh"
            busy={checkingUpdates}
            busyLabel={t('sources.updates.checking')}
            onClick={() => void checkAllUpdates()}
          >
            {t('sources.updates.check')}
          </Button>
        ) : undefined
      }
    >
      {sources.status === 'loading' && <ListSkeleton controls={manage} />}
      {sources.status === 'error' && (
        <EmptyState
          icon="warning"
          title={t('state.error')}
          action={
            <Button variant="primary" onClick={() => void load()}>
              {t('action.retry')}
            </Button>
          }
        />
      )}
      {fresh &&
        (manage ? (
          <EmptyState
            icon="sources"
            title={t('sources.empty.title')}
            action={<AddSourceForm {...adding.form} prominent className={styles.invitation} />}
          />
        ) : (
          <EmptyState icon="sources" title={t('sources.empty.title')} detail={t('sources.elsewhere.add')} />
        ))}
      {list !== null && !fresh && (
        <>
          <SourceList title={t('sources.video')} none={t('sources.video.none')} rows={video.map(row)} />
          <SourceList title={t('sources.metadata')} none={t('sources.metadata.none')} rows={metadata.map(row)} />
          {manage ? (
            <section className={styles.section} aria-labelledby="sources-add">
              <SectionHeader id="sources-add" title={t('sources.add')} />
              <AddSourceForm {...adding.form} />
            </section>
          ) : (
            <p className={cx(styles.section, styles.elsewhere)}>
              <Icon name="desktop" size={16} className={styles.elsewhereIcon} />
              {t('sources.elsewhere')}
            </p>
          )}
        </>
      )}

      {manage && (
        <>
          <InstallDialog {...adding.dialog} />
          <Dialog
            open={removing !== null}
            onClose={() => setRemoving(null)}
            title={removing ? t('sources.remove.title', { name: removing.name }) : ''}
            actions={
              <>
                <Button onClick={() => setRemoving(null)}>{t('action.cancel')}</Button>
                <Button variant="primary" onClick={() => removing && void remove(removing)}>
                  {t('sources.remove')}
                </Button>
              </>
            }
          >
            {t('sources.remove.detail')}
          </Dialog>
        </>
      )}
    </Page>
  );
}

/** One of the two lists, under its heading. An empty one says so in a line, so both kinds stay in view. */
function SourceList({ title, none, rows }: { title: string; none: string; rows: ReactNode[] }) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <SectionHeader id={id} title={title} />
      <Panel padding="none">
        {rows.length > 0 ? (
          <ul className={styles.list} aria-labelledby={id}>
            {rows}
          </ul>
        ) : (
          <p className={styles.none}>{none}</p>
        )}
      </Panel>
    </section>
  );
}

/** Rows on their way, drawn as the rows will be: with a switch on the computer, without one on a phone. */
function ListSkeleton({ controls }: { controls: boolean }) {
  return (
    <div className={styles.section} role="status" aria-label={t('state.loading')}>
      <Skeleton width={84} height={22} className={styles.skeletonHeading} />
      <Panel padding="none">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className={cx(styles.skeletonRow, !controls && styles.skeletonReadOnly)}>
            <Skeleton width={8} height={8} radius="full" />
            <div className={styles.skeletonText}>
              <Skeleton width={96} height={14} />
              <Skeleton width={148} height={12} />
            </div>
            {controls && <Skeleton width={40} height={24} radius="full" />}
          </div>
        ))}
      </Panel>
    </div>
  );
}

/**
 * Adding sources, from the pasted address to the confirmed install: check the
 * repository, show what it holds, install only on confirmation. The form is
 * drawn in one of two places (the invitation, or under the lists), so its
 * state lives here, above both.
 */
function useAddSource(
  api: Api,
  capabilities: Pick<Capabilities, 'browserSources'>,
  refresh: () => Promise<void>,
  onInstalled: (added: readonly Source[]) => void,
) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState('');
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'hint'; text: string } | null>(null);
  const [offers, setOffers] = useState<readonly RepositoryPreview[]>([]);
  const [incomplete, setIncomplete] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [failed, setFailed] = useState(false);

  const offer = (found: readonly RepositoryPreview[], notAllAsked = false) => {
    setOffers(found);
    setIncomplete(notAllAsked);
    setChosen(found.flatMap((repository) => chosenAtFirst(repository, capabilities)));
    setFailed(false);
  };

  const checkAddress = async (raw: string) => {
    if (checking) return;
    const trimmed = raw.trim();
    setAddress(trimmed);
    if (trimmed === '') {
      input.current?.focus();
      return;
    }
    setChecking(true);
    setMessage(null);
    setFailed(false);
    const outcome = await checkRepository(api, trimmed);
    setChecking(false);
    if (outcome.status === 'ok') {
      offer([outcome.repository]);
    } else {
      setMessage(describeCheckProblem(outcome.problem, outcome.requires));
      input.current?.focus();
    }
  };

  const check = () => checkAddress(address);

  const install = async () => {
    if (installing) return;
    setInstalling(true);
    setFailed(false);
    const { update } = confirmation({ plugins: offers.flatMap((one) => one.plugins) }, capabilities, chosen);
    const added: Source[] = [];
    let left = offers;
    try {
      for (const { address: from, plugins } of offers) {
        const { ids } = confirmation({ plugins }, capabilities, chosen);
        if (ids.length > 0) added.push(...(await api.installPlugins(from, ids)));
        left = left.slice(1);
      }
    } catch {
      setFailed(true);
    }
    // The dialog gives way to a list that already shows what went in; it stays with what did not.
    await refresh();
    setOffers(left);
    setInstalling(false);
    const [first] = added;
    if (!first) return;
    setAddress('');
    onInstalled(added);
    toast(
      added.length === 1
        ? t(update ? 'sources.install.updatedOne' : 'sources.install.doneOne', { name: first.name })
        : t(update ? 'sources.install.updated' : 'sources.install.done', { n: added.length }),
    );
  };

  return {
    checkAddress,
    offer,
    form: {
      address,
      onAddressChange: (next: string) => {
        setAddress(next);
        setMessage(null);
      },
      onSubmit: () => void check(),
      checking,
      message,
      inputRef: input,
    },
    dialog: {
      offers,
      incomplete,
      capabilities,
      chosen,
      onChoose: (id: string, on: boolean) =>
        setChosen((current) =>
          on ? [...current.filter((other) => other !== id), id] : current.filter((other) => other !== id),
        ),
      installing,
      failed,
      onConfirm: () => void install(),
      onClose: () => setOffers([]),
    },
  };
}
