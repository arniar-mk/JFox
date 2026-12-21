import { describe, expect, it } from 'vitest';
import {
  compareCodes,
  contentIdOfKey,
  extractCodes,
  formatCode,
  groupByWork,
  parseCode,
  relateCodes,
  sameVariant,
  sameWork,
  variantFromEvidence,
  variantKey,
  workKey,
  type ParsedCode,
} from '../src/index';
import { answerOf, makePlainNegative, makeSample, randomLabel, randomNumber } from './support/corpus';
import { createRandom, toFullWidth } from './support/random';

/*
 * Properties checked over generated cases. Every case comes from a seeded
 * generator: a failure names its case number, and the same seed produces
 * the same case again.
 */

const SEED = 20261214;
const answer = (parsed: ParsedCode | null): string => (parsed ? `${parsed.key}|${variantKey(parsed.variant)}` : 'null');

/** Everything a reading promises about its own shape, whatever the text was. */
function checkShape(input: string, parsed: ParsedCode, where: string): void {
  expect(parsed.code !== null || parsed.contentId !== null, where).toBe(true);
  if (parsed.code) {
    expect(parsed.key, where).toBe(parsed.code.key);
    expect(parsed.key, where).toMatch(/^[0-9A-Z]{1,20}-\d{3,}$/);
    expect(parsed.code.key, where).toBe(formatCode(parsed.code));
    expect(Number.isInteger(parsed.code.number) && parsed.code.number >= 0, where).toBe(true);
  } else {
    expect(parsed.key, where).toMatch(/^cid:(?:[a-z]_)?\d{1,4}[a-z]{2,8}\d{3,7}$/);
    expect(contentIdOfKey(parsed.key), where).toBe(parsed.contentId!.value);
  }
  expect(parsed.confidence, where).toBeGreaterThanOrEqual(0.01);
  expect(parsed.confidence, where).toBeLessThanOrEqual(0.99);
  expect(parsed.guesses, where).not.toContain(parsed.key);
  expect(variantFromEvidence(parsed.evidence), where).toEqual(parsed.variant);
  expect(new Set(parsed.notes).size, where).toBe(parsed.notes.length);

  const { span } = parsed;
  expect(span.start >= 0 && span.end > span.start && span.end <= input.length, where).toBe(true);
  for (const part of parsed.ignored) {
    expect(part.start >= 0 && part.end > part.start && part.end <= input.length, where).toBe(true);
    expect(input.slice(part.start, part.end), where).toBe(part.text);
  }
  for (const item of parsed.evidence) {
    expect(item.start >= 0 && item.end > item.start && item.end <= input.length, where).toBe(true);
    if (item.flag === 'part') expect(Number.isInteger(item.part) && item.part! >= 1, where).toBe(true);
  }
  // Nothing is reported twice: pieces may coincide (two flags on "UC"), never overlap.
  // The one exception is VR read from the label, which lies inside the code.
  const outside = parsed.evidence.filter((item) => !(item.start >= span.start && item.end <= span.end));
  expect(parsed.evidence.length - outside.length, where).toBe(
    parsed.notes.includes('vr-from-label') ? 1 : outside.length === parsed.evidence.length ? 0 : 1,
  );
  const pieces = [...parsed.ignored, ...outside, span].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < pieces.length; i++) {
    const [previous, piece] = [pieces[i - 1]!, pieces[i]!];
    const same = previous.start === piece.start && previous.end === piece.end;
    expect(same || piece.start >= previous.end, `${where}: ${JSON.stringify([previous, piece])}`).toBe(true);
  }
  expect(
    parsed.ignored.every((part, i) => i === 0 || part.start >= parsed.ignored[i - 1]!.start),
    where,
  ).toBe(true);
}

