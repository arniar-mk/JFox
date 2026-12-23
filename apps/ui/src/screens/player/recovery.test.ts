import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api';
import type { Stream } from '../../data/types';
import type { MediaErrorCode } from '../../state/mediaClock';
import type { Trouble } from './logic';
import { LOOK_AFTER_MS, PATIENCE_MS, Recovery, RecoveryBudget, RESTORE_AFTER_MS, RETRIES, whatNext } from './recovery';

/** Plays from `from` to `to` (ms), as the clock's ticks report it every 50 ms. */
function play(budget: RecoveryBudget, from: number, to: number) {
  for (let now = from; now <= to; now += 50) budget.observe(true, now);
}

describe('RecoveryBudget', () => {
  it('gives a stream one retry, and none for a stream that fails again at once', () => {
    expect(RETRIES).toBe(1);
    const budget = new RecoveryBudget();
    expect(budget.take(1000)).toBe(true);
    // The retry fails straight away: shown, not tried forever.
    expect(budget.take(1500)).toBe(false);
    expect(budget.take(9000)).toBe(false);
  });

  it('gives the retry back once the stream has played 30 s since the last recovery', () => {
    expect(RESTORE_AFTER_MS).toBe(30_000);
    const budget = new RecoveryBudget();
    play(budget, 0, 60_000);
    // The first expiry, a minute in.
    expect(budget.take(60_000)).toBe(true);
    play(budget, 61_000, 61_000 + 29_900);
    expect(budget.take(61_000 + 29_950)).toBe(false);

    const next = new RecoveryBudget();
    expect(next.take(0)).toBe(true);
    play(next, 1000, 31_000);
    // Another expiry window, another recovery.
    expect(next.take(90_000)).toBe(true);
    expect(next.take(90_100)).toBe(false);
  });

  it('counts time spent playing only: paused, buffering or failed time does not give the retry back', () => {
    const budget = new RecoveryBudget();
    expect(budget.take(0)).toBe(true);
    play(budget, 1000, 16_000);
    budget.observe(false, 16_050);
    // Paused for ten minutes.
    budget.observe(false, 616_000);
    play(budget, 616_000, 630_000);
    expect(budget.take(630_050)).toBe(false);

    const resumed = new RecoveryBudget();
    expect(resumed.take(0)).toBe(true);
    play(resumed, 1000, 16_000);
    resumed.observe(false, 16_000);
    play(resumed, 20_000, 35_000);
    expect(resumed.take(35_050)).toBe(true);
  });

  it('takes its measures as given', () => {
    const budget = new RecoveryBudget(2, 1000);
    expect(budget.take(0)).toBe(true);
    expect(budget.take(10)).toBe(true);
    expect(budget.take(20)).toBe(false);
    play(budget, 100, 1100);
    expect(budget.take(1150)).toBe(true);
    expect(budget.take(1160)).toBe(true);
    expect(budget.take(1170)).toBe(false);
  });
});

describe('Recovery', () => {
  const watch = (recovery: Recovery, streamId: string, from: number, to: number) => {
    for (let now = from; now <= to; now += 50) recovery.observe(streamId, { playing: true, duration: 60_000 }, now);
  };

  it('gives every stream its own retry, and all of them back once the film has played on, whichever stream it is', () => {
    const recovery = new Recovery();
    expect([recovery.retry('a', 0), recovery.hasFailed('a'), recovery.hasFailed('b')]).toEqual([true, true, false]);
    expect(recovery.retry('a', 100)).toBe(false);
    expect(recovery.retry('b', 200)).toBe(true);
    watch(recovery, 'b', 1000, 1000 + RESTORE_AFTER_MS);
    expect([recovery.hasFailed('a'), recovery.hasFailed('b')]).toEqual([false, false]);
    expect(recovery.retry('a', 90_000)).toBe(true);
  });

  it('looks after a stream that is gone at growing distances, for some minutes and no longer', () => {
    const recovery = new Recovery();
    expect(LOOK_AFTER_MS.map(() => recovery.nextLook(0))).toEqual(LOOK_AFTER_MS);
    expect(recovery.nextLook(0)).toBeNull();
    // The film has played on, or the viewer asks for it: from the beginning again.
    watch(recovery, 'a', 1000, 1000 + RESTORE_AFTER_MS);
    expect(recovery.nextLook(40_000)).toBe(LOOK_AFTER_MS[0]);
    recovery.startOver();
    expect(recovery.nextLook(40_000)).toBe(LOOK_AFTER_MS[0]);
  });

  it('knows a stream that has shown something, also after a new start', () => {
    const recovery = new Recovery();
    recovery.observe('a', { playing: false, duration: 0 }, 0);
    expect(recovery.hasShown('a')).toBe(false);
    recovery.observe('a', { playing: false, duration: 60_000 }, 50);
    recovery.startOver();
    expect([recovery.hasShown('a'), recovery.hasShown('b')]).toEqual([true, false]);
  });
});

