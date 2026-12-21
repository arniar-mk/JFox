import { describe, expect, it } from 'vitest';
import { RecoveryBudget, RESTORE_AFTER_MS, RETRIES } from './recovery';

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