describe('generated file names', () => {
  it('are read as the code and the variant they were made from', () => {
    const r = createRandom(SEED);
    const wrong: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const sample = makeSample(r);
      const parsed = parseCode(sample.text);
      if (answer(parsed) !== answerOf(sample))
        wrong.push(`#${i} ${sample.text} → ${answer(parsed)}, wanted ${answerOf(sample)}`);
      else checkShape(sample.text, parsed!, `#${i} ${sample.text}`);
    }
    expect(wrong.slice(0, 40)).toEqual([]);
  });

  it('keep a content ID written beside the code, and only then', () => {
    const r = createRandom(SEED + 1);
    let withContentId = 0;
    for (let i = 0; i < 4000; i++) {
      const sample = makeSample(r);
      const parsed = parseCode(sample.text)!;
      expect(parsed.contentId?.value ?? null, `#${i} ${sample.text}`).toBe(sample.contentId);
      if (sample.contentId) withContentId++;
    }
    expect(withContentId).toBeGreaterThan(100);
  });

  it('read the same in full-width, upper case and lower case', () => {
    const r = createRandom(SEED + 2);
    for (let i = 0; i < 1500; i++) {
      const sample = makeSample(r);
      const expected = answer(parseCode(sample.text));
      for (const text of [toFullWidth(sample.text), sample.text.toUpperCase(), sample.text.toLowerCase()]) {
        // A path is only a path in ASCII; the property is about the name.
        if (text !== sample.text && /[\\/~]/.test(sample.text)) continue;
        expect(answer(parseCode(text, { minConfidence: 0 })), `#${i} ${text}`).toBe(expected);
      }
    }
  });

  it('read the same with spaces around them', () => {
    const r = createRandom(SEED + 3);
    for (let i = 0; i < 500; i++) {
      const sample = makeSample(r);
      const parsed = parseCode(sample.text)!;
      const padded = parseCode(`  ${sample.text}\t\n`)!;
      expect(answer(padded), `#${i}`).toBe(answer(parsed));
      expect(padded.confidence, `#${i} ${sample.text}`).toBe(parsed.confidence);
      expect(padded.span, `#${i}`).toEqual({ start: parsed.span.start + 2, end: parsed.span.end + 2 });
    }
  });

  it('are never read from a name that holds no code', () => {
    const r = createRandom(SEED + 4);
    for (let i = 0; i < 3000; i++) {
      const name = makePlainNegative(r);
      expect(parseCode(name), `#${i} ${name}`).toBeNull();
      expect(extractCodes(name), `#${i} ${name}`).toEqual([]);
    }
  });
});

describe('canonical keys', () => {
  it('read back as themselves, with full confidence and nothing else', () => {
    const r = createRandom(SEED + 5);
    let years = 0;
    for (let i = 0; i < 2000; i++) {
      const number = randomNumber(r);
      const key = formatCode({ label: randomLabel(r), number });
      const parsed = parseCode(key)!;
      expect(parsed.key, key).toBe(key);
      // A number that reads as a year is the one shape of these that is never sure.
      const year = number >= 1950 && number <= 2099;
      if (year) years++;
      expect(parsed.confidence, key).toBe(year ? 0.7 : 0.99);
      const shapes = parsed.notes.filter((note) => ['year-like-number', 'long-number', 'long-label'].includes(note));
      expect(shapes, key).toEqual(year ? ['year-like-number'] : []);
      expect(parsed.ignored, key).toEqual([]);
      expect(parsed.span, key).toEqual({ start: 0, end: key.length });
      expect(parseCode(parsed.key)!.key, key).toBe(key);
      expect(workKey(key), key).toBe(key);
    }
    expect(years).toBeGreaterThan(0);
  });

  it('do not depend on case, separator, padding or width', () => {
    const r = createRandom(SEED + 6);
    for (let i = 0; i < 1000; i++) {
      const label = randomLabel(r);
      const number = randomNumber(r);
      const key = formatCode({ label, number });
      const digits = String(number).padStart(3, '0');
      const writings = [
        `${label.toLowerCase()}-${digits}`,
        `${label}${digits}`,
        `${label.toLowerCase()}${digits}`,
        `${label}_${digits}`,
        `${label} ${digits}`,
        `${label}-${String(number).padStart(5, '0')}`,
        toFullWidth(`${label}-${digits}`),
        ` ${label} - ${digits} `,
      ];
      for (const writing of writings) expect(parseCode(writing)?.key, `${writing} (${key})`).toBe(key);
    }
  });

  it('are different for different labels or numbers', () => {
    const r = createRandom(SEED + 7);
    for (let i = 0; i < 1000; i++) {
      const a = { label: randomLabel(r), number: randomNumber(r) };
      const b = { label: randomLabel(r), number: randomNumber(r) };
      const same = a.label === b.label && a.number === b.number;
      expect(formatCode(a) === formatCode(b), `${formatCode(a)} ${formatCode(b)}`).toBe(same);
      expect(sameWork(formatCode(a), formatCode(b))).toBe(same);
    }
  });

  it('of content IDs read back as themselves and never as a code', () => {
    const r = createRandom(SEED + 8);
    for (let i = 0; i < 1000; i++) {
      const label = randomLabel(r);
      const number = r.int(1, 99999);
      const prefix = r.chance(0.2) ? `h_${r.int(100, 9999)}` : String(r.int(1, 9999));
      const value = `${prefix}${label.toLowerCase()}${String(number).padStart(5, '0')}`;
      const parsed = parseCode(value)!;
      expect(parsed.key, value).toBe(`cid:${value}`);
      expect(parsed.code, value).toBeNull();
      expect(parsed.contentId, value).toEqual({ value, prefix, label, number });
      expect(parsed.guesses[0], value).toBe(formatCode({ label, number }));
      expect(sameWork(value, formatCode({ label, number })), value).toBe(false);
      expect(relateCodes(value, formatCode({ label, number })), value).toBe('possibly-same');
      expect(workKey(value, { links: new Map([[value, 'JFX-204']]) }), value).toBe('JFX-204');
    }
  });
});

