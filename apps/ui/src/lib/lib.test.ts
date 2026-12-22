import { describe, expect, it } from 'vitest';
import { backdropBackground, capLuminance, coverBackground } from './cover';
import { cx } from './cx';
import { createRandom, hashString } from './random';
import { firstOfEach } from './unique';

describe('cx', () => {
  it('joins truthy class names', () => {
    expect(cx('a', false, null, undefined, '', 'b')).toBe('a b');
    expect(cx()).toBe('');
  });
});

describe('firstOfEach', () => {
  it('keeps the first item of each key where it is', () => {
    expect(firstOfEach(['a1', 'b1', 'a2', 'c1', 'b2'], (item) => item[0]!)).toEqual(['a1', 'b1', 'c1']);
  });

  it('is the list itself when nothing is there twice', () => {
    const items = ['a1', 'b1'];
    expect(firstOfEach(items, (item) => item)).toBe(items);
  });
});

describe('createRandom and hashString', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = createRandom(42);
    const b = createRandom(42);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
    expect(createRandom(43)()).not.toBe(first[0]);
  });

  it('hashes strings to stable unsigned integers', () => {
    expect(hashString('JFX-204')).toBe(hashString('JFX-204'));
    expect(hashString('JFX-204')).not.toBe(hashString('JFX-209'));
    expect(hashString('')).toBeGreaterThanOrEqual(0);
  });
});

describe('cover backgrounds', () => {
  const palette = ['#c9a98f', '#44566e', '#1b2430', '#2b2f38'] as const;
  /** `[rx, ry, x, y]` of every light in a generated background. */
  const lights = (css: string) =>
    [...css.matchAll(/radial-gradient\((\d+)% (\d+)% at (\d+)% (\d+)%/g)].map((m) => m.slice(1, 5).map(Number));

  it('layers at least three lights over the base colour', () => {
    for (const seed of ['JFX-204', 'JFX-209', 'JFX-231', 'JFX-117', 'JFX-162', 'ani-yoru-no-eki']) {
      const css = coverBackground(palette, seed);
      expect(css.match(/radial-gradient/g)!.length, seed).toBeGreaterThanOrEqual(3);
      expect(css.endsWith('#2b2f38')).toBe(true);
      for (const colour of palette) expect(css, seed).toContain(colour);
    }
    expect(coverBackground(palette, 'JFX-204', 16 / 9).match(/radial-gradient/g)).toHaveLength(3);
  });

  it('is stable per seed and differs between seeds', () => {
    expect(coverBackground(palette, 'JFX-204')).toBe(coverBackground(palette, 'JFX-204'));
    expect(coverBackground(palette, 'JFX-204')).not.toBe(coverBackground(palette, 'JFX-209'));
  });

  it('composes for the shape of the frame: a poster by default, a still when wide', () => {
    const poster = coverBackground(palette, 'JFX-204');
    expect(coverBackground(palette, 'JFX-204', 2 / 3)).toBe(poster);
    const still = coverBackground(palette, 'JFX-204', 16 / 9);
    expect(still).not.toBe(poster);
    // In a 2:3 frame a light as tall, in percent, as it is wide would be stretched upwards.
    for (const seed of ['JFX-204', 'JFX-209', 'JFX-231', 'JFX-117', 'JFX-162', 'ani-yoru-no-eki']) {
      for (const [rx, ry] of lights(coverBackground(palette, seed, 2 / 3))) expect(ry!, seed).toBeLessThan(rx!);
    }
  });

  it('does not lay every poster out the same way', () => {
    const seeds = ['JFX-204', 'JFX-188', 'JFX-231', 'JFX-117', 'JFX-240', 'JFX-162', 'JFX-209', 'JFX-175'];
    // Told apart by where the first light sits, to the nearest third of the height.
    const layouts = new Set(seeds.map((seed) => Math.floor(lights(coverBackground(palette, seed))[0]![3]! / 34)));
    expect(layouts.size).toBeGreaterThan(1);
  });

  it('mirrors a title the same way in every shape', () => {
    for (const seed of ['JFX-204', 'JFX-209', 'JFX-231', 'JFX-117', 'JFX-162']) {
      const mirrored = (aspect: number) => lights(coverBackground(palette, seed, aspect))[1]![2]! < 50;
      expect(mirrored(2 / 3), seed).toBe(mirrored(16 / 9));
    }
  });

  it('keeps the backdrop composition fixed', () => {
    expect(backdropBackground(palette)).toContain('at 22% 30%');
    expect(backdropBackground(palette)).toBe(backdropBackground(palette));
  });
});

describe('capLuminance', () => {
  it('darkens a pale colour to the cap and leaves a dark one alone', () => {
    expect(capLuminance('#2b2f38', 0.3)).toBe('#2b2f38');
    const capped = capLuminance('#e6ebef', 0.3);
    expect(capped).not.toBe('#e6ebef');
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(capped.slice(i, i + 2), 16));
    expect(Math.max(r!, g!, b!)).toBeLessThan(160);
    expect(capLuminance('hsl(20 5% 30%)', 0.3)).toBe('hsl(20 5% 30%)');
  });
});
