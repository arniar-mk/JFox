import { describe, expect, it } from 'vitest';
import { KeptValues } from './kept';

describe('what a screen keeps for Back', () => {
  it('finds a value again by its history entry and name', () => {
    const values = new KeptValues();
    values.of('a', 'pages', () => 1).set(3);
    expect(values.of('a', 'pages', () => 1).get()).toBe(3);
    expect(values.of('b', 'pages', () => 1).get()).toBe(1);
    expect(values.of('a', 'other', () => 1).get()).toBe(1);
  });

  it('takes in an answer that arrives after the screen was left', () => {
    const values = new KeptValues();
    const kept = values.of<readonly string[]>('a', 'list', () => []);
    let told = 0;
    kept.subscribe(() => (told += 1))();
    kept.set((list) => [...list, 'late']);
    expect(told).toBe(0);
    expect(values.of<readonly string[]>('a', 'list', () => []).get()).toEqual(['late']);
  });

  it('tells its listeners of a change only', () => {
    const kept = new KeptValues().of('a', 'n', () => 1);
    let told = 0;
    kept.subscribe(() => (told += 1));
    kept.set(1);
    kept.set(2);
    expect(told).toBe(1);
  });

  it('drops the values not used for longest', () => {
    const values = new KeptValues(2);
    values.of('a', 'n', () => 0).set(1);
    values.of('b', 'n', () => 0).set(2);
    values.of('a', 'n', () => 0);
    values.of('c', 'n', () => 0);
    expect(values.of('a', 'n', () => 0).get()).toBe(1);
    expect(values.of('b', 'n', () => 0).get()).toBe(0);
  });
});
