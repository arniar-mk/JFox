import { EMPTY_USER_STATE, type Progress, type UserState } from '../../state/userStore';
import type { ContentKind } from '../types';
import { ANIMATION_RESUME } from './animation';
import { DEMO_RESUME_MS, DEMO_TITLE_ID } from './catalog';
import { ANIMATION_FOLLOWS, FOLLOWS } from './feed';

const HOUR = 3_600_000;

/**
 * The demo viewer: follows four names, keeps one favourite, has finished two
 * films and stopped the demo film in the middle of a line.
 *
 * With `animation` (the phase 2 preview) the same viewer also follows a voice
 * actor and a series, keeps an animation favourite and is three episodes into
 * a series.
 */
export function buildUserSeed(now: number, options: { animation?: boolean } = {}): UserState {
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
  const all = [...live, ...animated].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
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
  };
}
