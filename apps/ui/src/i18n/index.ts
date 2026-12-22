import type { ContentKind } from '@jfox/subtitle-core';
import { en } from './en';
import { es } from './es';
import { zhCN } from './zh-CN';

export type Locale = 'zh-CN' | 'en' | 'es';
export type MessageKey = keyof typeof zhCN;
/** Shape of a complete catalogue. */
export type Messages = { readonly [K in MessageKey]: string };
/** What a screen's messages.ts exports for a language other than zh-CN: the same keys, any of them. */
export type ScreenMessages<T> = Readonly<Partial<Record<keyof T, string>>>;

type ParamNames<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | ParamNames<Rest> : never;
/** Names of the `{placeholders}` in a message. */
export type MessageParams<K extends MessageKey> = ParamNames<(typeof zhCN)[K]>;
/** Keys of messages that take no parameters. */
export type PlainMessageKey = { [K in MessageKey]: [MessageParams<K>] extends [never] ? K : never }[MessageKey];
type ParamArgs<K extends MessageKey> = [MessageParams<K>] extends [never]
  ? []
  : [params: Readonly<Record<MessageParams<K>, string | number>>];

type KindBaseOf<K> = K extends `${infer Base}.live-action`
  ? `${Base}.animation` extends MessageKey
    ? Base
    : never
  : never;
/** Keys that exist once per content kind: `x.live-action` and `x.animation`. */
export type KindMessageBase = KindBaseOf<MessageKey>;

/** What somebody opening JFox for the first time sees, until they choose another in Settings. */
export const DEFAULT_LOCALE: Locale = 'en';

/** zh-CN is the source language and always complete; the others fall back to it key by key. */
const catalogues: Record<Locale, Readonly<Partial<Record<string, string>>>> = { 'zh-CN': zhCN, en, es };
let locale: Locale = DEFAULT_LOCALE;
let messages: Readonly<Partial<Record<string, string>>> = catalogues[DEFAULT_LOCALE];
const listeners = new Set<() => void>();

/** Every language with a catalogue. */
export const locales = Object.keys(catalogues) as Locale[];
/** Languages offered in Settings. */
export const offeredLocales: readonly Locale[] = ['en', 'zh-CN', 'es'];

export function getLocale(): Locale {
  return locale;
}

export function setLocale(next: Locale): void {
  if (next === locale || !(next in catalogues)) return;
  locale = next;
  messages = catalogues[next];
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  listeners.forEach((listener) => listener());
}

export type NameOrder = 'translated' | 'original';
let nameOrder: NameOrder = 'translated';

/** Whether names show in the interface language where a translation exists, or in the original first. */
export function getNameOrder(): NameOrder {
  return nameOrder;
}

/** Set from `preferences.autoTranslate` by the app; listeners of `subscribeLocale` hear it. */
export function setNameOrder(next: NameOrder): void {
  if (next === nameOrder) return;
  nameOrder = next;
  listeners.forEach((listener) => listener());
}

/** Called when the language or the name order changes. */
export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Fills `{name}` placeholders. Unknown placeholders are left as written. */
export function interpolate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

function lookup(key: string, params?: Readonly<Record<string, string | number>>): string {
  return interpolate(messages[key] ?? (zhCN as Readonly<Record<string, string>>)[key] ?? key, params);
}

/**
 * Looks up an interface string. Keys and their parameters are checked at
 * compile time: `t('unit.minutes', { n: 118 })`.
 */
export function t<K extends MessageKey>(key: K, ...args: ParamArgs<K>): string {
  return lookup(key, args[0]);
}

/**
 * A string that is worded per content kind: `tKind('meta.cast', kind)` reads
 * `meta.cast.live-action` (演员) or `meta.cast.animation` (声优).
 */
export function tKind<B extends KindMessageBase>(
  base: B,
  kind: ContentKind,
  ...args: ParamArgs<`${B}.live-action` & MessageKey>
): string {
  return lookup(`${base}.${kind}`, args[0]);
}
