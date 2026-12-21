import { describe, expect, it } from 'vitest';
import * as codes from '../src/index';
import surface from '../src/index.ts?raw';
import readme from '../README.md?raw';

/*
 * The README is the specification: these tests read it, so that what it
 * names and the numbers it gives cannot drift from the code.
 */

/** The lines of one `## ` section of the README, its sub-sections included. */
function section(title: string): string[] {
  const lines = readme.split('\n');
  const start = lines.indexOf(`## ${title}`);
  if (start === -1) throw new Error(`the README has no section "${title}"`);
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** Every name `src/index.ts` exports, types included. */
function exportedNames(): string[] {
  const names: string[] = [];
  for (const block of surface.matchAll(/export (?:type )?\{([^}]*)\}/g)) {
    for (const part of block[1]!.split(',')) {
      const name = part.trim().replace(/^type\s+/, '');
      if (name !== '') names.push(name);
    }
  }
  return names.sort();
}

/** Every name a row of a table in the API section starts with: `| `parseCode(input…)` |`, or several: `| `A`, `B` |`. */
function documentedNames(): string[] {
  const names: string[] = [];
  for (const line of section('API')) {
    const cell = /^\|\s*(`[^|]+`)\s*\|/.exec(line)?.[1];
    if (!cell) continue;
    for (const match of cell.matchAll(/`([A-Za-z_]+)/g)) names.push(match[1]!);
  }
  return names.sort();
}

describe('@jfox/codes', () => {
  it('exports what the README lists, and the README lists what it exports', () => {
    const exported = exportedNames();
    expect(exported.length).toBeGreaterThan(50);
    expect(documentedNames()).toEqual(exported);
    // Every value the module has is among them; the rest are types.
    expect(Object.keys(codes).every((name) => exported.includes(name))).toBe(true);
    const functions = Object.entries(codes).filter(([, value]) => typeof value === 'function');
    expect(functions.length).toBe(23);
    expect(codes.CONTENT_ID_KEY_PREFIX).toBe('cid:');
    expect(codes.PLAIN_VARIANT.part).toBeNull();
    expect(codes.STOP_LABELS.has('IMG')).toBe(true);
  });

  it('reads the example of the README', () => {
    const parsed = codes.parseCode('[字幕组] films.test@jfx-204-C 雨夜的车站 1080p.mkv');
    expect(readme).toContain("parseCode('[字幕组] films.test@jfx-204-C 雨夜的车站 1080p.mkv')");
    expect(parsed).toEqual({
      key: 'JFX-204',
      code: { key: 'JFX-204', label: 'JFX', number: 204, written: 'jfx-204' },
      contentId: null,
      guesses: [],
      variant: { subtitled: true, cut: 'standard', uhd: false, vr: false, part: null, reissue: false },
      confidence: 0.86,
      span: { start: 17, end: 24 },
      evidence: [{ flag: 'subtitled', text: 'C', start: 25, end: 26 }],
      ignored: [
        { text: '字幕组', reason: 'tag', start: 1, end: 4 },
        { text: 'films.test', reason: 'site', start: 6, end: 16 },
        { text: '雨夜的车站', reason: 'text', start: 27, end: 32 },
        { text: '1080p', reason: 'resolution', start: 33, end: 38 },
        { text: '.mkv', reason: 'extension', start: 38, end: 42 },
      ],
      notes: ['ambiguous-c'],
    });
  });

  it('gives the other answers the README shows', () => {
    expect(codes.parseCode('118jfx00204.mp4')).toMatchObject({
      key: 'cid:118jfx00204',
      code: null,
      contentId: { value: '118jfx00204', prefix: '118', label: 'JFX', number: 204 },
      guesses: ['JFX-204', '118JFX-204'],
    });
    const found = codes.extractCodes('本周新到：JFX-204-C、ktr101 4K，另见 118jfx00204。');
    expect(found.map((f) => [f.key, codes.variantKey(f.variant)])).toEqual([
      ['JFX-204', 'sub'],
      ['KTR-101', 'uhd'],
      ['cid:118jfx00204', ''],
    ]);
    const files = ['JFX-204A.mp4', 'JFX-204B.mp4', 'jfx204 4K.mkv', 'KTR-101-C.mp4', '118jfx00204.mp4', 'notes.txt'];
    const { groups, unrecognised } = codes.groupByWork(files);
    expect(groups.map((g) => [g.key, g.members.map((m) => m.variant)])).toEqual([
      ['JFX-204', ['cd1', 'cd2', 'uhd']],
      ['KTR-101', ['sub']],
      ['cid:118jfx00204', ['']],
    ]);
    expect(unrecognised).toEqual(['notes.txt']);
    expect(codes.sameWork('JFX-204-C', 'jfx204 4K')).toBe(true);
    expect(codes.sameVariant('JFX-204-C', 'JFX-204 中文字幕')).toBe(true);
    expect(codes.relateCodes('118jfx00204', 'JFX-204')).toBe('possibly-same');
    expect(codes.workKey('118jfx00204', { links: new Map([['118jfx00204', 'JFX-204']]) })).toBe('JFX-204');
    expect(codes.normalizeCode('jfx204')).toBe('JFX-204');
    const people = codes.createPersonIndex([
      {
        id: 'p1',
        name: '見本 涼子',
        aliases: [
          { name: 'みほん りょうこ', kind: 'reading' },
          { name: 'Mihon Ryōko', kind: 'romanisation' },
        ],
      },
      { id: 'p2', name: '演员甲', aliases: [{ name: '演員甲', kind: 'spelling' }] },
    ]);
    expect(people.resolve('演員甲')?.id).toBe('p2');
    expect(people.resolve('ミホン・リョウコ')?.id).toBe('p1');
    expect(people.lookup('ミホン・リョウコ')[0]).toMatchObject({
      matched: 'みほん りょうこ',
      via: 'reading',
      exact: true,
    });
    expect(people.lookup('Ryoko Mihon')).toEqual([
      { person: expect.objectContaining({ id: 'p1' }), matched: 'みほん りょうこ', via: 'reading', exact: false },
    ]);
  });

  it('is as sure of each way of writing a code as the README table says, for the reasons it gives', () => {
    const rows = section('Confidence')
      .map((line) => /^\|\s*`([^`]+)`\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|(.*)\|\s*$/.exec(line))
      .filter((row) => row !== null);
    expect(rows.length).toBeGreaterThan(20);
    for (const [, text, alone, inside, why] of rows) {
      const parsed = codes.parseCode(text!, { minConfidence: 0 });
      expect(parsed?.confidence, text).toBe(Number(alone));
      expect(codes.parseCode(`雨夜 ${text} 车站`, { minConfidence: 0 })?.confidence, text).toBe(Number(inside));
      // A note the row names in backticks is one the reading carries.
      for (const note of why!.matchAll(/`([a-z-]+)`/g)) expect(parsed?.notes, text).toContain(note[1]);
    }
  });

  it('gives the other numbers of the confidence section', () => {
    const prose = section('Confidence').join('\n');
    expect(prose).toContain('`雨夜 jfx 204 车站` goes from 0.38 to 0.68');
    expect(codes.parseCode('雨夜 jfx 204 车站', { minConfidence: 0 })?.confidence).toBe(0.38);
    expect(codes.parseCode('雨夜 jfx 204 车站', { labels: ['JFX'] })?.confidence).toBe(0.68);
    expect(prose).toContain('`JFX-204 KTR-101.mp4` is 0.78');
    expect(codes.parseCode('JFX-204 KTR-101.mp4')).toMatchObject({ confidence: 0.78, notes: ['competing-code'] });
    expect(prose).toContain('`/films/jfx_204 雨夜/video.mp4` is 0.61');
    expect(codes.parseCode('/films/jfx_204 雨夜/video.mp4')?.confidence).toBe(0.61);
    expect(codes.parseCode('JFX-204 [1080p].mp4')?.confidence).toBe(codes.parseCode('JFX-204')?.confidence);
  });

  it('names stop labels that are in the list', () => {
    const paragraph = section('Words that are not labels').join('\n');
    const named = [...paragraph.matchAll(/`([A-Z]{2,})`/g)].map((match) => match[1]!);
    expect(named.length).toBeGreaterThan(30);
    for (const word of named) expect(codes.STOP_LABELS.has(word), word).toBe(true);
  });
});
