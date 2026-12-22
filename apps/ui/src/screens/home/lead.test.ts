import { describe, expect, it } from 'vitest';
import { fixtureSummary } from '../../data/fixtures/catalog';
import type { HomeFeed } from '../../data/types';
import { kickerOf, pickLead, shelvesWithout } from './lead';
import { setLocale } from '../../i18n';
import { describeReason } from '../../i18n/format';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

const title = (id: string) => fixtureSummary(id);
const person = { kind: 'person', name: '演员戊', contentKind: 'live-action' } as const;

const feed: HomeFeed = {
  recommendations: [
    { title: title('JFX-251'), reason: { kind: 'sameCast', name: '演员戊' } },
    { title: title('JFX-240'), reason: { kind: 'sameCast', name: '演员戊' } },
  ],
  fromFollows: [{ title: title('JFX-251'), follow: person }],
  chart: [{ rank: 1, title: title('JFX-209') }],
  latest: [title('JFX-251'), title('JFX-204'), title('JFX-209')],
};

describe('the lead', () => {
  it('is the first recommendation, else the chart’s first, else the newest on the sources', () => {
    expect(pickLead(feed)?.title.id).toBe('JFX-251');
    expect(pickLead({ ...feed, recommendations: [] })?.title.id).toBe('JFX-209');
    expect(pickLead({ ...feed, recommendations: [], chart: [] })?.title.id).toBe('JFX-251');
    expect(pickLead({ ...feed, recommendations: [], chart: [], latest: [] })).toBeNull();
  });

  it('says why it is there', () => {
    const kicker = (from: HomeFeed) => kickerOf(pickLead(from)!);
    expect(kicker(feed)).toBe(describeReason({ kind: 'sameCast', name: '演员戊' }));
    expect(kicker({ ...feed, recommendations: [] })).toBe(describeReason({ kind: 'popular', rank: 1 }));
    expect(kicker({ ...feed, recommendations: [], chart: [] })).toBe('来源上新');
  });
});

describe('the shelves under the lead', () => {
  it('leave out the title the page leads with, whichever shelf it came from', () => {
    const shelves = shelvesWithout(feed, 'JFX-251');
    expect(shelves.recommendations.map((entry) => entry.title.id)).toEqual(['JFX-240']);
    expect(shelves.fromFollows).toEqual([]);
    expect(shelves.latest.map((t) => t.id)).toEqual(['JFX-204', 'JFX-209']);
  });

  it('leave out a title being watched that is also new on the sources', () => {
    expect(shelvesWithout(feed, 'JFX-204').latest.map((t) => t.id)).toEqual(['JFX-251', 'JFX-209']);
  });

  it('stay as they are without a lead', () => {
    expect(shelvesWithout(feed, null)).toMatchObject({ latest: feed.latest, recommendations: feed.recommendations });
  });
});
