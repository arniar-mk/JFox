import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ANIMATION_FOLLOWS, FOLLOWS } from '../../data/fixtures/feed';
import { MockApi } from '../../data/mockApi';
import { nameOf } from '../../data/names';
import type { ContentKind, FollowTarget } from '../../data/types';
import { setLocale } from '../../i18n';
import { M8_CAPABILITIES } from '../../lib/mockSetup';
import { exampleSources, exampleText, mentionsSubtitleConditions, sortInEffect } from './request';

/*
 * The example requests are strings in messages.ts, but they are also input
 * to the interpreter. An example that is not understood, or that finds
 * nothing, is worse than none: this keeps them honest against the fixtures,
 * across all three locales, with as many subtitles as there can be: the
 * whole library, one file of the user's own, none yet, and a backend that
 * cannot hold any (M8).
 */

const KINDS = ['live-action', 'animation'] as const;
const followsOf = (kind: ContentKind) => (kind === 'animation' ? ANIMATION_FOLLOWS : FOLLOWS);
const person = (kind: ContentKind): FollowTarget[] => followsOf(kind).filter((follow) => follow.kind === 'person');

/** No central library, as the app is today: only what the user imports has subtitles. */
const importsOnly = () => new MockApi({ kinds: [...KINDS], capabilities: { subtitleSync: false } });
const oneImported = importsOnly();
beforeAll(async () => {
  await oneImported.importSubtitles({
    target: { titleId: 'JFX-204' },
    filename: 'JFX-204.srt',
    language: 'en',
    content: '1\n00:00:01,000 --> 00:00:02,000\nGood morning.\n',
  });
});

const WORLDS = [
  { name: 'with the subtitle library', api: new MockApi({ kinds: [...KINDS] }), about: [...KINDS] },
  { name: 'with one title that has subtitles', api: oneImported, about: ['live-action'] },
  { name: 'with no subtitles yet', api: importsOnly(), about: [] },
  {
    name: 'without a subtitle library (?backend=m8)',
    api: new MockApi({ kinds: [...KINDS], capabilities: M8_CAPABILITIES, chart: false }),
    about: [],
  },
] as const;

describe.each(['zh-CN', 'en', 'es'] as const)('the example requests in %s', (locale) => {
  beforeEach(() => setLocale(locale));

  describe.each(WORLDS)('$name', ({ api, about }) => {
    /** As the page asks for them: with a followed series, with a followed person alone, and with nobody followed. */
    const textsFor = async (kind: ContentKind): Promise<string[][]> => {
      const { total } = await api.searchTitles({ tokens: [{ type: 'hasSubtitles' }], kind });
      return [followsOf(kind), person(kind), []].map((follows) =>
        exampleSources(follows, total > 0).map((source) => exampleText(source, kind, nameOf)),
      );
    };

    it.each(KINDS)('are understood, every word of them, and find something (%s)', async (kind) => {
      for (const text of (await textsFor(kind)).flat()) {
        const { tokens, sort } = await api.interpretRequest(text);
        expect(tokens.length + (sort ? 1 : 0), text).toBeGreaterThan(1);
        expect(
          tokens.filter((token) => token.type === 'keyword'),
          text,
        ).toEqual([]);
        // The order asked for is the one the page then has.
        if (sort) expect(sortInEffect(sort, tokens, true), text).toBe(sort);
        const found = await api.searchTitles({ tokens, kind });
        expect(found.total, text).toBeGreaterThan(0);
      }
    });

    it.each(KINDS)('are three different requests (%s)', async (kind) => {
      for (const texts of await textsFor(kind)) expect(new Set(texts).size).toBe(3);
    });

    it.each(KINDS)('ask about subtitles only where some title has them (%s)', async (kind) => {
      for (const texts of await textsFor(kind)) {
        const read = await Promise.all(texts.map((text) => api.interpretRequest(text)));
        const asks = read.some(({ tokens, sort }) => mentionsSubtitleConditions(tokens) || sort === 'dialogue');
        expect(asks, texts.join(' | ')).toBe((about as readonly string[]).includes(kind));
      }
    });
  });
});
