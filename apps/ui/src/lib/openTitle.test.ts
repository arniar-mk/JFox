import { describe, expect, it } from 'vitest';
import { flightAt, type Box } from './openTitle';

describe('flightAt', () => {
  const card: Box = { left: 276, top: 800, width: 266, height: 150 };
  const head: Box = { left: 276, top: 145, width: 338, height: 190 };

  it('starts on the card and lands on the head of the page', () => {
    expect(flightAt(card, head, 0)).toEqual(card);
    expect(flightAt(card, head, 1)).toEqual(head);
  });

  it('is past the middle halfway through: quick off, slow to land', () => {
    const { top, width } = flightAt(card, head, 0.5);
    expect(top).toBeLessThan((card.top + head.top) / 2);
    expect(top).toBeGreaterThan(head.top);
    expect(width).toBeGreaterThan((card.width + head.width) / 2);
  });

  it('never leaves the way between the two', () => {
    expect(flightAt(card, head, -1)).toEqual(card);
    expect(flightAt(card, head, 3)).toEqual(head);
  });
});
