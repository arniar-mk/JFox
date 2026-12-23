import { useEffect, useId, useRef, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import { t } from '../i18n';
import { cx } from '../lib/cx';
import { useLayer } from '../lib/navigation';
import styles from './Dialog.module.css';
import { IconButton } from './IconButton';

export interface DialogProps {
  open: boolean;
  /** Called on Escape, on a click outside, on Back, and by the close button. */
  onClose: () => void;
  title: string;
  children?: ReactNode;
  /** Buttons at the bottom, the primary one last. */
  actions?: ReactNode;
  /** `dialog`: centred. `sheet`: rises from the bottom edge. `drawer`: a full-height panel on the right (a sheet on a phone). Default `dialog`. */
  variant?: 'dialog' | 'sheet' | 'drawer';
  /** Show a close button in the header. Default: for sheets and drawers. */
  closeButton?: boolean;
  className?: string;
}

/**
 * A modal surface built on the native `<dialog>`: focus is trapped, Escape
 * closes it and the page behind is inert. Keep it for decisions and short
 * tasks; never open one from another.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  actions,
  variant = 'dialog',
  closeButton,
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayer(open, onClose);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      /*
       * The dialog itself takes the focus (as the HTML dialog focusing steps
       * do for a dialog with autofocus), so no button wears a ring next to
       * the white one until Tab is pressed. A text field the content put
       * first (a passcode, an address) keeps it: typing goes there.
       */
      const active = document.activeElement;
      if (!(active instanceof HTMLElement && dialog.contains(active) && takesText(active)))
        dialog.focus({ preventScroll: true });
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  const onCancel = (event: SyntheticEvent) => {
    event.preventDefault();
    onClose();
  };
  const onBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === ref.current) onClose();
  };

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={cx(styles.dialog, styles[variant], className)}
      aria-labelledby={titleId}
      onCancel={onCancel}
      onClose={() => open && onClose()}
      onClick={onBackdrop}
    >
      {open && (
        <div className={styles.body}>
          <header className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {(closeButton ?? variant !== 'dialog') && (
              <IconButton
                icon="close"
                label={t('action.close')}
                variant="plain"
                size="sm"
                tooltip={false}
                onClick={onClose}
              />
            )}
          </header>
          {children && <div className={styles.content}>{children}</div>}
          {actions && <footer className={styles.actions}>{actions}</footer>}
        </div>
      )}
    </dialog>
  );
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** A field the keyboard types into. */
function takesText(element: HTMLElement): boolean {
  if (element instanceof HTMLTextAreaElement) return true;
  if (element instanceof HTMLInputElement) return !NOT_TEXT.has(element.type);
  return element.isContentEditable;
}

/**
 * A `Dialog` as a panel along the right edge: the player's line list, a
 * filter panel. On a phone it becomes a tall sheet.
 */
export function Drawer(props: Omit<DialogProps, 'variant'>) {
  return <Dialog {...props} variant="drawer" />;
}

/** A `Dialog` that rises from the bottom edge. The natural form on a phone. */
export function Sheet(props: Omit<DialogProps, 'variant'>) {
  return <Dialog {...props} variant="sheet" />;
}
