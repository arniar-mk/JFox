import { EMPTY_USER_STATE, type Progress, type UserState } from '../../state/userStore';
import type { ContentKind } from '../types';
import { ANIMATION_RESUME } from './animation';
import { DEMO_RESUME_MS, DEMO_TITLE_ID } from './catalog';
import { ANIMATION_FOLLOWS, FOLLOWS } from './feed';

const HOUR = 3_600_000;

/** Films left part-way for `unfinished`: id, runtime and how far, in minutes. */
const UNFINISHED: ReadonlyArray<readonly [string, number, number]> = [
  ['JFX-231', 96, 61],
  ['JFX-209', 131, 14],
  ['JFX-162', 88, 80],
  ['JFX-240', 110, 37],
  ['JFX-143', 115, 52],
];

/**
 * The demo viewer: follows four names, keeps one favourite, has finished two
 * films and stopped the demo film in the middle of a line.
 *
 * With `animation` (the phase 2 preview) the same viewer also follows a voice
 * actor and a series, keeps an animation favourite and is three episodes into
 * a series. With `unfinished` the viewer has left that many more films
 * part-way, and has searched a few times.
 */
export function buildUserSeed(now: number, options: { animation?: boolean; unfinished?: number } = {}): UserState {
  const entry = (
    kind: ContentKind,
    titleId: string,
    episodeId: string | null,
    minutes: number,
    positionMs: number | null,
    hoursAgo: number,
  ): [string, Progress] => [
    episodeId ? `${titleId}#${episodeId}` : titleId,
    {
      titleId,
      episodeId,
      kind,
      positionMs: positionMs ?? minutes * 60_000,
      durationMs: minutes * 60_000,
      completed: positionMs === null,
      streamId: 'video-a:1080',
      updatedAt: now - hoursAgo * HOUR,
    },
  ];
  const live = [
    entry('live-action', DEMO_TITLE_ID, null, 118, DEMO_RESUME_MS, 20),
    entry('live-action', 'JFX-117', null, 142, null, 70),
    entry('live-action', 'JFX-188', null, 124, null, 190),
  ];
  const animated = options.animation
    ? [
        entry('animation', ANIMATION_RESUME.titleId, ANIMATION_RESUME.episodeId, 24, ANIMATION_RESUME.positionMs, 28),
        entry('animation', ANIMATION_RESUME.titleId, 'ep-02', 24, null, 52),
        entry('animation', ANIMATION_RESUME.titleId, 'ep-01', 24, null, 53),
      ]
    : [];
  const unfinished = UNFINISHED.slice(0, options.unfinished ?? 0).map(([titleId, minutes, at], index) =>
    entry('live-action', titleId, null, minutes, at * 60_000, 30 + index * 26),
  );
  const all = [...live, ...unfinished, ...animated].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return {
    ...EMPTY_USER_STATE,
    favourites: [
      { titleId: 'JFX-188', kind: 'live-action', addedAt: now - 200 * HOUR },
      ...(options.animation
        ? [{ titleId: 'ani-natsu-no-oto', kind: 'animation' as const, addedAt: now - 90 * HOUR }]
        : []),
    ],
    follows: options.animation ? [...FOLLOWS, ...ANIMATION_FOLLOWS] : FOLLOWS,
    progress: Object.fromEntries(all),
    history: all.map(([key]) => key),
    searches: options.unfinished ? ['JFX-204', '演员甲、有日文字幕', '两小时以内'] : [],
  };
}
