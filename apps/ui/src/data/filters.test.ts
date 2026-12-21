import { describe, expect, it } from 'vitest';
import { parseHash, href } from '../lib/routes';
import { decodeTokens, encodeTokens } from './filters';
import type { FilterToken } from './types';

const every: FilterToken[] = [
  { type: 'keyword', value: '雨' },
  { type: 'kind', value: 'animation' },
  { type: 'code', value: 'JFX-204' },
  { type: 'person', value: '演员甲' },
  { type: 'series', value: '夜话系列' },
  { type: 'director', value: '导演乙' },
  { type: 'studio', value: '片商一' },
  { type: 'genre', value: '剧情' },
  { type: 'releasedFrom', year: 2024 },
  { type: 'releasedUntil', year: 2025 },
  { type: 'maxRuntime', minutes: 120 },
  { type: 'minRuntime', minutes: 60 },
  { type: 'subtitleLanguage', value: 'zh' },
  { type: 'hasSubtitles' },
  { type: 'dialogue', level: 'high' },
  { type: 'similarTo', value: '夜话系列' },
  { type: 'person', value: '演员乙', negated: true },
  { type: 'hasSubtitles', negated: true },
  { type: 'code', value: 'JFX-188', variant: 'uncut+sub' },
];

describe('filter tokens in the URL', () => {
  it('writes a compact, readable form', () => {
    expect(
      encodeTokens([{ type: 'releasedFrom', year: 2024 }, { type: 'genre', value: '剧情' }, { type: 'hasSubtitles' }]),
    ).toBe('releasedFrom:2024;genre:剧情;hasSubtitles');
    expect(encodeTokens([])).toBe('');
  });

  it('marks an excluded token with a minus, and a code’s variant after a slash', () => {
    expect(
      encodeTokens([
        { type: 'person', value: '演员甲', negated: true },
        { type: 'code', value: 'JFX-204', variant: 'sub' },
        { type: 'hasSubtitles', negated: true },
      ]),
    ).toBe('-person:演员甲;code:JFX-204/sub;-hasSubtitles');
    expect(decodeTokens('--person:演员甲;code:JFX-204/Not a variant;code:/sub')).toEqual([
      { type: 'code', value: 'JFX-204' },
    ]);
  });

  it('round-trips every kind of token', () => {
    expect(decodeTokens(encodeTokens(every))).toEqual(every);
  });

  it('survives the separators inside a value', () => {
    const tricky: FilterToken[] = [{ type: 'keyword', value: 'a;b:c%3Bd 100%' }];
    expect(encodeTokens(tricky)).toBe('keyword:a%3Bb%3Ac%253Bd 100%25');
    expect(decodeTokens(encodeTokens(tricky))).toEqual(tricky);
  });

  it('round-trips through the Find route', () => {
    const link = href.find('2024 年以后、剧情向', encodeTokens(every));
    const { name, query } = parseHash(link);
    expect(name).toBe('find');
    expect(query.q).toBe('2024 年以后、剧情向');
    expect(decodeTokens(query.f)).toEqual(every);
    expect(href.find('雨')).toBe('#/find?q=%E9%9B%A8');
  });

  it('skips what it cannot read and drops repeats', () => {
    expect(
      decodeTokens(
        'genre:剧情;;nonsense:1;kind:opera;releasedFrom:soon;dialogue:loud;genre:剧情;maxRuntime:-5;person:',
      ),
    ).toEqual([{ type: 'genre', value: '剧情' }]);
    expect(decodeTokens(null)).toEqual([]);
    expect(decodeTokens(undefined)).toEqual([]);
    expect(decodeTokens('')).toEqual([]);
  });
});
