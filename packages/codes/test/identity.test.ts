import { describe, expect, it } from 'vitest';
import {
  collectLinks,
  compareCodes,
  contentIdKey,
  contentIdOfKey,
  groupByWork,
  parseCode,
  reconcileParts,
  relateCodes,
  sameVariant,
  sameWork,
  variantKey,
  workKey,
  type ParsedCode,
} from '../src/index';

const parsed = (input: string): ParsedCode => {
  const result = parseCode(input);
  if (!result) throw new Error(`nothing read from "${input}"`);
  return result;
};

describe('workKey', () => {
  it('is the key of the code, whatever the variant and the writing', () => {
    for (const input of [
      'JFX-204',
      'jfx204',
      'JFX-204-C.mp4',
      '[字幕组] ＪＦＸ－２０４ 4K',
      '/films/JFX-204/cd2.mkv',
    ]) {
      expect(workKey(input), input).toBe('JFX-204');
    }
    expect(workKey(parsed('jfx_204'))).toBe('JFX-204');
  });

  it('is cid: and the content ID while nothing links it to a code', () => {
    expect(workKey('118jfx00204')).toBe('cid:118jfx00204');
    expect(contentIdOfKey('cid:118jfx00204')).toBe('118jfx00204');
    expect(contentIdOfKey('JFX-204')).toBeNull();
    expect(contentIdOfKey('cid:')).toBeNull();
    expect(contentIdKey('118JFX00204')).toBe('cid:118jfx00204');
  });

  it('follows a link from a map or a function', () => {
    const map = new Map([['118jfx00204', 'JFX-204']]);
    expect(workKey('118jfx00204', { links: map })).toBe('JFX-204');
    expect(workKey('118JFX00204.mp4', { links: map })).toBe('JFX-204');
    expect(workKey('300ktr00101', { links: map })).toBe('cid:300ktr00101');
    expect(workKey('118jfx00204', { links: (id) => (id === '118jfx00204' ? 'JFX-204' : null) })).toBe('JFX-204');
    expect(workKey('118jfx00204', { links: () => undefined })).toBe('cid:118jfx00204');
    expect(workKey('118jfx00204', { links: () => '' })).toBe('cid:118jfx00204');
  });

  it('writes the code a link names the canonical way', () => {
    for (const target of ['JFX-204', 'jfx-204', ' Jfx-00204 ', 'JFX-0204']) {
      const links = new Map([['118jfx00204', target]]);
      expect(workKey('118jfx00204', { links }), target).toBe('JFX-204');
      expect(sameWork('118jfx00204', 'JFX-204-C', { links }), target).toBe(true);
    }
    expect(workKey('118jfx00204', { links: () => 'jfx-83' })).toBe('JFX-083');
    expect(workKey('118jfx00204', { links: () => 'CID:300JFX00204' })).toBe('cid:300jfx00204');
    // What has no label and number to tell apart is passed on as it was given.
    expect(workKey('118jfx00204', { links: () => 'JFX204' })).toBe('JFX204');
    expect(workKey('118jfx00204', { links: () => '   ' })).toBe('cid:118jfx00204');
  });

  it('is null for nothing', () => {
    expect(workKey('雨夜的车站')).toBeNull();
    expect(workKey('')).toBeNull();
    expect(workKey(null)).toBeNull();
    expect(workKey(undefined)).toBeNull();
  });

  it('reads texts with the options it is given', () => {
    expect(workKey('T28-123')).toBeNull();
    expect(workKey('T28-123', { parse: { labels: ['T28'] } })).toBe('T28-123');
  });
});

