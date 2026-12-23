import { afterEach, describe, expect, it } from 'vitest';
import { setNames } from '../data/names';
import type { FollowTarget } from '../data/types';
import { EMPTY_USER_STATE, parseUserState, selectFollows, type UserState } from './userStore';
import { mergeUserState } from './userSync';

afterEach(() => setNames([]));

const following = (...follows: FollowTarget[]): UserState => ({ ...EMPTY_USER_STATE, follows });

describe('saved follows', () => {
  it('are read back under every name, though the names are known to be one person’s', () => {
    const saved = following(
      { kind: 'person', name: '山田花子' },
      { kind: 'person', name: '佐藤' },
      { kind: 'person', name: 'Hanako Yamada' },
    );
    setNames([{ kind: 'person', names: ['山田花子', 'Hanako Yamada'] }]);
    const read = parseUserState(JSON.stringify(saved), EMPTY_USER_STATE);
    expect(read.follows).toEqual(saved.follows);
    expect(selectFollows(read)).toHaveLength(2);
  });

  it('of a series and a studio with one name are two when devices agree', () => {
    const series = { kind: 'series', name: '片商一' } as const;
    const studio = { kind: 'studio', name: '片商一' } as const;
    const merged = mergeUserState(EMPTY_USER_STATE, following(series), following(studio));
    expect(merged.follows).toEqual([series, studio]);
  });
});
