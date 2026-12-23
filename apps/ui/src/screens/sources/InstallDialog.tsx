import { Fragment } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { MetaLine } from '../../components/MetaLine';
import { StatusDot } from '../../components/StatusDot';
import { Toggle } from '../../components/Toggle';
import type { Capabilities, PluginPreview, RepositoryPreview } from '../../data/types';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import { useCompact } from '../../lib/hooks';
import { describeConfirmation, describeLeftOut, describePermissions, describeRole } from './format';
import styles from './InstallDialog.module.css';
import { hostOf } from './logic';
import { confirmation, heldBack, installable } from './repository';

export interface InstallDialogProps {
  /** What is offered, by repository: what an address holds, or every update there is. None keeps the dialog closed. */
  offers: readonly RepositoryPreview[];
  /** Some repositories could not be asked: there may be more. */
  incomplete: boolean;
  /** What this build can do: a plugin that needs a browser page waits for `browserSources`. */
  capabilities: Pick<Capabilities, 'browserSources'>;
  /** The plugins the user has chosen to install (`chosenAtFirst` when the dialog opens). */
  chosen: readonly string[];
  onChoose: (id: string, chosen: boolean) => void;
  installing: boolean;
  /** The last attempt to install did not go through. */
  failed: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * What repositories offer, shown before anything is installed: each plugin
 * with its version, every host it may contact and what it asks permission
 * for; for a newer version of an installed one, the versions and, apart,
 * what it adds, so a new host is never lost among the old ones. Each one
 * that can go in has a switch: the user installs what they choose (a video
 * plugin that plays nothing starts unchosen). Nothing is installed or
 * updated until the user confirms. A sheet on a phone.
 */
export function InstallDialog({
  offers,
  incomplete,
  capabilities,
  chosen,
  onChoose,
  installing,
  failed,
  onConfirm,
  onClose,
}: InstallDialogProps) {
  const compact = useCompact();
  const all = { plugins: offers.flatMap((offer) => offer.plugins) };
  const offered = installable(all, capabilities);
  const { ids, update } = confirmation(all, capabilities, chosen);
  const count = ids.length;
  const notDone = update ? 'sources.install.updateFailed' : 'sources.install.failed';
  const trouble = failed ? notDone : incomplete ? 'sources.updates.failed' : null;

  return (
    <Dialog
      open={offers.length > 0}
      // Closing while the plugins are going in would leave the outcome unsaid.
      onClose={() => !installing && onClose()}
      title={describeConfirmation(count, update, offered.length)}
      variant={compact ? 'sheet' : 'dialog'}
      closeButton={false}
      className={cx(!compact && styles.dialog)}
      actions={
        offered.length === 0 ? (
          <Button className={cx(compact && styles.wide)} onClick={onClose}>
            {t('action.close')}
          </Button>
        ) : (
          <>
            <Button className={cx(compact && styles.wide)} onClick={onClose} disabled={installing}>
              {t('action.cancel')}
            </Button>
            <Button
              className={cx(compact && styles.wide)}
              variant="primary"
              busy={installing}
              busyLabel={t(update ? 'sources.install.updating' : 'sources.install.working')}
              disabled={count === 0}
              onClick={onConfirm}
            >
              {t(update ? 'sources.install.update' : 'sources.install.confirm')}
            </Button>
          </>
        )
      }
    >
      {offers.map((offer) => (
        <Fragment key={offer.address}>
          <p className={cx(styles.from, 'selectable')}>{t('sources.install.from', { host: hostOf(offer.address) })}</p>
          <ul className={styles.plugins}>
            {offer.plugins.map((plugin) => (
              <Plugin
                key={plugin.id}
                plugin={plugin}
                offered={offered.includes(plugin.id)}
                chosen={ids.includes(plugin.id)}
                onChoose={(on) => onChoose(plugin.id, on)}
                disabled={installing}
                capabilities={capabilities}
              />
            ))}
          </ul>
        </Fragment>
      ))}
      {trouble && (
        <p className={styles.failure} role="alert">
          <StatusDot tone="error" />
          {t(trouble)}
        </p>
      )}
    </Dialog>
  );
}

function Plugin({
  plugin,
  offered,
  chosen,
  onChoose,
  disabled,
  capabilities,
}: {
  plugin: PluginPreview;
  /** It can go in: new, or an update, and not held back. */
  offered: boolean;
  /** Confirming installs or updates it. */
  chosen: boolean;
  onChoose: (chosen: boolean) => void;
  disabled: boolean;
  capabilities: Pick<Capabilities, 'browserSources'>;
}) {
  const reason = describeLeftOut(plugin, heldBack(plugin, capabilities));
  // An entry the repository's list could not describe has no version, and nothing else is known of it.
  const read = plugin.version !== '';
  const version =
    plugin.state === 'update' && plugin.current !== null
      ? t('sources.install.versions', { from: plugin.current, to: plugin.version })
      : plugin.version;
  const added = offered && plugin.state === 'update' ? plugin.added : null;

  return (
    <li className={cx(styles.plugin, !chosen && styles.skipped)}>
      <div className={styles.head}>
        <span className={styles.name}>{plugin.name}</span>
        {read && (
          <MetaLine
            size="sm"
            className={styles.meta}
            items={[describeRole(plugin.role), { text: version, numeric: true }]}
          />
        )}
        {offered && (
          <Toggle
            className={styles.choose}
            checked={chosen}
            onChange={onChoose}
            disabled={disabled}
            label={t('sources.install.choose', { name: plugin.name })}
          />
        )}
      </div>
      {reason && <p className={styles.reason}>{reason}</p>}
      {offered && plugin.state === 'new' && (
        <dl className={styles.facts}>
          <dt>{t('sources.install.hosts')}</dt>
          <dd>
            <Hosts hosts={plugin.hosts} />
          </dd>
          <dt>{t('sources.install.permissions')}</dt>
          <dd>{describePermissions(plugin.permissions)}</dd>
        </dl>
      )}
      {added && (added.hosts.length > 0 || added.permissions.length > 0) && (
        <dl className={styles.facts}>
          {added.hosts.length > 0 && (
            <>
              <dt>{t('sources.install.addedHosts')}</dt>
              <dd>
                <Hosts hosts={added.hosts} />
              </dd>
            </>
          )}
          {added.permissions.length > 0 && (
            <>
              <dt>{t('sources.install.addedPermissions')}</dt>
              <dd>{describePermissions(added.permissions)}</dd>
            </>
          )}
        </dl>
      )}
    </li>
  );
}

function Hosts({ hosts }: { hosts: readonly string[] }) {
  return hosts.map((host) => (
    <span key={host} className={cx(styles.host, 'selectable')}>
      {host}
    </span>
  ));
}