describe('sameWork and sameVariant', () => {
  it('holds for the same code in different variants and writings', () => {
    expect(sameWork('JFX-204', 'jfx204')).toBe(true);
    expect(sameWork('JFX-204-C', 'JFX-204 4K')).toBe(true);
    expect(sameWork('JFX-204-cd1', 'JFX-204-cd2')).toBe(true);
    expect(sameWork(parsed('films.test@jfx00204.mp4'), 'ＪＦＸ－２０４')).toBe(true);
    expect(sameWork('JFX-204', 'JFX-0204')).toBe(true);
  });

  it('does not hold for different codes', () => {
    expect(sameWork('JFX-204', 'JFX-205')).toBe(false);
    expect(sameWork('JFX-204', 'KTR-204')).toBe(false);
    expect(sameWork('JFX-204', 'JFXVR-204')).toBe(false);
    expect(sameWork('JFX-204', 'JFX-2040')).toBe(false);
  });

  it('does not equate a content ID or a digit-led label with a code by rule', () => {
    expect(sameWork('118jfx00204', 'JFX-204')).toBe(false);
    expect(sameWork('300JFX-204', 'JFX-204')).toBe(false);
    expect(sameWork('118jfx00204', 'h_1234jfx00204')).toBe(false);
    expect(sameWork('118jfx00204', '118JFX00204')).toBe(true);
  });

  it('equates them through a link', () => {
    const links = new Map([
      ['118jfx00204', 'JFX-204'],
      ['h_1234jfx00204', 'JFX-204'],
    ]);
    expect(sameWork('118jfx00204', 'JFX-204-C', { links })).toBe(true);
    expect(sameWork('118jfx00204', 'h_1234jfx00204', { links })).toBe(true);
    expect(sameWork('118jfx00204', 'JFX-205', { links })).toBe(false);
    expect(sameVariant('118jfx00204', 'JFX-204', { links })).toBe(true);
    expect(sameVariant('118jfx00204', 'JFX-204-C', { links })).toBe(false);
  });

  it('never holds when either side has no code', () => {
    expect(sameWork('雨夜的车站', '雨夜的车站')).toBe(false);
    expect(sameWork('JFX-204', '')).toBe(false);
    expect(sameVariant('', '')).toBe(false);
  });

  it('tells variants apart', () => {
    expect(sameVariant('JFX-204', 'jfx204.mp4')).toBe(true);
    expect(sameVariant('JFX-204-C', 'JFX-204 中文字幕 1080p')).toBe(true);
    expect(sameVariant('JFX-204-C', 'JFX-204')).toBe(false);
    expect(sameVariant('JFX-204-cd1', 'JFX-204-cd2')).toBe(false);
    expect(sameVariant('JFX-204-A', 'JFX-204-cd1')).toBe(true);
    expect(sameVariant('JFX-204 4K', 'JFX-204 2160p')).toBe(true);
    expect(sameVariant('JFX-204 leak', 'JFX-204-U')).toBe(false);
    expect(sameVariant('JFX-204-C', 'KTR-101-C')).toBe(false);
  });

  it('is symmetric and reflexive', () => {
    const inputs = ['JFX-204', 'jfx204-C', '118jfx00204', '300JFX-204', 'KTR-101 4K', 'JFX-204-cd2'];
    for (const a of inputs) {
      expect(sameWork(a, a)).toBe(true);
      expect(sameVariant(a, a)).toBe(true);
      for (const b of inputs) {
        expect(sameWork(a, b)).toBe(sameWork(b, a));
        expect(sameVariant(a, b)).toBe(sameVariant(b, a));
        if (sameVariant(a, b)) expect(sameWork(a, b)).toBe(true);
      }
    }
  });
});

