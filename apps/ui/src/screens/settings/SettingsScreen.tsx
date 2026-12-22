import { useId, useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Dialog, Drawer } from '../../components/Dialog';
import { Field } from '../../components/Field';
import { MenuButton } from '../../components/Menu';
import { Notice } from '../../components/Notice';
import { Panel } from '../../components/Panel';
import { Row } from '../../components/Row';
import { SectionHeader } from '../../components/SectionHeader';
import { Segmented } from '../../components/Segmented';
import { StatusDot } from '../../components/StatusDot';
import { useToast } from '../../components/Toast';
import { Toggle } from '../../components/Toggle';
import { useApi, useApiMode, useWatched } from '../../data/ApiContext';
import { Icon } from '../../design/icons';
import { offeredLocales, t, type Locale } from '../../i18n';
import { formatCount, formatDate, languageName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { writeDemoFlag } from '../../lib/apiMode';
import { useAsync } from '../../lib/hooks';
import { desktopShell, isDesktopShell } from '../../lib/platform';
import { PREVIEWS_ENABLED } from '../../lib/preview';
import { useContentKind, useIsComputer } from '../../shell/CatalogContext';
import { Page } from '../../shell/Page';
import { usePreference, useUserState, useUserStore } from '../../state/UserStoreContext';
import { PLAYBACK_RATES, SUBTITLE_SIZES, selectHistory, type SubtitleMode } from '../../state/userStore';
import { LICENCE, OPEN_SOURCE_NOTICES, SOURCE_CODE_URL, appVersion, buildLabel } from './about';
import { LockDialog } from './LockDialog';
import type { LockFlowKind } from './lockFlow';
import { waitUntil } from './lockWait';
import styles from './SettingsScreen.module.css';
import { modeFromKey, modeKey, normaliseMode, subtitleModeChoices } from './subtitleModes';
import { SubtitleSample } from './SubtitleSample';

/** Settings (#/settings): privacy, playback, subtitles and language, network, about. Every change takes effect at once. */
export default function SettingsScreen() {
  const api = useApi();
  const showNetwork = useIsComputer() && Boolean(api.getNetworkConfig);

  return (
    <Page title={t('settings.title')}>
      {/* One column, or two that stack on their own where the window has the room. */}
      <div className={styles.columns}>
        <div className={styles.column}>
          <PrivacyGroup />
          <PlaybackGroup />
        </div>
        <div className={styles.column}>
          <SubtitleGroup />
          {showNetwork && <NetworkGroup />}
          <AboutGroup />
        </div>
      </div>
    </Page>
  );
}

/** A titled group of the page: one or more panels of rows under a heading. `id` is its anchor. */
function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className={styles.group} aria-labelledby={`${id}-title`}>
      <SectionHeader id={`${id}-title`} title={title} />
      <div className={styles.panels}>{children}</div>
    </section>
  );
}

/** A row whose control is a switch. Its title is the switch's label: a press on it switches too. */
function ToggleRow({
  title,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Row
      title={
        <label htmlFor={id} className={styles.label}>
          {title}
        </label>
      }
      trailing={<Toggle id={id} checked={checked} onChange={onChange} disabled={disabled} />}
    />
  );
}