describe('extraction from generated text', () => {
  it('finds exactly the codes that were written into it, in order', () => {
    const r = createRandom(SEED + 9);
    const fillers = ['，', '。另见 ', ' 和 ', '；旧的 ', '\n', '（已下架）、', ' / ', '：'];
    for (let i = 0; i < 400; i++) {
      const keys: string[] = [];
      const writings: string[] = [];
      let text = r.pick(['', '本周新到：', '目录 ']);
      for (let k = r.int(0, 6); k > 0; k--) {
        const label = randomLabel(r);
        const number = r.int(1, 999);
        const digits = String(number).padStart(3, '0');
        const writing = r.pick([
          `${label}-${digits}`,
          `${label.toLowerCase()}-${digits}`,
          `${label}${digits}`,
          `${label}_${digits}`,
        ]);
        keys.push(formatCode({ label, number }));
        writings.push(writing);
        text += writing + r.pick(fillers);
      }
      const found = extractCodes(text);
      expect(
        found.map((f) => f.key),
        `#${i} ${text}`,
      ).toEqual(keys);
      expect(
        found.map((f) => text.slice(f.span.start, f.span.end)),
        `#${i} ${text}`,
      ).toEqual(writings);
      for (const f of found) checkShape(text, f, `#${i} ${text}`);
    }
  });
});

describe('arbitrary text', () => {
  const ALPHABETS = [
    'abcxyzJFXKTR0123456789',
    ' -_.@[]()【】《》/\\',
    'ＪＦＸｊｆｘ０１２３４－＿　',
    '中文字幕流出無碼前編後編リマスターかなカナ',
    '​­﻿　—ー①𐀀́‮',
  ];
  const FRAGMENTS = [
    'JFX-204',
    'jfx204',
    '118jfx00204',
    'h_1234',
    '-C',
    'cd2',
    '4K',
    '.mp4',
    '.com@',
    'www.',
    '[',
    ']',
    '1080p',
    ' ',
    '-',
    '_',
    'C',
    'A',
    '204',
    'JFX',
  ];

  const garbage = (r: ReturnType<typeof createRandom>): string => {
    let out = '';
    for (let pieces = r.int(0, 12); pieces > 0; pieces--) {
      out += r.chance(0.45) ? r.pick(FRAGMENTS) : r.string(r.pick(ALPHABETS), r.int(1, 5));
    }
    return out;
  };

  it('never throws and never returns a malformed reading', () => {
    const r = createRandom(SEED + 10);
    let read = 0;
    for (let i = 0; i < 6000; i++) {
      const input = garbage(r);
      const where = `#${i} ${JSON.stringify(input)}`;
      const parsed = parseCode(input, { minConfidence: 0 });
      if (parsed) {
        read++;
        checkShape(input, parsed, where);
      }
      const found = extractCodes(input, { minConfidence: 0 });
      for (let k = 0; k < found.length; k++) {
        checkShape(input, found[k]!, where);
        if (k > 0) expect(found[k]!.span.start, where).toBeGreaterThanOrEqual(found[k - 1]!.span.end);
      }
      // What parseCode chose is among what extractCodes can see, unless a folder or an extension was set aside.
      if (parsed && !/[\\/]/.test(input)) expect(found.length, where).toBeGreaterThan(0);
    }
    expect(read).toBeGreaterThan(1500);
  });

  it('gives the same answer every time', () => {
    const r = createRandom(SEED + 11);
    for (let i = 0; i < 1000; i++) {
      const input = garbage(r);
      expect(parseCode(input, { minConfidence: 0 })).toEqual(parseCode(input, { minConfidence: 0 }));
    }
  });

  it('returns nothing below the threshold and the same reading above it', () => {
    const r = createRandom(SEED + 12);
    for (let i = 0; i < 2000; i++) {
      const input = garbage(r);
      const all = parseCode(input, { minConfidence: 0 });
      const some = parseCode(input);
      if (all && all.confidence >= 0.5) expect(some, JSON.stringify(input)).toEqual(all);
      else expect(some, JSON.stringify(input)).toBeNull();
    }
  });

  it('copes with known labels made of anything', () => {
    const r = createRandom(SEED + 13);
    for (let i = 0; i < 300; i++) {
      const labels = Array.from({ length: r.int(0, 6) }, () => garbage(r).slice(0, 12));
      const input = garbage(r);
      const parsed = parseCode(input, { labels, minConfidence: 0 });
      if (parsed) checkShape(input, parsed, `#${i} ${JSON.stringify([labels, input])}`);
    }
  });
});

