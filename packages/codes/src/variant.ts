import type { Cut, Variant, VariantEvidence } from './types';

/** The plain release: whole, standard cut, no subtitles of its own. */
export const PLAIN_VARIANT: Variant = Object.freeze({
  subtitled: false,
  cut: 'standard',
  uhd: false,
  vr: false,
  part: null,
  reissue: false,
});

/** A variant from the fields that differ from the plain release. */
export function makeVariant(fields: Partial<Variant> = {}): Variant {
  const part = fields.part;
  return {
    subtitled: fields.subtitled === true,
    cut: fields.cut === 'uncut' || fields.cut === 'leaked' ? fields.cut : 'standard',
    uhd: fields.uhd === true,
    vr: fields.vr === true,
    part: typeof part === 'number' && Number.isInteger(part) && part >= 1 ? part : null,
    reissue: fields.reissue === true,
  };
}

/**
 * Reads a variant off its evidence. `leaked` wins over `uncut`; of several
 * part numbers the first in the list is kept, so the caller puts the one
 * written right after the code first.
 */
export function variantFromEvidence(evidence: readonly VariantEvidence[]): Variant {
  let cut: Cut = 'standard';
  let subtitled = false;
  let uhd = false;
  let vr = false;
  let reissue = false;
  let part: number | null = null;
  for (const item of evidence) {
    if (item.flag === 'leaked') cut = 'leaked';
    else if (item.flag === 'uncut') cut = cut === 'leaked' ? cut : 'uncut';
    else if (item.flag === 'subtitled') subtitled = true;
    else if (item.flag === 'uhd') uhd = true;
    else if (item.flag === 'vr') vr = true;
    else if (item.flag === 'reissue') reissue = true;
    else if (item.flag === 'part' && part === null && item.part !== undefined) part = item.part;
  }
  return { subtitled, cut, uhd, vr, part, reissue };
}

/**
 * A stable name for a variant, empty for the plain release: the fields that
 * are set, in a fixed order, joined by `+`. `uncut+sub+uhd+cd2`. Two
 * variants are the same when their keys are equal.
 */
export function variantKey(variant: Variant): string {
  const parts: string[] = [];
  if (variant.cut !== 'standard') parts.push(variant.cut);
  if (variant.subtitled) parts.push('sub');
  if (variant.uhd) parts.push('uhd');
  if (variant.vr) parts.push('vr');
  if (variant.reissue) parts.push('re');
  if (variant.part !== null) parts.push(`cd${variant.part}`);
  return parts.join('+');
}

/** True when nothing sets the variant apart from the plain release. */
export function isPlainVariant(variant: Variant): boolean {
  return variantKey(variant) === '';
}

const CUT_ORDER: Readonly<Record<Cut, number>> = { standard: 0, uncut: 1, leaked: 2 };

/**
 * Orders variants of one work: the plain release first, parts in order
 * within each edition.
 */
export function compareVariants(a: Variant, b: Variant): number {
  return (
    CUT_ORDER[a.cut] - CUT_ORDER[b.cut] ||
    Number(a.subtitled) - Number(b.subtitled) ||
    Number(a.uhd) - Number(b.uhd) ||
    Number(a.vr) - Number(b.vr) ||
    Number(a.reissue) - Number(b.reissue) ||
    (a.part ?? 0) - (b.part ?? 0)
  );
}
