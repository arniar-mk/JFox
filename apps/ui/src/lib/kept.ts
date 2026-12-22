import { useMemo, useSyncExternalStore } from 'react';
import { getLocale } from '../i18n';
import { useEntry } from './navigation';

/*
 * What a screen keeps for Back: the pages it had loaded, the list it showed.
 * A screen is unmounted when it is left; what it kept stays with the history
 * entry, so that Back finds the page as long as it was and can return to the
 * place on it (scrollMemory.ts). A new visit starts afresh. In memory only.
 */

/** One kept value. An answer that arrives after the screen was left is still taken in. */
export class KeptValue<T> {
  private readonly listeners = new Set<() => void>();

  constructor(private value: T) {}

  readonly get = (): T => this.value;

  readonly set = (next: T | ((current: T) => T)): void => {
    const value = typeof next === 'function' ? (next as (current: T) => T)(this.value) : next;
    if (Object.is(value, this.value)) return;
    this.value = value;
    for (const listener of [...this.listeners]) listener();
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

/** The last `limit` kept values, by history entry and name. */
export class KeptValues {
  private readonly values = new Map<string, KeptValue<unknown>>();

  constructor(private readonly limit = 80) {}

  of<T>(entry: string, name: string, initial: () => T): KeptValue<T> {
    const key = `${entry}\n${name}`;
    const kept = (this.values.get(key) as KeptValue<T> | undefined) ?? new KeptValue(initial());
    // Used last, dropped last.
    this.values.delete(key);
    this.values.set(key, kept as KeptValue<unknown>);
    while (this.values.size > this.limit) this.values.delete(this.values.keys().next().value!);
    return kept;
  }
}

const values = new KeptValues();

/**
 * `useState`, kept with the history entry: Back finds the value again. With
 * another `name` it is another value (a list for each search), so an answer
 * always lands in the list it was asked for.
 */
export function useKept<T>(name: string, initial: () => T): readonly [T, KeptValue<T>['set']] {
  const entry = `${useEntry()} ${getLocale()}`;
  // `initial` is only for the first time the name is used, as with useState.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const kept = useMemo(() => values.of(entry, name, initial), [entry, name]);
  return [useSyncExternalStore(kept.subscribe, kept.get), kept.set];
}