/** A value picked from a menu. The button shows the value and is announced with the setting's name. */
function ChoiceRow<T extends string>({
  title,
  value,
  choices,
  onChange,
}: {
  title: string;
  value: T;
  choices: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const shown = choices.find((choice) => choice.value === value)?.label ?? value;
  return (
    <Row
      title={<span className={styles.name}>{title}</span>}
      trailing={
        <MenuButton
          label={title}
          text={shown}
          align="end"
          items={choices.map((choice) => ({
            value: choice.value,
            label: choice.label,
            checked: choice.value === value,
          }))}
          onSelect={onChange}
        />
      }
    />
  );
}

/** A value that is read, not changed: a version, a licence. */
function ValueRow({ title, value, numeric }: { title: string; value: string; numeric?: boolean }) {
  return (
    <Row
      title={<span className={styles.name}>{title}</span>}
      trailing={<span className={cx(styles.value, numeric && 'num', 'selectable')}>{value}</span>}
    />
  );
}

function PrivacyGroup() {
  const api = useApi();
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  const lock = useWatched('app-lock', (api) => api.getAppLock(), []);
  // The passcode is one for the computer and its phones: a phone only locks itself with it.
  const manageLock = useIsComputer();
  const [lockFlow, setLockFlow] = useState<LockFlowKind | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [incognito, setIncognito] = usePreference('incognito');
  const [coverBlur, setCoverBlur] = usePreference('coverBlur');

  const status = lock.status === 'ready' ? lock.data : null;
  // A wait after too many wrong passcodes counts from when the status arrived (it comes again when one starts).
  const lockWaitUntil = useMemo(() => waitUntil(status?.retryAfterMs, Date.now()), [status]);
  // Every content kind's: clearing it clears them all.
  const history = selectHistory(state).length;

  return (
    <Group id="settings-privacy" title={t('settings.privacy')}>
      {/* What keeps the screen from others. */}
      <Panel padding="none">
        {!manageLock ? null : lock.status === 'error' ? (
          <Row
            title={t('settings.appLock')}
            detail={t('settings.appLock.unavailable')}
            trailing={<Button onClick={lock.reload}>{t('action.retry')}</Button>}
          />
        ) : (
          <ToggleRow
            title={t('settings.appLock')}
            checked={status?.enabled ?? false}
            disabled={!status}
            onChange={(on) => setLockFlow(on ? 'set' : 'remove')}
          />
        )}
        {status?.enabled && (
          <>
            {manageLock && (
              <Row
                title={t('settings.appLock.change')}
                onClick={() => setLockFlow('change')}
                trailing={<Icon name="chevronRight" size={16} />}
              />
            )}
            {/* The shell takes over from here: it shows the lock screen instead of the app. */}
            <Row
              title={t('settings.appLock.lockNow')}
              onClick={() => void api.lockApp().catch(() => undefined)}
              trailing={<Icon name="lock" size={16} />}
            />
          </>
        )}
        <ToggleRow title={t('settings.coverBlur')} checked={coverBlur} onChange={setCoverBlur} />
      </Panel>

      {/* What is kept of what was watched. */}
      <Panel padding="none">
        <ToggleRow title={t('settings.incognito')} checked={incognito} onChange={setIncognito} />
        <Row
          title={t('settings.history')}
          detail={
            <span className="num">
              {history > 0 ? t('settings.history.count', { n: formatCount(history) }) : t('settings.history.empty')}
            </span>
          }
          trailing={
            <Button
              aria-label={t('settings.history.clear')}
              disabled={history === 0}
              onClick={() => setConfirming(true)}
            >
              {t('settings.clear')}
            </Button>
          }
        />
      </Panel>

      <LockDialog
        kind={lockFlow}
        currentLength={status?.length ?? 0}
        waitUntil={lockWaitUntil}
        onClose={() => setLockFlow(null)}
        onDone={(kind) => {
          setLockFlow(null);
          toast(t(`settings.appLock.done.${kind}`));
        }}
      />
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('settings.history.confirm')}
        actions={
          <>
            <Button onClick={() => setConfirming(false)}>{t('action.cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                store.clearHistory();
                setConfirming(false);
                toast(t('settings.history.done'));
              }}
            >
              {t('settings.clear')}
            </Button>
          </>
        }
      >
        <p className={styles.confirm}>{t('settings.history.confirm.detail', { n: formatCount(history) })}</p>
      </Dialog>
    </Group>
  );
}

function describeMode(mode: SubtitleMode): string {
  const { primary, secondary } = normaliseMode(mode);
  if (primary === null) return t('settings.subtitleMode.off');
  if (secondary === null) return languageName(primary);
  return t('settings.subtitleMode.pair', { primary: languageName(primary), secondary: languageName(secondary) });
}

function SubtitleGroup() {
  const [mode, setMode] = usePreference('subtitleMode');
  const [size, setSize] = usePreference('subtitleSize');
  const [locale, setLocale] = usePreference('locale');
  const [autoTranslate, setAutoTranslate] = usePreference('autoTranslate');
  const modes = subtitleModeChoices(mode);
  // Only the languages on offer, and the one in use if it is not (so that there is a way back from it).
  const languages: readonly Locale[] = offeredLocales.includes(locale) ? offeredLocales : [...offeredLocales, locale];

  return (
    <Group id="settings-subtitles" title={t('settings.subtitles')}>
      <Panel padding="none">
        <SubtitleSample mode={mode} size={size} />
        <ChoiceRow
          title={t('settings.subtitleMode')}
          value={modeKey(mode)}
          choices={modes.map((choice) => ({ value: modeKey(choice), label: describeMode(choice) }))}
          onChange={(key) => {
            const next = modeFromKey(key, modes);
            if (next) setMode(next);
          }}
        />
        <Row
          className={styles.sizeRow}
          title={t('settings.subtitleSize')}
          trailing={
            <Segmented
              className={styles.sizes}
              label={t('settings.subtitleSize')}
              value={size}
              options={SUBTITLE_SIZES.map((value) => ({ value, label: t(`settings.subtitleSize.${value}`) }))}
              onChange={setSize}
            />
          }
        />
      </Panel>

      <Panel padding="none">
        {languages.length > 1 ? (
          <ChoiceRow
            title={t('settings.language')}
            value={locale}
            choices={languages.map((value) => ({ value, label: t(`settings.language.${value}`) }))}
            onChange={setLocale}
          />
        ) : (
          <ValueRow title={t('settings.language')} value={t(`settings.language.${locale}`)} />
        )}
        <ToggleRow title={t('settings.autoTranslate')} checked={autoTranslate} onChange={setAutoTranslate} />
      </Panel>
    </Group>
  );
}

