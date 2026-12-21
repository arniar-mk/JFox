import { describe, expect, it } from 'vitest';
import { ANIMATION_FOLLOWS, FOLLOWS } from '../../data/fixtures/feed';
import { MockApi } from '../../data/mockApi';
import type { ContentKind, FollowTarget } from '../../data/types';
import { interpolate } from '../../i18n';
import { M8_CAPABILITIES } from '../../lib/mockSetup';
import { en, es, zhCN } from './messages';
import { exampleSources, type ExampleSource } from './request';

/*
 * The example requests are strings in messages.ts, but they are also input
 * to the interpreter. An example that is not understood, or that finds
 * nothing, is worse than none: this keeps them honest against the fixtures,
 * across all three locales, with the subtitle library and without it (the
 * desktop backend of M8, where nothing has subtitles).
 */

const CATALOGUES = [
  { name: 'zh-CN', messages: zhCN },
  { name: 'en', messages: en },
  { name: 'es', messages: es },
] as const;

/** What Find shows for an example (FindScreen's `exampleText`), in the given locale's catalogue. */
function exampleText(
  messages: Readonly<Partial<Record<keyof typeof zhCN, string>>>,
  source: ExampleSource,
  kind: ContentKind,
): string {
  const get = (key: keyof typeof zhCN) => messages[key] ?? zhCN[key];
  switch (source.kind) {
    case 'release':
      return get(`find.example.release.${kind}`);
    case 'dialogue':
      return get('find.example.dialogue');
    case 'series':
      return interpolate(get('find.example.series'), { name: source.name });
    case 'person':
      return interpolate(get('find.example.person'), { name: source.name });
    case 'languages':
      return get('find.example.languages');
    case 'recent':
      return get(`find.example.recent.${kind}`);
    case 'short':
      return get('find.example.short');
    case 'long':
      return get(`find.example.long.${kind}`);
    case 'seriesRecent':
      return interpolate(get('find.example.seriesRecent'), { name: source.name });
    case 'personRecent':
      return interpolate(get('find.example.personRecent'), { name: source.name });
  }
}

const KINDS = ['live-action', 'animation'] as const;
const followsOf = (kind: ContentKind) => (kind === 'animation' ? ANIMATION_FOLLOWS : FOLLOWS);
const person = (kind: ContentKind): FollowTarget[] => followsOf(kind).filter((follow) => follow.kind === 'person');

const WORLDS = [
  { name: 'with the subtitle library', subtitles: true, api: new MockApi({ kinds: [...KINDS] }) },
  {
    name: 'without it (?backend=m8)',
    subtitles: false,
    api: new MockApi({ kinds: [...KINDS], capabilities: M8_CAPABILITIES, chart: false }),
  },
] as const;

describe.each(CATALOGUES)('the example requests in $name', ({ messages }) => {
  describe.each(WORLDS)('$name', ({ subtitles, api }) => {
    const textsFor = (kind: ContentKind, follows: readonly FollowTarget[]): string[] =>
      exampleSources(follows, subtitles).map((source) => exampleText(messages, source, kind));

    for (const kind of KINDS) {
      it(`are understood without a leftover keyword and find something (${kind})`, async () => {
        // A followed series, a followed person alone, and nobody followed.
        for (const follows of [followsOf(kind), person(kind), []]) {
          for (const text of textsFor(kind, follows)) {
            const { tokens } = await api.interpretRequest(text);
            expect(tokens.length, text).toBeGreaterThan(1);
            expect(
              tokens.filter((token) => token.type === 'keyword'),
              text,
            ).toEqual([]);
            const found = await api.searchTitles({ tokens, kind });
            expect(found.total, text).toBeGreaterThan(0);
          }
        }
      });
    }

    it('are three different requests', () => {
      for (const kind of KINDS) {
        for (const follows of [followsOf(kind), person(kind), []]) {
          expect(new Set(textsFor(kind, follows)).size).toBe(3);
        }
      }
    });

    it.runIf(!subtitles)('say nothing about subtitles or dialogue', async () => {
      for (const kind of KINDS) {
        for (const follows of [followsOf(kind), person(kind), []]) {
          for (const text of textsFor(kind, follows)) {
            const { tokens } = await api.interpretRequest(text);
            const about = tokens.filter((t) => ['hasSubtitles', 'subtitleLanguage', 'dialogue'].includes(t.type));
            expect(about, text).toEqual([]);
          }
        }
      }
    });
  });
});
