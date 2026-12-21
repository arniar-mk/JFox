import { useRef, useState, type DragEvent } from 'react';
import { Icon } from '../design/icons';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import { Button } from './Button';
import styles from './FileDrop.module.css';

export interface FileDropProps {
  /** Called with the files that passed `accept`. */
  onFiles: (files: File[]) => void;
  /** Extensions taken, with the dot: `['.srt', '.vtt']`. Default: anything. */
  accept?: readonly string[];
  /** Called with the names of dropped files that were refused. */
  onReject?: (names: string[]) => void;
  /** Label of the button. Default: 选择文件. */
  label?: string;
  /** A quiet line beside it, e.g. `.srt 或 .vtt`. */
  hint?: string;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Picks local files: a button that opens the system picker, in an area that also takes a drop. Files never leave the device. */
export function FileDrop({ onFiles, accept, onReject, label, hint, multiple, disabled, className }: FileDropProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const take = (list: FileList | null) => {
    const files = [...(list ?? [])];
    const allowed = (file: File) =>
      !accept || accept.some((extension) => file.name.toLowerCase().endsWith(extension.toLowerCase()));
    const good = files.filter(allowed);
    const bad = files.filter((file) => !allowed(file));
    if (bad.length > 0) onReject?.(bad.map((file) => file.name));
    if (good.length > 0) onFiles(multiple ? good : good.slice(0, 1));
  };

  const onDrag = (event: DragEvent, entering: boolean) => {
    if (disabled) return;
    event.preventDefault();
    setOver(entering);
  };

  return (
    <div
      className={cx(styles.drop, over && styles.over, disabled && styles.disabled, className)}
      onDragEnter={(event) => onDrag(event, true)}
      onDragOver={(event) => onDrag(event, true)}
      onDragLeave={(event) => onDrag(event, false)}
      onDrop={(event) => {
        onDrag(event, false);
        if (!disabled) take(event.dataTransfer.files);
      }}
    >
      <Icon name="import" size={20} className={styles.icon} />
      <span className={styles.text}>{over ? t('file.drop') : hint}</span>
      <Button disabled={disabled} onClick={() => input.current?.click()}>
        {label ?? t('file.choose')}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        tabIndex={-1}
        accept={accept?.join(',')}
        multiple={multiple}
        onChange={(event) => {
          take(event.target.files);
          event.target.value = '';
        }}
      />
    </div>
  );
}