function PlaybackGroup() {
  const { kinds } = useContentKind();
  const [rememberPosition, setRememberPosition] = usePreference('rememberPosition');
  const [autoplayNext, setAutoplayNext] = usePreference('autoplayNext');
  const [rate, setRate] = usePreference('playbackRate');
  // Live-action titles are single films: going on to the next one means episodes, which only animation has (phase 2).
  const episodic = kinds.includes('animation');

  return (
    <Group id="settings-playback" title={t('settings.playback')}>
      <Panel padding="none">
        <ToggleRow title={t('settings.rememberPosition')} checked={rememberPosition} onChange={setRememberPosition} />
        {episodic && <ToggleRow title={t('settings.autoplayNext')} checked={autoplayNext} onChange={setAutoplayNext} />}
        <ChoiceRow
          title={t('settings.playbackRate')}
          value={String(rate)}
          choices={PLAYBACK_RATES.map((value) => ({
            value: String(value),
            label: t('settings.playbackRate.value', { rate: value }),
          }))}
          onChange={(value) => {
            const next = PLAYBACK_RATES.find((candidate) => String(candidate) === value);
            if (next !== undefined) setRate(next);
          }}
        />
      </Panel>
    </Group>
  );
}

/**
 * 演示数据: the app's window runs on the demo (MockApi, its sources and its
 * viewer, on storage of their own) instead of the backend, from the next
 * start; the page starts again at once. The app lock stays the backend's.
 */
function DemoRow() {
  const on = useApiMode() === 'demo';
  return (
    <ToggleRow
      title={t('settings.about.demo')}
      checked={on}
      onChange={(next) => {
        let storage: Storage | null;
        try {
          storage = window.localStorage;
        } catch {
          storage = null;
        }
        writeDemoFlag(storage, next);
        window.location.reload();
      }}
    />
  );
}

function isValidProxyInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === '') return true;
  if (trimmed.length > 512 || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/** Where a proxy is, without the name and password its address may carry: `127.0.0.1:7890`. */
function proxyHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** 网络: which proxy the app goes through, as one row; its address is given in a dialog. */
function NetworkGroup() {
  const api = useApi();
  const loaded = useAsync(async () => (api.getNetworkConfig ? api.getNetworkConfig() : null), [api]);
  const config = loaded.status === 'ready' ? loaded.data : null;
  const [editing, setEditing] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const restart = async () => {
    if (!api.restartApp || restarting) return;
    setRestarting(true);
    try {
      await api.restartApp();
    } catch {
      setRestarting(false);
    }
  };

  return (
    <Group id="settings-network" title={t('settings.network')}>
      <Panel padding="none">
        {loaded.status === 'error' ? (
          <Row
            title={t('settings.network.proxy')}
            detail={t('state.error')}
            trailing={<Button onClick={loaded.reload}>{t('action.retry')}</Button>}
          />
        ) : (
          <Row
            title={t('settings.network.proxy')}
            disabled={!config}
            onClick={() => setEditing(true)}
            trailing={
              <>
                {config && (
                  <span className={cx(styles.value, 'num')}>
                    {config.proxyUrl ? proxyHost(config.proxyUrl) : t('settings.network.status.direct')}
                  </span>
                )}
                <Icon name="chevronRight" size={16} />
              </>
            }
          />
        )}
      </Panel>
      {config?.restartRequired && (
        <Notice
          tone="attention"
          title={t('settings.network.restartTitle')}
          detail={t('settings.network.restartDetail')}
          action={
            config.canRestart && api.restartApp ? (
              <Button busy={restarting} onClick={() => void restart()}>
                {t('settings.network.restart')}
              </Button>
            ) : undefined
          }
        />
      )}
      <ProxyDialog
        open={editing}
        saved={config?.proxyUrl ?? ''}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          loaded.reload();
        }}
      />
    </Group>
  );
}

