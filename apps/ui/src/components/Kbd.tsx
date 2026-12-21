import type { HTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import styles from './Kbd.module.css';

/** A key or a shortcut: `<Kbd>⌘K</Kbd>`, `<Kbd>Space</Kbd>`. Plain quiet text, no key cap. */
export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <kbd className={cx(styles.kbd, 'num', className)} {...rest} />;
}
