import { useSyncExternalStore } from 'react';
import { getLocale, subscribeLocale } from '../i18n';
import { namesVersion, subscribeNames } from './names';

function subscribe(listener: () => void): () => void {
  const stops = [subscribeNames(listener), subscribeLocale(listener)];
  return () => stops.forEach((stop) => stop());
}

const snapshot = () => `${namesVersion()}:${getLocale()}`;

/**
 * Renders the component again when names become known, or the language they
 * are shown in changes. The answer is a key for what it computes from names
 * (`useMemo`, `useKept`).
 */
export const useNames = (): string => useSyncExternalStore(subscribe, snapshot);