describe('equality and grouping over generated sets', () => {
  const pool = (r: ReturnType<typeof createRandom>, size: number): string[] => {
    const labels = [randomLabel(r), randomLabel(r), randomLabel(r)];
    return Array.from({ length: size }, () => {
      const sample = makeSample(r);
      // Few different works, so that the same one comes up in several variants.
      const key = formatCode({ label: r.pick(labels), number: r.int(1, 3) });
      return r.chance(0.85)
        ? sample.text.replace(/[A-Za-zＡ-Ｚａ-ｚ]{2,6}( ?[-_－ー] ?)?[0-9０-９]{3,5}/, key)
        : makePlainNegative(r);
    });
  };

  it('sameWork is an equivalence and sameVariant refines it', () => {
    const r = createRandom(SEED + 14);
    for (let round = 0; round < 30; round++) {
      const items = pool(r, 12);
      for (const a of items) {
        const hasCode = workKey(a) !== null;
        expect(sameWork(a, a), a).toBe(hasCode);
        for (const b of items) {
          expect(sameWork(a, b)).toBe(sameWork(b, a));
          if (sameVariant(a, b)) expect(sameWork(a, b)).toBe(true);
          expect(relateCodes(a, b) === 'same-variant').toBe(sameVariant(a, b));
          for (const c of items) {
            if (sameWork(a, b) && sameWork(b, c)) expect(sameWork(a, c), `${a} | ${b} | ${c}`).toBe(true);
          }
        }
      }
    }
  });

  it('groupByWork loses nothing, repeats nothing and groups by key', () => {
    const r = createRandom(SEED + 15);
    for (let round = 0; round < 100; round++) {
      const items = pool(r, r.int(0, 25));
      const { groups, unrecognised } = groupByWork(items);
      const all = [...groups.flatMap((g) => g.members.map((m) => m.item)), ...unrecognised];
      expect([...all].sort(), `round ${round}`).toEqual([...items].sort());
      expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
      for (const group of groups) {
        expect(group.members.length).toBeGreaterThan(0);
        for (const member of group.members) {
          expect(workKey(member.parsed), member.item as string).toBe(group.key);
          expect(member.variant).toBe(variantKey(member.parsed.variant));
        }
      }
      for (const item of unrecognised) expect(parseCode(item as string), item as string).toBeNull();
      // Grouping again what was grouped changes nothing.
      const again = groupByWork(groups.flatMap((g) => g.members.map((m) => m.item)));
      expect(again.groups.map((g) => [g.key, g.members.length])).toEqual(groups.map((g) => [g.key, g.members.length]));
    }
  });

  it('compareCodes is a consistent order', () => {
    const r = createRandom(SEED + 16);
    const sign = (value: number): number => Math.sign(value);
    for (let round = 0; round < 30; round++) {
      const items = pool(r, 10);
      for (const a of items) {
        for (const b of items) {
          expect(sign(compareCodes(a, b)) + sign(compareCodes(b, a)), `${a} | ${b}`).toBe(0);
          for (const c of items) {
            if (compareCodes(a, b) <= 0 && compareCodes(b, c) <= 0)
              expect(compareCodes(a, c), `${a} | ${b} | ${c}`).toBeLessThanOrEqual(0);
          }
        }
      }
      const sorted = [...items].sort((a, b) => compareCodes(a, b));
      for (let i = 1; i < sorted.length; i++) expect(compareCodes(sorted[i - 1]!, sorted[i]!)).toBeLessThanOrEqual(0);
    }
  });
});
