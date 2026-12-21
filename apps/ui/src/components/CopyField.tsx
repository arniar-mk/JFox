import { t } from '../i18n';
import { cx } from '../lib/cx';
import styles from './CopyField.module.css';
import { IconButton } from './IconButton';
import { useToast } from './Toast';

export interface CopyFieldProps {
  /** The text shown and copied: an address, a code. */
  value: string;
  /** Accessible name of the value. */
  label: string;
  /** Said in a toast after copying. Default: 已复制. */
  copiedMessage?: string;
  className?: string;
}

/** A read-only value with a copy button: the address to type on the phone, a source's address. The text can also be selected by hand. */
export function CopyField({ value, label, copiedMessage, className }: CopyFieldProps) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast(copiedMessage ?? t('state.copied'));
    } catch {
      // No clipboard access (an insecure origin on the phone): the text stays selectable.
    }
  };
  return (
    <div className={cx(styles.field, className)}>
      <span className={cx(styles.value, 'num', 'selectable')} aria-label={label}>
        {value}
      </span>
      <IconButton icon="copy" label={t('action.copy')} variant="plain" size="sm" onClick={copy} />
    </div>
  );
}
