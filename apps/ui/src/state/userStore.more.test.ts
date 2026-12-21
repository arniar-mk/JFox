import { describe, expect, it } from 'vitest';
import {
  createUserStore,
  DEFAULT_PREFERENCES,
  EMPTY_USER_STATE,
  getLocalSubtitleOffset,
  getSubtitleOffset,
  parseUserState,
  selectSignals,
} from './userStore';

const progress = (titleId: string, kind: 'live-action' | 'animation' = 'live-action') => ({
  kind,
  titleId,
  positionMs: 600_000,
  durationMs: 6_000_000,
});

describe('player preferences', () => {
  it('have defaults, and are read back defensively', () => {
    expect(DEFAULT_PREFERENCES).toMatchObject({
      subtitleSize: 'standard',
      playbackRate: 1,
      autoplayNext: true,
      rememberPosition: true,
      autoTranslate: true,
    });
    const stored = JSON.stringify({
      version: 1,
      preferences: { subtitleSize: 'largest', playbackRate: 1.5, autoplayNext: false, rememberPosition: 'no' },
    });
    expect(parseUserState(stored, EMPTY_USER_STATE).preferences).toMatchObject({
      subtitleSize: 'largest',
      playbackRate: 1.5,
      autoplayNext: false,
      rememberPosition: true,
    });
    const odd = JSON.stringify({ version: 1, preferences: { subtitleSize: 'huge', playbackRate: 3 } });
    expect(parseUserState(odd, EMPTY_USER_STATE).preferences).toMatchObject({
      subtitleSize: 'standard',
      playbackRate: 1,
    });
  });
});

describe('incognito', () => {
  it('records no subtitle offset, but may forget one', () => {
    const store = createUserStore();
    store.setSubtitleOffset({ titleId: 'A' }, 's1', 1200);
    store.setPreference('incognito', true);
    store.setSubtitleOffset({ titleId: 'B' }, 's1', 800);
    store.setLocalSubtitleOffset('f1', 500);
    expect(getSubtitleOffset(store.getState(), { titleId: 'B' }, 's1')).toBeNull();
    expect(getLocalSubtitleOffset(store.getState(), 'f1')).toBeNull();
    store.setSubtitleOffset({ titleId: 'A' }, 's1', null);
    expect(getSubtitleOffset(store.getState(), { titleId: 'A' }, 's1')).toBeNull();
  });
});

describe('history', () => {
  it('clears one kind and keeps the other', () => {
    const store = createUserStore();
    store.recordProgress(progress('A'));
    store.recordProgress(progress('B', 'animation'));
    store.clearHistory('live-action');
    expect(store.getState().history).toEqual(['B']);
    store.clearHistory();
    expect(store.getState().history).toEqual([]);
  });

  it('puts a removed entry back where it was', () => {
    const store = createUserStore();
    store.recordProgress(progress('A'));
    store.recordProgress(progress('B'));
    store.recordProgress(progress('C'));
    const entry = store.getState().progress.B!;
    store.removeFromHistory({ titleId: 'B' });
    store.restoreHistory(entry, 1);
    expect(store.getState().history).toEqual(['C', 'B', 'A']);
    expect(store.getState().progress.B).toEqual(entry);
  });
});

describe('undo and hiding', () => {
  it('restores a favourite and a follow at their old place', () => {
    const store = createUserStore();
    store.toggleFavourite({ id: 'A', kind: 'live-action' });
    store.toggleFavourite({ id: 'B', kind: 'live-action' });
    store.toggleFavourite({ id: 'C', kind: 'live-action' });
    const b = store.getState().favourites[1]!;
    store.toggleFavourite({ id: 'B', kind: 'live-action' });
    store.restoreFavourite(b, 1);
    expect(store.getState().favourites.map((f) => f.titleId)).toEqual(['C', 'B', 'A']);

    store.setFollowing({ kind: 'person', name: '演员甲' }, true);
    store.setFollowing({ kind: 'person', name: '演员乙' }, true);
    store.setFollowing({ kind: 'person', name: '演员甲' }, false);
    store.restoreFollow({ kind: 'person', name: '演员甲' }, 1);
    expect(store.getState().follows.map((f) => f.name)).toEqual(['演员乙', '演员甲']);
  });

  it('reads the history as @jfox/recommend does: finished, in progress, abandoned, forgotten', () => {
    const store = createUserStore();
    const day = 86_400_000;
    const now = Date.now() + 40 * day;
    store.recordProgress({ kind: 'live-action', titleId: 'done', positionMs: 590_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'left', positionMs: 120_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'glance', positionMs: 30_000, durationMs: 600_000 });
    // Forty days on: the one left early is abandoned, the glance forgotten, the finished one still finished.
    expect(selectSignals(store.getState(), now)).toMatchObject({
      watched: ['done'],
      inProgress: [],
      abandoned: ['left'],
    });
    // Today all of it is still in progress, and nothing is abandoned.
    const today = selectSignals(store.getState());
    expect(today.inProgress).toEqual(['glance', 'left']);
    expect(today.abandoned).toBeUndefined();
  });

  it('hides titles from the feed', () => {
    const store = createUserStore();
    expect(selectSignals(store.getState()).hidden).toBeUndefined();
    store.setHidden('A', true);
    store.setHidden('A', true);
    expect(selectSignals(store.getState()).hidden).toEqual(['A']);
    store.setHidden('A', false);
    expect(store.getState().hidden).toEqual([]);
  });
});
