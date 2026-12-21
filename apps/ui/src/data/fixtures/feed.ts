import type { ContentKind, FollowTarget } from '../types';

/**
 * What a metadata source says about a content kind, beside the catalogue:
 * new releases of names people follow, and the weekly chart (most popular
 * first). Recommendations are not here: @jfox/recommend works them out from
 * the catalogue and the viewer's own signals (`data/recommend.ts`), with the
 * chart as its popularity ranking.
 */
export interface FeedFixture {
  /** New releases from follows. */
  readonly fromFollows: ReadonlyArray<{ readonly id: string; readonly follow: FollowTarget }>;
  readonly chart: readonly string[];
}

const person = (name: string, contentKind: ContentKind): FollowTarget => ({ kind: 'person', name, contentKind });

/** The demo viewer's follows. Content is fixed. */
export const FOLLOWS: readonly FollowTarget[] = [
  person('演员甲', 'live-action'),
  person('演员乙', 'live-action'),
  person('演员戊', 'live-action'),
  { kind: 'series', name: '夜话系列', contentKind: 'live-action' },
];

/** Added to the demo viewer in the phase 2 preview. */
export const ANIMATION_FOLLOWS: readonly FollowTarget[] = [
  person('声优甲', 'animation'),
  { kind: 'series', name: '四季系列', contentKind: 'animation' },
];

/** Releases and chart per content kind. The live-action content is fixed by the brief. */
export const FEEDS: Readonly<Record<ContentKind, FeedFixture>> = {
  'live-action': {
    // Neither has subtitles yet.
    fromFollows: [
      { id: 'JFX-251', follow: person('演员戊', 'live-action') },
      { id: 'JFX-240', follow: person('演员戊', 'live-action') },
    ],
    chart: ['JFX-209', 'JFX-117', 'JFX-188', 'JFX-231', 'JFX-143'],
  },
  animation: {
    fromFollows: [{ id: 'ani-tsuki-no-yubin', follow: person('声优甲', 'animation') }],
    chart: ['ani-natsu-no-oto', 'ani-yoru-no-eki', 'ani-machikado', 'ani-kaze-no-machi', 'ani-hoshikuzu'],
  },
};
