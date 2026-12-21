import type { Ref } from 'react';
import { Button } from '../../components/Button';
import { MenuButton } from '../../components/Menu';
import { StatusDot, type StatusTone } from '../../components/StatusDot';
import { Toggle } from '../../components/Toggle';
import type { ContentKind, Source } from '../../data/types';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import { describeProvides, describeStatus } from './format';
import { rowStatus, type Activity, type RowStatus } from './logic';
import styles from './SourceRow.module.css';

const TONES: Readonly<Record<RowStatus, StatusTone>> = {
  ok: 'ok',
  'needs-verification': 'attention',
  error: 'error',
  disabled: 'idle',
  unknown: 'idle',
  checking: 'busy',
  verifying: 'busy',
};

export interface SourceRowProps {
  source: Source;
  /** What the switch shows: the user's choice, also while it is still on its way to the backend. */
  enabled: boolean;
  activity?: Activity;
  /**
   * This client is the computer (`useIsComputer`): only there is a source
   * switched, checked, removed or verified. Elsewhere the row is read-only.
   */
  manage: boolean;
  /** The build can show a source's own verification page (`Capabilities.verificationWindow`). */
  verificationWindow: boolean;
  /** The switch, for the screen to give it the focus (when the row above it is removed). */
  switchRef?: Ref<HTMLButtonElement>;
  kind: ContentKind;
  /** The current time, for "12 分钟前". */
  now: number;
  onToggle: (enabled: boolean) => void;
  onCheck: () => void;
  onVerify: () => void;
  onRemove: () => void;
}

/**
 * One source: its state as a dot and a line, the switch that enables it and
 * a menu. A source that needs verification adds the button that opens the
 * window for it, where the build has that window; in a narrow list that
 * button folds under the text. On a paired phone the row only shows the
 * state: no switch, no menu.
 */
export function SourceRow({
  source,
  enabled,
  activity,
  manage,
  verificationWindow,
  switchRef,
  kind,
  now,
  onToggle,
  onCheck,
  onVerify,
  onRemove,
}: SourceRowProps) {
  const status = rowStatus({ enabled, health: source.health }, activity);
  // Without the window the state is said, and there is nothing to open.
  const verifiable = manage && verificationWindow && enabled && source.health === 'needs-verification';
  // A video source provides one thing; what a metadata source supplies is worth a word.
  const provides = source.role === 'metadata' ? describeProvides(source.provides, kind) : '';

  return (
    <li className={cx(styles.row, !manage && styles.readOnly)}>
      <StatusDot tone={TONES[status]} className={styles.dot} />
      <div className={styles.text}>
        <p className={styles.name}>
          <span className={styles.nameText}>{source.name}</span>
          {source.version && <span className={cx(styles.version, 'num')}>{source.version}</span>}
        </p>
        <p className={styles.state}>
          <span>{describeStatus(source, status, now, verificationWindow && !manage)}</span>
          {provides && <span className={styles.provides}>{provides}</span>}
        </p>
      </div>
      {verifiable && (
        <Button className={styles.action} icon="external" disabled={activity !== undefined} onClick={onVerify}>
          {t('sources.verify')}
        </Button>
      )}
      {manage && (
        <div className={styles.controls}>
          <Toggle
            ref={switchRef}
            checked={enabled}
            onChange={onToggle}
            label={t('sources.enable', { name: source.name })}
          />
          <MenuButton<'check' | 'remove'>
            label={t('action.more')}
            size="sm"
            align="end"
            items={[
              {
                value: 'check',
                label: t('sources.check'),
                icon: 'refresh',
                disabled: !enabled || activity !== undefined,
              },
              'separator',
              { value: 'remove', label: t('sources.remove'), icon: 'trash' },
            ]}
            onSelect={(value) => (value === 'check' ? onCheck() : onRemove())}
          />
        </div>
      )}
    </li>
  );
}
