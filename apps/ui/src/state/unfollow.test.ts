import { afterEach, describe, expect, it } from 'vitest';
import { setNames } from '../data/names';
import type { FollowTarget } from '../data/types';
import { createUserStore, EMPTY_USER_STATE, selectFollows, unfollow } from './userStore';

afterEach(() => setNames([]));

const person = (name: string): FollowTarget => ({ kind: 'person', name });
const storeWith = (follows: readonly FollowTarget[]) => createUserStore({ initial: { ...EMPTY_USER_STATE, follows } });

describe('unfollow', () => {
  it('takes away every name of somebody and puts each back where it was', () => {
    setNames([{ kind: 'person', names: ['山田花子', 'Hanako Yamada'] }]);
    const saved = ['佐藤', 'Hanako Yamada', '演员甲', '山田花子', '演员乙'].map(person);
    const store = storeWith(saved);
    expect(selectFollows(store.getState())).toHaveLength(4);

    const undo = unfollow(store, person('山田花子'));
    expect(store.getState().follows.map(({ name }) => name)).toEqual(['佐藤', '演员甲', '演员乙']);
    undo();
    expect(store.getState().follows).toEqual(saved);
  });

  it('gives back both of two people who were taken for one', () => {
    const saved = [person('演员乙'), { ...person('演员丙'), contentKind: 'live-action' as const }, person('演员甲')];
    const store = storeWith(saved);
    setNames([{ kind: 'person', names: ['演员乙', '演员丙'] }]);
    const undo = unfollow(store, person('演员丙'));
    expect(store.getState().follows).toEqual([person('演员甲')]);
    // Known apart by the time it is taken back.
    setNames([]);
    undo();
    expect(store.getState().follows).toEqual(saved);
  });

  it('puts somebody back among those followed since', () => {
    const store = storeWith([person('演员甲'), person('演员乙'), person('演员丙')]);
    const undo = unfollow(store, person('演员乙'));
    store.setFollowing({ kind: 'series', name: '系列一' }, true);
    undo();
    expect(store.getState().follows.map(({ name }) => name)).toEqual(['系列一', '演员乙', '演员甲', '演员丙']);
  });

  it('changes nothing for somebody who is not followed', () => {
    const store = storeWith([person('演员甲')]);
    const before = store.getState();
    unfollow(store, { kind: 'series', name: '演员甲' })();
    expect(store.getState()).toBe(before);
  });
});