describe('relateCodes', () => {
  it('names the four cases', () => {
    expect(relateCodes('JFX-204-C', 'jfx204 中文字幕')).toBe('same-variant');
    expect(relateCodes('JFX-204-C', 'JFX-204')).toBe('same-work');
    expect(relateCodes('JFX-204', 'KTR-101')).toBe('different');
    expect(relateCodes('JFX-204', '')).toBe('different');
  });

  it('says "possibly" where only a lookup can tell', () => {
    expect(relateCodes('118jfx00204', 'JFX-204')).toBe('possibly-same');
    expect(relateCodes('JFX-204-C', '118jfx00204')).toBe('possibly-same');
    expect(relateCodes('300JFX-204', 'JFX-204')).toBe('possibly-same');
    expect(relateCodes('118jfx00204', 'h_1234jfx00204')).toBe('possibly-same');
    expect(relateCodes('118jfx00204', '118JFX-204')).toBe('possibly-same');
    expect(relateCodes('118jfx00204', 'JFX-205')).toBe('different');
    expect(relateCodes('118jfx00204', 'KTR-204')).toBe('different');
  });

  it('is settled by a link', () => {
    const links = new Map([['118jfx00204', 'JFX-204']]);
    expect(relateCodes('118jfx00204', 'JFX-204', { links })).toBe('same-variant');
    expect(relateCodes('118jfx00204', 'JFX-204-C', { links })).toBe('same-work');
    const elsewhere = new Map([['118jfx00204', 'KTR-101']]);
    expect(relateCodes('118jfx00204', 'KTR-101', { links: elsewhere })).toBe('same-variant');
  });
});

describe('compareCodes', () => {
  it('sorts by label, number, then variant; what has no code goes last', () => {
    const list = [
      'KTR-101',
      'JFX-204-cd2',
      '雨夜',
      'JFX-1000',
      'jfx204',
      'ABC-123 4K',
      'JFX-204-C',
      'JFX-99',
      'JFX-204-cd1',
      'ABC-123',
    ];
    const sorted = [...list].sort((a, b) => compareCodes(a, b));
    expect(sorted).toEqual([
      'ABC-123',
      'ABC-123 4K',
      'JFX-99',
      'jfx204',
      'JFX-204-cd1',
      'JFX-204-cd2',
      'JFX-204-C',
      'JFX-1000',
      'KTR-101',
      '雨夜',
    ]);
  });

  it('puts a content ID after the code with the same letters and number', () => {
    const sorted = ['118jfx00204', 'JFX-205', 'JFX-204', 'h_1234jfx00204'].sort((a, b) => compareCodes(a, b));
    expect(sorted).toEqual(['JFX-204', '118jfx00204', 'h_1234jfx00204', 'JFX-205']);
  });

  it('is zero exactly for the same work in the same variant', () => {
    expect(compareCodes('JFX-204-C', 'jfx204 中字')).toBe(0);
    expect(compareCodes('JFX-204-C', 'JFX-204')).toBeGreaterThan(0);
    expect(compareCodes('', '雨夜')).toBe(0);
  });
});