function ProxyDialog({
  open,
  saved,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** The proxy in use; empty for none. */
  saved: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const api = useApi();
  const toast = useToast();
  const formId = useId();
  /** What was typed; `null` until something is. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const value = draft ?? saved;

  const reset = () => {
    setDraft(null);
    setError(null);
  };
  const save = async (raw: string) => {
    if (!api.setNetworkConfig || saving) return;
    const next = raw.trim();
    if (!isValidProxyInput(next)) {
      setError(t('settings.network.error.invalid'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.setNetworkConfig(next === '' ? null : next);
      reset();
      onSaved();
      toast(t(next === '' ? 'settings.network.cleared' : 'settings.network.saved'));
    } catch {
      setError(t('settings.network.error.failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title={t('settings.network.proxy')}
      actions={
        <>
          {saved !== '' && (
            <Button disabled={saving} onClick={() => void save('')}>
              {t('settings.network.clear')}
            </Button>
          )}
          <Button type="submit" form={formId} variant="primary" busy={saving} disabled={value.trim() === saved}>
            {t('settings.network.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save(value);
        }}
      >
        <Field
          label={t('settings.network.proxy')}
          hideLabel
          type="url"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          autoFocus
          placeholder={t('settings.network.placeholder')}
          value={value}
          readOnly={saving}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          error={error}
          hint={t('settings.network.hint')}
        />
      </form>
    </Dialog>
  );
}

/**
 * The version, and on the computer whether there is a newer one: its page
 * opens in the system browser, where it is downloaded. Looked for once a day
 * unless switched off, or at a press.
 */
function VersionRows() {
  const api = useApi();
  const toast = useToast();
  const computer = useIsComputer();
  const loaded = useWatched('update', async (client) => (client.getUpdate ? client.getUpdate() : null), []);
  const [checking, setChecking] = useState(false);
  const update = computer && loaded.status === 'ready' ? loaded.data : null;
  const version = appVersion(desktopShell());

  const check = async () => {
    if (!api.checkUpdate || checking) return;
    setChecking(true);
    try {
      const found = await api.checkUpdate();
      if (!found.latest) toast(t('settings.about.newest'));
      loaded.reload();
    } catch {
      toast(t('settings.about.checkFailed'));
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      {update?.latest ? (
        <>
          <Row
            title={t('settings.about.newer', { version: update.latest.version })}
            detail={update.latest.publishedAt ? formatDate(update.latest.publishedAt) : undefined}
            href={update.latest.url}
            external
            leading={<StatusDot tone="attention" />}
            trailing={<Icon name="external" size={16} />}
          />
          <ValueRow title={t('settings.about.version')} value={version} numeric />
        </>
      ) : (
        <Row
          title={t('settings.about.version')}
          detail={<span className="num selectable">{version}</span>}
          trailing={
            update && (
              <Button busy={checking} onClick={() => void check()}>
                {t('settings.about.check')}
              </Button>
            )
          }
        />
      )}
      {update && api.setUpdateChecks && (
        <ToggleRow
          title={t('settings.about.automatic')}
          checked={update.automatic}
          onChange={(on) => void api.setUpdateChecks?.(on).then(loaded.reload, loaded.reload)}
        />
      )}
    </>
  );
}

function AboutGroup() {
  const [noticesOpen, setNoticesOpen] = useState(false);
  const build = buildLabel();

  return (
    <Group id="settings-about" title={t('settings.about')}>
      <Panel padding="none">
        <VersionRows />
        {build && <ValueRow title={t('settings.about.build')} value={build} numeric />}
        <ValueRow title={t('settings.about.licence')} value={LICENCE} />
        {/* Shown once the address is decided; the desktop shell opens it in the system browser. */}
        {SOURCE_CODE_URL && (
          <Row
            title={t('settings.about.source')}
            href={SOURCE_CODE_URL}
            external
            trailing={<Icon name="external" size={16} />}
          />
        )}
        <Row
          title={t('settings.about.notices')}
          onClick={() => setNoticesOpen(true)}
          trailing={
            <>
              <span className={cx(styles.value, 'num')}>
                {t('settings.about.notices.count', { n: formatCount(OPEN_SOURCE_NOTICES.length) })}
              </span>
              <Icon name="chevronRight" size={16} />
            </>
          }
        />
        {/* Development builds only, inside the app's window: compiled out of a release build. */}
        {PREVIEWS_ENABLED && isDesktopShell() && <DemoRow />}
      </Panel>

      <Drawer open={noticesOpen} onClose={() => setNoticesOpen(false)} title={t('settings.about.notices')}>
        <ul className={styles.notices}>
          {OPEN_SOURCE_NOTICES.map((notice) => (
            <li key={notice.name} className={styles.notice}>
              <span className={cx(styles.noticeName, 'selectable')}>{notice.name}</span>
              <span className={styles.noticeLicence}>{notice.licence}</span>
            </li>
          ))}
        </ul>
      </Drawer>
    </Group>
  );
}
