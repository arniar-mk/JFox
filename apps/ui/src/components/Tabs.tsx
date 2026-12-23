import { useRef, type KeyboardEvent } from 'react';
import { cx } from '../lib/cx';
import styles from './Tabs.module.css';

export interface TabItem<T extends string> {
  value: T;
  label: string;
  /** A small figure after the label; as text where it is no plain number (`66+`). */
  count?: number | string;
  disabled?: boolean;
}

export interface TabsProps<T extends string> {
  tabs: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Accessible name of the tab list. */
  label: string;
  /** Prefix for `id` and `aria-controls`: tab `{idBase}-tab-{value}`, panel `{idBase}-panel-{value}`. */
  idBase?: string;
  className?: string;
}

/** Switches between views of the same screen. Render the panel yourself. */
export function Tabs<T extends string>({ tabs, value, onChange, label, idBase, className }: TabsProps<T>) {
  const list = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = tabs.filter((tab) => !tab.disabled);
    const index = enabled.findIndex((tab) => tab.value === value);
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % enabled.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[next];
    if (!target) return;
    onChange(target.value);
    list.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(target.value)}"]`)?.focus();
  };

  return (
    <div ref={list} role="tablist" aria-label={label} className={cx(styles.list, className)} onKeyDown={onKeyDown}>
      {tabs.map((tab) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            id={idBase ? `${idBase}-tab-${tab.value}` : undefined}
            aria-controls={idBase ? `${idBase}-panel-${tab.value}` : undefined}
            aria-selected={selected}
            data-value={tab.value}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            className={styles.tab}
            onClick={() => onChange(tab.value)}
          >
            <span className={styles.text}>{tab.label}</span>
            {tab.count !== undefined && <span className={cx(styles.count, 'num')}>{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
