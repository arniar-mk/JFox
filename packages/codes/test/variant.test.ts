import { describe, expect, it } from 'vitest';
import {
  PLAIN_VARIANT,
  compareVariants,
  isPlainVariant,
  makeVariant,
  parseCode,
  variantFromEvidence,
  variantKey,
  type Variant,
  type VariantEvidence,
  type VariantFlag,
} from '../src/index';
import { PHRASE_RULES } from '../src/tables';

/** True when `variant` carries `flag` (with `part` for a part). */
const carries = (variant: Variant, flag: VariantFlag, part?: number): boolean =>
  ({
    subtitled: variant.subtitled,
    uncut: variant.cut === 'uncut',
    leaked: variant.cut === 'leaked',
    uhd: variant.uhd,
    vr: variant.vr,
    part: variant.part === part,
    reissue: variant.reissue,
  })[flag];

const variantOf = (input: string): Variant => {
  const result = parseCode(input);
  if (!result) throw new Error(`nothing read from "${input}"`);
  return result.variant;
};
const keyOf = (input: string): string => variantKey(variantOf(input));

describe('variant flags read from a name', () => {
  it('reads "subtitled"', () => {
    const inputs = [
      'JFX-204-C',
      'JFX-204ch',
      'JFX-204 中文字幕',
      'JFX-204 中字',
      'JFX-204 字幕版',
      'JFX-204 內嵌字幕',
      'JFX-204 双语字幕',
      'JFX-204 简中',
      'JFX-204 繁中',
      'JFX-204.chs',
      'JFX-204 CHT',
      'JFX-204 sub',
      'JFX-204 [Subbed]',
      'JFX-204 hardsub',
      '中文字幕 JFX-204',
      'JFX-204 字幕',
      'JFX-204 外挂字幕',
      'JFX-204 带字幕',
    ];
    for (const input of inputs) expect(keyOf(input), input).toBe('sub');
    for (const input of ['JFX-204 中文字幕版', 'JFX-204 中字版']) expect(parseCode(input)!.ignored, input).toEqual([]);
  });

  it('does not read "no subtitles" as subtitled', () => {
    for (const input of [
      'JFX-204 无字幕版',
      'JFX-204 無中字',
      'JFX-204 没中文字幕',
      'JFX-204 无中文字幕版',
      'JFX-204 无字幕',
      'JFX-204 subway',
    ]) {
      expect(keyOf(input), input).toBe('');
    }
    // The group that makes subtitles is named on files of every kind.
    for (const input of ['[字幕组] JFX-204', 'JFX-204 字幕組', 'JFX-204 字幕社出品']) {
      expect(keyOf(input), input).toBe('');
    }
    expect(keyOf('[字幕组] JFX-204 字幕')).toBe('sub');
  });

  it('reads the cut', () => {
    for (const input of [
      'KTR-101-U',
      'KTR-101 uncut',
      'KTR-101 Uncensored',
      'KTR-101 uncen',
      'KTR-101 無修正',
      'KTR-101 无码',
      'KTR-101 破解版',
    ]) {
      expect(variantOf(input).cut, input).toBe('uncut');
    }
    for (const input of [
      'KTR-101 leak',
      'KTR-101 LEAKED',
      'KTR-101 流出',
      'KTR-101 無碼流出',
      'KTR-101-U leak',
      'KTR-101 leak uncut',
    ]) {
      expect(variantOf(input).cut, input).toBe('leaked');
    }
    expect(variantOf('KTR-101').cut).toBe('standard');
    expect(variantOf('KTR-101 leaky pipes').cut).toBe('standard');
  });

  it('reads 4K and above', () => {
    for (const input of [
      'JFX-204 4K',
      'JFX-204-4k',
      'JFX-204 2160p',
      'JFX-204 UHD',
      'JFX-204 8K',
      'JFX-204 4320p',
      'JFX-204 ４Ｋ',
      'JFX-204_4K60fps',
    ]) {
      expect(keyOf(input), input).toBe('uhd');
    }
    for (const input of ['JFX-204 1440p', 'JFX-204 2K', 'JFX-204 14K', 'JFX-204 4Kids']) {
      expect(variantOf(input).uhd, input).toBe(false);
    }
  });

  it('reads VR from markers and from the label', () => {
    for (const input of ['JFX-204 VR', 'JFX-204 [VR180]', 'JFX-204 180 SBS', 'JFX-204 3DH', 'JFX-204 fisheye']) {
      expect(keyOf(input), input).toBe('vr');
    }
    const fromLabel = parseCode('JFXVR-012')!;
    expect(fromLabel.key).toBe('JFXVR-012');
    expect(fromLabel.variant.vr).toBe(true);
    expect(fromLabel.notes).toContain('vr-from-label');
    expect(fromLabel.evidence).toEqual([{ flag: 'vr', text: 'JFXVR', start: 0, end: 5 }]);
    expect(parseCode('JFXVR-012 VR')!.notes).not.toContain('vr-from-label');
    expect(keyOf('JFX-204 8KVR')).toBe('uhd+vr');
    expect(keyOf('JFX-204 VR 4K')).toBe('uhd+vr');
  });

  it('does not take a short label ending in VR, or VR inside a word, for the marker', () => {
    expect(variantOf('KVR-012').vr).toBe(false);
    expect(variantOf('JFX-204 vrooom').vr).toBe(false);
    expect(variantOf('JFXVRS-012').vr).toBe(false);
  });

  it('reads parts however they are counted', () => {
    const cases: Array<[string, number]> = [
      ['JFX-204-cd1', 1],
      ['JFX-204 CD2', 2],
      ['JFX-204cd3', 3],
      ['JFX-204.CD-4', 4],
      ['JFX-204 disc 2', 2],
      ['JFX-204 Disk2', 2],
      ['JFX-204.part2', 2],
      ['JFX-204 Part.3', 3],
      ['JFX-204-pt1', 1],
      ['JFX-204-A', 1],
      ['JFX-204B', 2],
      ['JFX-204-2', 2],
      ['JFX-204_1', 1],
      ['JFX-204-01', 1],
      ['JFX-204 - 2', 2],
      ['JFX-204 前編', 1],
      ['JFX-204 後編', 2],
      ['JFX-204 后篇', 2],
      ['JFX-204 上集', 1],
      ['JFX-204下部', 2],
      ['JFX-204上', 1],
      ['JFX-204 下', 2],
      ['JFX-204-下.mp4', 2],
      ['JFX-204 上 [1080p]', 1],
      ['JFX-204-CD12', 12],
    ];
    for (const [input, part] of cases) expect(variantOf(input).part, input).toBe(part);
  });

  it('does not read other numbers as parts', () => {
    for (const input of [
      'JFX-204 2',
      'JFX-204-0',
      'JFX-204-21',
      'JFX-204-204',
      'JFX-204 cd0',
      'JFX-204.2',
      'JFX-204 (2)',
      'JFX-204 2026',
      'JFX-204下载',
      'JFX-204 上线了',
      'JFX-204 雨夜 下',
    ]) {
      expect(variantOf(input).part, input).toBeNull();
    }
  });

  it('keeps the part written right after the code when a name states two', () => {
    const result = parseCode('CD1 JFX-204-B')!;
    expect(result.variant.part).toBe(2);
    expect(result.notes).toContain('conflicting-parts');
    expect(parseCode('JFX-204-A cd1')!.notes).not.toContain('conflicting-parts');
  });

  it('reads a re-release', () => {
    for (const input of [
      'ABC-123 re-release',
      'ABC-123 rerelease',
      'ABC-123 Reissue',
      'ABC-123 remaster',
      'ABC-123 Remastered',
      'ABC-123 リマスター',
      'ABC-123 ﾘﾏｽﾀｰ',
      'ABC-123 再販',
      'ABC-123 复刻',
      'ABC-123 重制版',
    ]) {
      expect(keyOf(input), input).toBe('re');
    }
  });

  it('reads a second or third edition as a re-release', () => {
    const inputs = [
      'ABC-123 2nd edition',
      'ABC-123 2nd Edition.mp4',
      'ABC-123.2nd.Edition.1080p.mkv',
      'ABC-123_2nd_edition',
      'ABC-123 second edition',
      'ABC-123 [Second Edition]',
      'ABC-123 3rd edition',
      'ABC-123 third edition',
      'ABC-123 第二版',
      'ABC-123 第２版',
      'ABC-123 第三版',
      'ABC-123 再版',
      'ABC-123 再発売',
      'ABC-123 复刻版',
      'ABC-123 復刻版',
    ];
    for (const input of inputs) {
      const result = parseCode(input)!;
      expect(result.key, input).toBe('ABC-123');
      expect(variantKey(result.variant), input).toBe('re');
      expect(
        result.ignored.filter((part) => part.reason === 'text'),
        input,
      ).toEqual([]);
    }
    expect(parseCode('ABC-123 2nd edition')!.evidence).toEqual([
      { flag: 'reissue', text: '2nd edition', start: 8, end: 19 },
    ]);
    for (const input of ['ABC-123 edition', 'ABC-123 special edition', 'ABC-123 2nd', 'ABC-123 出版', 'ABC-123 版']) {
      expect(keyOf(input), input).toBe('');
    }
  });

  it('reads every phrase of its table, on its own and in front of a code', () => {
    expect(PHRASE_RULES.length).toBeGreaterThan(50);
    for (const rule of PHRASE_RULES) {
      for (const input of [`JFX-204 ${rule.phrase}`, `【${rule.phrase}】JFX-204`]) {
        const result = parseCode(input)!;
        expect(result.key, input).toBe('JFX-204');
        if (rule.flag) {
          expect(carries(result.variant, rule.flag, rule.part), input).toBe(true);
          expect(
            result.evidence.map((e) => e.text),
            input,
          ).toEqual([rule.phrase]);
        } else {
          expect(
            result.ignored.map((part) => `${part.reason}:${part.text}`),
            input,
          ).toEqual([`${rule.reason}:${rule.phrase}`]);
        }
      }
    }
  });

  it('reads what is outside its tables as text', () => {
    for (const input of ["KTR-101 director's cut", 'KTR-101 special edition', 'KTR-101 4K60', 'KTR-101.zh.srt']) {
      const result = parseCode(input)!;
      expect(variantKey(result.variant), input).toBe('');
      expect(
        result.ignored.some((part) => part.reason === 'text'),
        input,
      ).toBe(true);
    }
  });

  it('never lets a flag change the key', () => {
    const inputs = [
      'JFX-204',
      'JFX-204-C',
      'JFX-204-UC',
      'JFX-204 leak',
      'JFX-204 4K',
      'JFX-204 VR',
      'JFX-204-cd2',
      'JFX-204 remastered',
      'JFX-204-A 4K 中文字幕 leak VR 再販',
    ];
    for (const input of inputs) expect(parseCode(input)!.key, input).toBe('JFX-204');
    expect(keyOf('JFX-204-A 4K 中文字幕 leak VR 再販')).toBe('leaked+sub+uhd+vr+re+cd1');
  });

  it('reads CU like UC: uncut and subtitled, in either order', () => {
    for (const input of [
      'JFX-204-CU',
      'JFX-204CU',
      'jfx204cu.mp4',
      'JFX-204_cu',
      'JFX-204 CU',
      'JFX-204-UC',
      'JFX-204 UC',
    ]) {
      const result = parseCode(input)!;
      expect(variantKey(result.variant), input).toBe('uncut+sub');
      expect(result.notes, input).not.toContain('unknown-suffix');
      expect(result.notes, input).not.toContain('ambiguous-c');
      expect(
        result.ignored.filter((part) => part.reason !== 'extension'),
        input,
      ).toEqual([]);
    }
    expect(parseCode('JFX-204-CU')!.confidence).toBe(parseCode('JFX-204-UC')!.confidence);
    expect(parseCode('JFX-204-CU')!.evidence).toEqual([
      { flag: 'uncut', text: 'CU', start: 8, end: 10 },
      { flag: 'subtitled', text: 'CU', start: 8, end: 10 },
    ]);
    expect(keyOf('JFX-204-CU-B')).toBe('uncut+sub+cd2');
    // After a space, only when nothing else follows, like every suffix letter.
    expect(keyOf('JFX-204 CU Station')).toBe('');
  });

  it('says what each flag rests on', () => {
    const input = 'JFX-204-UC 4K cd2.mp4';
    const result = parseCode(input)!;
    expect(result.evidence).toEqual<VariantEvidence[]>([
      { flag: 'uncut', text: 'UC', start: 8, end: 10 },
      { flag: 'subtitled', text: 'UC', start: 8, end: 10 },
      { flag: 'uhd', text: '4K', start: 11, end: 13 },
      { flag: 'part', text: 'cd2', start: 14, end: 17, part: 2 },
    ]);
    expect(variantFromEvidence(result.evidence)).toEqual(result.variant);
  });
});

