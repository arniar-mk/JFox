import type { CoverPalette } from '../data/types';
import { createRandom, hashString } from './random';

/**
 * One soft light of a generated cover. Radii and position are percentages of
 * the frame's own sides, so a composition is written for one shape of frame:
 * the same numbers in a frame of another shape would stretch every light.
 */
interface Light {
  /** Which palette colour it has. */
  readonly colour: 0 | 1 | 2;
  /** 0..1: how much of the colour. Default 1. */
  readonly strength?: number;
  readonly at: readonly [rx: number, ry: number, x: number, y: number];
  /** How far each of the four numbers may move per title. */
  readonly drift: readonly [rx: number, ry: number, x: number, y: number];
  /** Where the light has faded out, %. */
  readonly fade: number;
}
/** Top layer first. */
type Composition = readonly Light[];

/*
 * Portrait (a cover, 2:3). Large lights centred near the edges, so the frame
 * crops every one of them: a whole disc inside the frame reads as a lamp, a
 * cropped one as something out of focus that continues past the picture.
 * Three arrangements, so that a row of covers is not one layout in ten
 * colours: light from above, light from the side, and a subject off the
 * middle made of two lights that blur into one upright mass.
 */
const PORTRAIT: readonly Composition[] = [
  [
    { colour: 0, at: [100, 58, 20, 22], drift: [8, 5, 8, 6], fade: 76 },
    { colour: 1, at: [86, 46, 92, 60], drift: [8, 5, 6, 8], fade: 72 },
    { colour: 2, at: [120, 40, 34, 100], drift: [10, 4, 10, 2], fade: 70 },
  ],
  [
    { colour: 0, at: [106, 58, 16, 46], drift: [8, 5, 6, 8], fade: 78 },
    { colour: 1, at: [88, 44, 86, 10], drift: [8, 5, 8, 5], fade: 72 },
    { colour: 2, at: [116, 40, 70, 100], drift: [10, 4, 10, 2], fade: 70 },
  ],
  [
    { colour: 0, at: [70, 40, 40, 36], drift: [6, 4, 6, 5], fade: 76 },
    { colour: 0, strength: 0.6, at: [84, 44, 60, 62], drift: [8, 5, 6, 5], fade: 72 },
    { colour: 1, at: [90, 42, 96, 14], drift: [8, 5, 5, 5], fade: 72 },
    { colour: 2, at: [120, 36, 20, 100], drift: [10, 4, 10, 2], fade: 70 },
  ],
];

/** Landscape (a still from the video, 16:9; the page backdrop): two lights side by side over a pool. */
const LANDSCAPE: Composition = [
  { colour: 0, at: [62, 82, 22, 30], drift: [8, 10, 7, 8], fade: 70 },
  { colour: 1, at: [56, 72, 80, 22], drift: [8, 10, 7, 8], fade: 72 },
  { colour: 2, at: [74, 72, 62, 92], drift: [8, 8, 10, 5], fade: 70 },
];

function compose(palette: CoverPalette, composition: Composition, random: (() => number) | null, flip: boolean) {
  const place = (base: number, spread: number) => (random ? Math.round(base + (random() - 0.5) * 2 * spread) : base);
  const layers = composition.map((light) => {
    // Drawn in a fixed order, so a seed always gives the same cover.
    const rx = place(light.at[0], light.drift[0]);
    const ry = place(light.at[1], light.drift[1]);
    const x = place(light.at[2], light.drift[2]);
    const y = place(light.at[3], light.drift[3]);
    const strength = light.strength ?? 1;
    const base = palette[light.colour];
    const colour = strength < 1 ? `color-mix(in srgb, ${base} ${Math.round(strength * 100)}%, transparent)` : base;
    return `radial-gradient(${rx}% ${ry}% at ${flip ? 100 - x : x}% ${y}%, ${colour} 0%, transparent ${light.fade}%)`;
  });
  return [...layers, palette[3]].join(', ');
}

/**
 * The generated cover: soft light sources over a base colour, read as an
 * out-of-focus photograph. `aspect` is the frame's width over its height and
 * picks the composition (portrait below 1). The lights shift a little per
 * title (by seed), and some titles are mirrored, so that a row of covers does
 * not repeat one layout.
 */
export function coverBackground(palette: CoverPalette, seed = '', aspect = 2 / 3): string {
  const random = createRandom(hashString(seed) || 1);
  // Decided before the lights are placed: the same title is mirrored, or not, in every shape of frame.
  const flip = seed !== '' && random() < 0.4;
  const pick = random();
  const composition = aspect < 1 ? PORTRAIT[Math.floor(pick * PORTRAIT.length)]! : LANDSCAPE;
  return compose(palette, composition, random, flip);
}

/** Brightest a backdrop light may be (relative luminance): text over the head of a page keeps its contrast. */
export const BACKDROP_MAX_LUMINANCE = 0.26;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/**
 * A `#rrggbb` colour no brighter than `max` (relative luminance): a paler
 * one is darkened, hue and saturation kept. Anything else is returned as it is.
 */
export function capLuminance(colour: string, max: number): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  if (!match) return colour;
  const linear = match.slice(1, 4).map((hex) => toLinear(Number.parseInt(hex, 16) / 255));
  const luminance = 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  if (luminance <= max) return colour;
  const scale = max / luminance;
  return `#${linear
    .map((v) =>
      Math.round(toSrgb(v * scale) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/**
 * The composition used for the page backdrop: the landscape lights,
 * unshifted and wide, from colours capped at `BACKDROP_MAX_LUMINANCE`, so a
 * pale cover does not light up the head of the page.
 */
export function backdropBackground(palette: CoverPalette): string {
  const capped = palette.map((colour) => capLuminance(colour, BACKDROP_MAX_LUMINANCE)) as unknown as CoverPalette;
  return compose(capped, LANDSCAPE, null, false);
}

/**
 * A palette for a title that has no cover art at all: the same three lights,
 * nearly drained of colour and kept dim, varied a little by id. It reads as
 * "no picture yet", not as a failed load, and a row of such titles is not a
 * row of identical slabs.
 */
export function quietPalette(seed: string): CoverPalette {
  const random = createRandom(hashString(seed) || 1);
  const hue = Math.round(random() * 360);
  const light = (lightness: number, turn: number) =>
    `hsl(${(hue + turn) % 360} ${5 + Math.round(random() * 5)}% ${lightness + Math.round(random() * 4)}%)`;
  return [light(34, 0), light(26, 40), light(20, 320), '#17181b'];
}

export const IMAGE_RETRY_DELAYS_MS: readonly number[] = [600, 1800];

export function canRetryImageUrl(url: string): boolean {
  return url.startsWith('/') || /^https?:\/\//i.test(url);
}

export function imageRetryUrl(url: string, attempt: number): string {
  if (attempt <= 0 || !canRetryImageUrl(url)) return url;
  const hashAt = url.indexOf('#');
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const hash = hashAt >= 0 ? url.slice(hashAt) : '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}attempt=${attempt}${hash}`;
}
