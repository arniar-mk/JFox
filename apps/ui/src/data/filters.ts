import type { ContentKind, FilterToken } from './types';

/*
 * Filter tokens in the URL. Find keeps its state in the query
 * (`#/find?q=<text>&f=<tokens>`) so that Back, reload and a link from the
 * phone restore the same results. One encoding for everybody:
 *
 *   releasedFrom:2024;genre:剧情;subtitleLanguage:zh;hasSubtitles;-person:演员甲;code:JFX-204/sub
 *
 * `type:value` pairs joined by `;`. A `-` in front excludes (不要演员甲); a
 * code's variant follows it after a `/`. Only `%`, `;` and `:` are escaped
 * inside a value, so CJK text stays readable in the address.
 */

const escape = (value: string) => value.replace(/[%;:]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const unescape = (value: string) =>
  value.replace(/%(25|3B|3A)/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

function tokenValue(token: FilterToken): string | null {
  switch (token.type) {
    case 'hasSubtitles':
      return null;
    case 'releasedFrom':
    case 'releasedUntil':
      return String(token.year);
    case 'maxRuntime':
    case 'minRuntime':
      return String(token.minutes);
    case 'dialogue':
      return token.level;
    case 'code':
      return token.variant ? `${token.value}/${token.variant}` : token.value;
    default:
      return token.value;
  }
}

/** Serialises tokens for the `f` query parameter. An empty list gives an empty string. */
export function encodeTokens(tokens: readonly FilterToken[]): string {
  return tokens
    .map((token) => {
      const value = tokenValue(token);
      const type = token.negated ? `-${token.type}` : token.type;
      return value === null ? type : `${type}:${escape(value)}`;
    })
    .join(';');
}

const isKind = (value: string): value is ContentKind => value === 'live-action' || value === 'animation';

/** A variant as the codes library names it: flags joined by `+` (`uncut+sub`, `cd2`). */
const VARIANT = /^[a-z0-9]+(?:\+[a-z0-9]+)*$/;

function decodeToken(type: string, value: string): FilterToken | null {
  if (type.startsWith('-')) {
    const token = decodeToken(type.slice(1), value);
    return token && !token.negated ? { ...token, negated: true } : null;
  }
  const number = Number(value);
  const whole = value !== '' && Number.isInteger(number) && number >= 0;
  switch (type) {
    case 'code': {
      const at = value.lastIndexOf('/');
      const variant = at === -1 ? '' : value.slice(at + 1);
      const code = at === -1 ? value : value.slice(0, at);
      if (code === '') return null;
      return VARIANT.test(variant) ? { type, value: code, variant } : { type, value: code };
    }
    case 'keyword':
    case 'person':
    case 'series':
    case 'director':
    case 'studio':
    case 'genre':
    case 'subtitleLanguage':
    case 'similarTo':
      return value === '' ? null : { type, value };
    case 'kind':
      return isKind(value) ? { type, value } : null;
    case 'releasedFrom':
    case 'releasedUntil':
      return whole ? { type, year: number } : null;
    case 'maxRuntime':
    case 'minRuntime':
      return whole ? { type, minutes: number } : null;
    case 'dialogue':
      return value === 'high' || value === 'low' ? { type, level: value } : null;
    case 'hasSubtitles':
      return { type };
    default:
      return null;
  }
}

/** Reads the `f` query parameter. Anything it cannot read is skipped, and repeats are dropped. */
export function decodeTokens(text: string | null | undefined): FilterToken[] {
  if (!text) return [];
  const out: FilterToken[] = [];
  const seen = new Set<string>();
  for (const part of text.split(';')) {
    const at = part.indexOf(':');
    const token = decodeToken(at === -1 ? part : part.slice(0, at), at === -1 ? '' : unescape(part.slice(at + 1)));
    if (!token) continue;
    const key = JSON.stringify(token);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(token);
    }
  }
  return out;
}