describe('whatNext', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  const stream = (id: string): Stream => ({
    id,
    sourceId: id[0]!,
    sourceName: id[0]!,
    quality: id,
    alignment: { state: 'unknown', offsetMs: 0, confidence: null },
    durationMs: null,
    playback: { url: `/play/${id}`, mimeType: 'video/mp4' },
  });
  const gone = new ApiError('unavailable', 'HTTP_502 -');
  const check = new ApiError('needs-verification', 'VERIFICATION_REQUIRED r1');

  /**
   * A film with these streams, the first letter their source. The first one
   * (or `failing`) has shown something, then failed, and its retry too.
   * Streams answer unless `answers` says otherwise, `slow` ones after that many ms.
   */
  function film(
    ids: string[],
    options: { failing?: string; own?: string; code?: MediaErrorCode; slow?: Record<string, number> } = {},
  ) {
    const { failing = ids[0]!, own = failing, code = 'network', slow = {} } = options;
    const streams = ids.map(stream);
    const of = (id: string) => streams.find((one) => one.id === id)!;
    const recovery = new Recovery();
    recovery.observe(failing, { playing: false, duration: 60_000 }, 0);
    recovery.retry(failing, 0);
    const answers: Record<string, ApiError | null> = {};
    const asked: string[] = [];
    const said: Trouble[] = [];
    const leaving = new AbortController();
    const scene = {
      recovery,
      answers,
      asked,
      said,
      leaving,
      /** What is opened next; `undefined` as long as that is open. */
      next: undefined as string | null | undefined,
      fail() {
        void whatNext(
          { code, stream: of(failing), own: of(own), streams, recovery },
          async ({ id }) => {
            asked.push(id);
            if (slow[id]) await new Promise((resolve) => setTimeout(resolve, slow[id]));
            return answers[id] ?? null;
          },
          (trouble) => said.push(trouble),
          leaving.signal,
        ).then((found) => (scene.next = found && found.id));
        return vi.advanceTimersByTimeAsync(0);
      },
    };
    return scene;
  }

  it('stays with a source that is gone, says so, and opens the same stream when it is back', async () => {
    const scene = film(['a1', 'a2', 'a3']);
    Object.assign(scene.answers, { a1: gone, a2: gone, a3: gone });
    await scene.fail();
    expect(scene.said).toEqual(['network']);
    // Each of its streams was asked once; from here on only the one that played.
    expect(scene.asked.splice(0).sort()).toEqual(['a1', 'a2', 'a3']);
    await vi.advanceTimersByTimeAsync(LOOK_AFTER_MS[0]!);
    expect([scene.asked, scene.next]).toEqual([['a1'], undefined]);

    scene.answers.a1 = null;
    await vi.advanceTimersByTimeAsync(LOOK_AFTER_MS[1]!);
    expect([scene.asked, scene.next, scene.said]).toEqual([['a1', 'a1'], 'a1', ['network']]);
    // The stream had not failed, its source had: it has its retry back.
    expect(scene.recovery.hasFailed('a1')).toBe(false);
  });

  it('leaves a source that stays away to the viewer after a while', async () => {
    const scene = film(['a1']);
    scene.answers.a1 = gone;
    await scene.fail();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(scene.next).toBeNull();
    expect(scene.asked).toHaveLength(1 + LOOK_AFTER_MS.length);
  });

  it('takes another stream of the source when this one is broken', async () => {
    const scene = film(['a1', 'a2', 'a3']);
    Object.assign(scene.answers, { a1: gone, a2: gone });
    await scene.fail();
    expect([scene.next, scene.said]).toEqual(['a3', []]);
  });

  it('takes another source without waiting for the one that is gone, and asks it for one stream', async () => {
    const scene = film(['a1', 'a2', 'b1', 'b2'], { slow: { a1: 8000, a2: 8000 } });
    Object.assign(scene.answers, { a1: gone, a2: gone });
    await scene.fail();
    expect([scene.next, scene.said]).toEqual(['b1', []]);
    expect(scene.asked).not.toContain('b2');
  });

  it('does not ask on for a source that takes long to refuse', async () => {
    const scene = film(['a1', 'a2', 'a3'], { slow: { a2: PATIENCE_MS } });
    Object.assign(scene.answers, { a1: gone, a2: gone });
    await scene.fail();
    await vi.advanceTimersByTimeAsync(PATIENCE_MS);
    expect([scene.asked, scene.said]).toEqual([['a1', 'a2'], ['network']]);
  });

  it('goes back to the viewer’s own stream from one that stood in for it', async () => {
    const scene = film(['a1', 'a2', 'b1'], { failing: 'b1', own: 'a1' });
    await scene.fail();
    expect(scene.next).toBe('a1');
  });

  it('looks after both, the viewer’s own and the one that stood in for it', async () => {
    const scene = film(['a1', 'b1'], { failing: 'b1', own: 'a1' });
    Object.assign(scene.answers, { a1: gone, b1: gone });
    await scene.fail();
    scene.answers.b1 = null;
    await vi.advanceTimersByTimeAsync(LOOK_AFTER_MS[0]!);
    expect(scene.next).toBe('b1');
  });

  it('does not come back by itself to a stream that arrives and cannot be played', async () => {
    const scene = film(['a1', 'a2'], { code: 'decode' });
    scene.recovery.retry('a2', 0);
    await scene.fail();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect([scene.next, scene.said, scene.asked]).toEqual([null, ['decode'], ['a1']]);
    expect(scene.recovery.hasFailed('a1')).toBe(true);
  });

  it('leaves the site’s check to the viewer', async () => {
    const scene = film(['a1', 'a2'], { code: 'unsupported' });
    Object.assign(scene.answers, { a1: check, a2: check });
    await scene.fail();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect([scene.next, scene.said, scene.asked.length]).toEqual([null, ['verify'], 2]);
  });

  it('is over as soon as the player goes on without it', async () => {
    const scene = film(['a1']);
    scene.answers.a1 = gone;
    await scene.fail();
    scene.leaving.abort();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect([scene.next, scene.asked]).toEqual([null, ['a1']]);
    // The looks not taken are there for the next time.
    expect(scene.recovery.nextLook(0)).toBe(LOOK_AFTER_MS[1]);
  });
});