describe('groupByWork', () => {
  const files = [
    'JFX-204-C.mp4',
    'films.test@jfx204.mp4',
    'KTR-101-cd2.mkv',
    'holiday 2026.mp4',
    'JFX-204 4K.mkv',
    'KTR-101-cd1.mkv',
    '[字幕组] ABC-123 雨夜的车站.mp4',
    'JFX-204.mp4',
    'notes.txt',
  ];

  it('puts files of the same work together and keeps variants apart', () => {
    const { groups, unrecognised } = groupByWork(files);
    expect(groups.map((g) => g.key)).toEqual(['JFX-204', 'KTR-101', 'ABC-123']);
    expect(unrecognised).toEqual(['holiday 2026.mp4', 'notes.txt']);
    const [jfx, ktr] = groups;
    expect(jfx!.members.map((m) => m.item)).toEqual([
      'films.test@jfx204.mp4',
      'JFX-204.mp4',
      'JFX-204 4K.mkv',
      'JFX-204-C.mp4',
    ]);
    expect(jfx!.members.map((m) => m.variant)).toEqual(['', '', 'uhd', 'sub']);
    expect(jfx!.code).toMatchObject({ key: 'JFX-204', label: 'JFX', number: 204 });
    expect(ktr!.members.map((m) => m.variant)).toEqual(['cd1', 'cd2']);
  });

  it('loses nothing and puts nothing in two places', () => {
    const { groups, unrecognised } = groupByWork(files);
    const all = [...groups.flatMap((g) => g.members.map((m) => m.item)), ...unrecognised];
    expect([...all].sort()).toEqual([...files].sort());
  });

  it('reads the code from wherever the caller says it is', () => {
    const items = [
      { id: 1, name: 'JFX-204-C.mp4' },
      { id: 2, name: 'jfx204.mkv' },
      { id: 3, name: 'cover.jpg' },
      { id: 4, name: null },
    ];
    const { groups, unrecognised } = groupByWork(items, (item) => item.name);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members.map((m) => m.item.id)).toEqual([2, 1]);
    expect(unrecognised.map((item) => item.id)).toEqual([3, 4]);
  });

  it('accepts readings as well as texts', () => {
    const { groups } = groupByWork([parsed('JFX-204-C'), 'jfx204', parsed('KTR-101')]);
    expect(groups.map((g) => [g.key, g.members.length])).toEqual([
      ['JFX-204', 2],
      ['KTR-101', 1],
    ]);
  });

  it('keeps a content ID in a group of its own until something links it', () => {
    const { groups } = groupByWork(['JFX-204.mp4', '118jfx00204.mp4']);
    expect(groups.map((g) => g.key)).toEqual(['JFX-204', 'cid:118jfx00204']);
    expect(groups[1]!.code).toBeNull();
    expect(groups[1]!.contentIds).toEqual(['118jfx00204']);
  });

  it('joins a content ID to its code through a link that was looked up', () => {
    const links = new Map([['118jfx00204', 'JFX-204']]);
    const { groups } = groupByWork(['118jfx00204.mp4', 'JFX-204-C.mp4', 'h_1234jfx00204.mp4'], undefined, { links });
    expect(groups.map((g) => g.key)).toEqual(['JFX-204', 'cid:h_1234jfx00204']);
    expect(groups[0]!.contentIds).toEqual(['118jfx00204']);
    expect(groups[0]!.members.map((m) => m.item)).toEqual(['118jfx00204.mp4', 'JFX-204-C.mp4']);
  });

  it('names the code of a group that is known through a link only', () => {
    const { groups } = groupByWork(['118jfx00204.mp4'], undefined, { links: new Map([['118jfx00204', 'JFX-204']]) });
    expect(groups[0]!.key).toBe('JFX-204');
    expect(groups[0]!.code).toMatchObject({ key: 'JFX-204', label: 'JFX', number: 204 });
  });

  it('names it also when the link is written loosely or the label is one only the caller knows', () => {
    const loose = groupByWork(['118jfx00204.mp4', 'JFX-204-C.mp4'], undefined, {
      links: new Map([['118jfx00204', 'jfx-0204']]),
    });
    expect(loose.groups.map((g) => [g.key, g.code?.key, g.members.length])).toEqual([['JFX-204', 'JFX-204', 2]]);
    const known = groupByWork(['118tbx00123.mp4'], undefined, { links: () => 'T28-123' });
    expect(known.groups[0]!.key).toBe('T28-123');
    expect(known.groups[0]!.code).toEqual({ key: 'T28-123', label: 'T28', number: 123, written: 'T28-123' });
  });

  it('joins a content ID through a name in the set that carries both', () => {
    const { groups } = groupByWork(['118jfx00204-cd2.mp4', 'JFX-204 (118jfx00204) cd1.mp4', '300ktr00101.mp4']);
    expect(groups.map((g) => g.key)).toEqual(['JFX-204', 'cid:300ktr00101']);
    expect(groups[0]!.members.map((m) => m.variant)).toEqual(['cd1', 'cd2']);
    expect(groups[0]!.contentIds).toEqual(['118jfx00204']);
  });

  it('settles a trailing C against its siblings', () => {
    const three = groupByWork(['JFX-204A.mp4', 'JFX-204B.mp4', 'JFX-204C.mp4']);
    expect(three.groups[0]!.members.map((m) => m.variant)).toEqual(['cd1', 'cd2', 'cd3']);
    const lone = groupByWork(['JFX-204.mp4', 'JFX-204C.mp4']);
    expect(lone.groups[0]!.members.map((m) => m.variant)).toEqual(['', 'sub']);
  });

  it('returns nothing for nothing', () => {
    expect(groupByWork([])).toEqual({ groups: [], unrecognised: [] });
    expect(groupByWork(['', '雨夜'])).toEqual({ groups: [], unrecognised: ['', '雨夜'] });
  });
});

