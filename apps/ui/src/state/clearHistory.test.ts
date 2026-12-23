import { expect, it } from 'vitest';
import { createUserStore } from './userStore';

it('clears the subtitle times with the history, but for saved titles and the other kind', () => {
  const store = createUserStore({ storage: null });
  const watch = (titleId: string, kind: 'live-action' | 'animation', episodeId: string | null = null) => {
    store.recordProgress({ kind, titleId, episodeId, positionMs: 60_000, durationMs: 7_200_000 });
    store.setSubtitleOffset({ titleId, episodeId }, 'stream@1', 500);
  };
  watch('MOCK-101', 'live-action');
  watch('MOCK-102', 'live-action');
  watch('MOCK-103', 'animation', 'e1');
  store.toggleFavourite({ id: 'MOCK-102', kind: 'live-action' });

  store.clearHistory('live-action');
  expect(Object.keys(store.getState().subtitleOffsets)).toEqual(['MOCK-102@stream@1', 'MOCK-103#e1@stream@1']);
  store.clearHistory();
  expect(Object.keys(store.getState().subtitleOffsets)).toEqual(['MOCK-102@stream@1']);
});
