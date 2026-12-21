import type { Ref } from 'react';
import { Button } from '../../components/Button';
import { Field } from '../../components/Field';
import { t } from '../../i18n';
import { cx } from '../../lib/cx';
import styles from './AddSourceForm.module.css';

export interface AddSourceFormProps {
  address: string;
  onAddressChange: (address: string) => void;
  /** Asked to check the address as it stands. */
  onSubmit: () => void;
  checking: boolean;
  /** What the last check said, under the field. `hint` is not a failure. */
  message: { tone: 'error' | 'hint'; text: string } | null;
  /** The form is the view's one main action (a new installation): its button is the white one. */
  prominent?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}

/** Where a repository address goes. Checking it installs nothing: the preview comes first. */
export function AddSourceForm({
  address,
  onAddressChange,
  onSubmit,
  checking,
  message,
  prominent,
  inputRef,
  className,
}: AddSourceFormProps) {
  return (
    <form
      className={cx(styles.form, className)}
      // The check is ours to make: the browser's own "enter a URL" bubble stays out of it.
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Field
        ref={inputRef}
        className={styles.field}
        label={t('sources.add.label')}
        hideLabel
        placeholder={t('sources.add.placeholder')}
        type="url"
        inputMode="url"
        enterKeyHint="go"
        autoCapitalize="off"
        autoCorrect="off"
        value={address}
        readOnly={checking}
        onChange={(event) => onAddressChange(event.target.value)}
        error={message?.tone === 'error' ? message.text : null}
        hint={message?.tone === 'hint' ? message.text : t('sources.add.hint')}
      />
      <Button
        type="submit"
        variant={prominent ? 'primary' : 'quiet'}
        busy={checking}
        busyLabel={t('sources.add.checking')}
      >
        {t('sources.add.submit')}
      </Button>
      {/* The field's note is read when the field is focused; this says it at once. */}
      <p className="visually-hidden" role="status">
        {message?.text}
      </p>
    </form>
  );
}