describe('variantKey, makeVariant, compareVariants', () => {
  it('is empty for the plain release', () => {
    expect(variantKey(PLAIN_VARIANT)).toBe('');
    expect(isPlainVariant(PLAIN_VARIANT)).toBe(true);
    expect(isPlainVariant(makeVariant())).toBe(true);
    expect(isPlainVariant(makeVariant({ part: 1 }))).toBe(false);
  });

  it('names the fields that are set, in a fixed order', () => {
    expect(variantKey(makeVariant({ subtitled: true }))).toBe('sub');
    expect(variantKey(makeVariant({ cut: 'uncut', subtitled: true }))).toBe('uncut+sub');
    expect(
      variantKey(makeVariant({ part: 2, uhd: true, cut: 'leaked', reissue: true, vr: true, subtitled: true })),
    ).toBe('leaked+sub+uhd+vr+re+cd2');
  });

  it('is equal exactly when the variants are', () => {
    const fields: Array<Partial<Variant>> = [];
    for (const cut of ['standard', 'uncut', 'leaked'] as const) {
      for (const subtitled of [false, true]) {
        for (const uhd of [false, true]) {
          for (const vr of [false, true]) {
            for (const reissue of [false, true]) {
              for (const part of [null, 1, 2]) fields.push({ cut, subtitled, uhd, vr, reissue, part });
            }
          }
        }
      }
    }
    const keys = fields.map((f) => variantKey(makeVariant(f)));
    expect(new Set(keys).size).toBe(fields.length);
    expect(fields.length).toBe(144);
  });

  it('makes a valid variant out of anything', () => {
    expect(makeVariant({ part: 0 }).part).toBeNull();
    expect(makeVariant({ part: 1.5 }).part).toBeNull();
    expect(makeVariant({ part: Number.NaN }).part).toBeNull();
    expect(makeVariant({ cut: 'director' as unknown as Variant['cut'] }).cut).toBe('standard');
    expect(makeVariant({ subtitled: 1 as unknown as boolean }).subtitled).toBe(false);
  });

  it('cannot be changed by accident', () => {
    expect(Object.isFrozen(PLAIN_VARIANT)).toBe(true);
  });

  it('orders the plain release first and parts in order', () => {
    const list = [
      'JFX-204 4K',
      'JFX-204-cd2',
      'JFX-204-C',
      'JFX-204',
      'JFX-204-cd1',
      'JFX-204 leak',
      'JFX-204-C cd1',
      'JFX-204-U',
    ];
    const sorted = list
      .map((input) => variantOf(input))
      .sort(compareVariants)
      .map(variantKey);
    expect(sorted).toEqual(['', 'cd1', 'cd2', 'uhd', 'sub', 'sub+cd1', 'uncut', 'leaked']);
  });

  it('compares as equal only what has the same key', () => {
    const a = makeVariant({ subtitled: true, part: 1 });
    expect(compareVariants(a, makeVariant({ subtitled: true, part: 1 }))).toBe(0);
    expect(compareVariants(a, makeVariant({ subtitled: true, part: 2 }))).toBeLessThan(0);
    expect(compareVariants(makeVariant({ subtitled: true, part: 2 }), a)).toBeGreaterThan(0);
  });

  it('reads leaked over uncut and the first part of several from evidence', () => {
    const evidence: VariantEvidence[] = [
      { flag: 'leaked', text: 'leak', start: 0, end: 4 },
      { flag: 'uncut', text: 'U', start: 5, end: 6 },
      { flag: 'part', text: 'cd2', start: 7, end: 10, part: 2 },
      { flag: 'part', text: 'A', start: 11, end: 12, part: 1 },
    ];
    expect(variantFromEvidence(evidence)).toEqual(makeVariant({ cut: 'leaked', part: 2 }));
    expect(variantFromEvidence([])).toEqual(PLAIN_VARIANT);
  });
});