describe('reconcileParts', () => {
  const variants = (inputs: string[]): string[] => reconcileParts(inputs.map(parsed)).map((p) => variantKey(p.variant));

  it('reads C as the third part beside A and B', () => {
    expect(variants(['JFX-204A', 'JFX-204B', 'JFX-204C'])).toEqual(['cd1', 'cd2', 'cd3']);
    expect(variants(['JFX-204-C', 'JFX-204-A', 'JFX-204-B', 'JFX-204-D'])).toEqual(['cd3', 'cd1', 'cd2', 'cd4']);
    expect(variants(['jfx204c.mp4', 'jfx204d.mp4'])).toEqual(['cd3', 'cd4']);
  });

  it('leaves C as "subtitled" where nothing says otherwise', () => {
    expect(variants(['JFX-204', 'JFX-204C'])).toEqual(['', 'sub']);
    expect(variants(['JFX-204A', 'JFX-204C'])).toEqual(['cd1', 'sub']);
    expect(variants(['JFX-204-cd1', 'JFX-204-cd2', 'JFX-204C'])).toEqual(['cd1', 'cd2', 'sub']);
    expect(variants(['KTR-101A', 'KTR-101B', 'JFX-204C'])).toEqual(['cd1', 'cd2', 'sub']);
  });

  it('keeps "subtitled" when something besides the C says so', () => {
    expect(variants(['JFX-204A', 'JFX-204B', 'JFX-204C 中文字幕'])).toEqual(['cd1', 'cd2', 'sub']);
    expect(variants(['JFX-204A', 'JFX-204B', 'JFX-204-UC'])).toEqual(['cd1', 'cd2', 'uncut+sub']);
  });

  it('says what it did and can be applied again without change', () => {
    const once = reconcileParts(['JFX-204A', 'JFX-204B', 'JFX-204C'].map(parsed));
    const third = once[2]!;
    expect(third.notes).toContain('c-read-as-part');
    expect(third.notes).not.toContain('ambiguous-c');
    expect(third.evidence).toEqual([{ flag: 'part', text: 'C', start: 7, end: 8, part: 3 }]);
    expect(third.variant.subtitled).toBe(false);
    expect(reconcileParts(once)).toEqual(once);
  });

  it('returns the others as they came, in the same order', () => {
    const readings = ['KTR-101', 'JFX-204A', 'JFX-204B', 'JFX-204C', 'ABC-123-C'].map(parsed);
    const settled = reconcileParts(readings);
    expect(settled[0]).toBe(readings[0]);
    expect(settled[1]).toBe(readings[1]);
    expect(settled[4]).toBe(readings[4]);
    expect(settled.map((p) => p.key)).toEqual(readings.map((p) => p.key));
  });
});

describe('collectLinks', () => {
  it('collects what the names state themselves', () => {
    const links = collectLinks(
      ['JFX-204 (118jfx00204)', 'KTR-101', '300ktr00101', 'h_1234jfx00204 jfx-204'].map(parsed),
    );
    expect([...links]).toEqual([
      ['118jfx00204', 'JFX-204'],
      ['h_1234jfx00204', 'JFX-204'],
    ]);
  });

  it('leaves out a content ID that is stated with two different codes', () => {
    const one = { ...parsed('JFX-204 (118jfx00204)') };
    const other: ParsedCode = { ...parsed('KTR-101'), contentId: one.contentId };
    expect(collectLinks([one, other]).size).toBe(0);
    expect(collectLinks([one, one]).size).toBe(1);
  });
});
