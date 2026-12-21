import { describe, expect, it } from 'vitest';
import { createPersonIndex, extractCodes, foldName, groupByWork, normalizeCode, parseCode } from '../src/index';

/*
 * Inputs made to break a parser: very long, repetitive, half a code, all
 * punctuation. The time limits are far above what linear work needs (tens
 * of milliseconds here) and far below what quadratic work would take. The
 * slowest input is printed for the README:
 *   pnpm exec vitest run packages/codes/test/adversarial.test.ts --disable-console-intercept
 */

const N = 200_000;
const LIMIT_MS = 2000;

const timed = (run: () => void): number => {
  const started = Date.now();
  run();
  return Date.now() - started;
};
const report = (line: string): void => {
  (globalThis as { console?: { log(text: string): void } }).console?.log(line);
};

describe('long and repetitive input', () => {
  const inputs: Record<string, string> = {
    letters: 'a'.repeat(N),
    digits: '1'.repeat(N),
    'letters then digits': 'a'.repeat(N / 2) + '1'.repeat(N / 2),
    dots: 'a.'.repeat(N / 2),
    hyphens: 'a-'.repeat(N / 2),
    underscores: 'h_'.repeat(N / 2),
    spaces: `${' '.repeat(N)}JFX-204`,
    'spaces inside a code': `JFX${' '.repeat(N)}-${' '.repeat(N)}204`,
    'open brackets': '['.repeat(N),
    'bracket pairs': '[]'.repeat(N / 2),
    'at signs': 'a@'.repeat(N / 2),
    slashes: `${'a1/'.repeat(N / 3)}JFX-204.mp4`,
    'the same code': 'JFX-204 '.repeat(N / 8),
    'different codes': Array.from({ length: N / 8 }, (_, i) => `JFX-${100 + (i % 900)}`).join(' '),
    'weak codes': 'jfx 204 '.repeat(N / 8),
    'content ids': '118jfx00204 '.repeat(N / 12),
    'glued content ids': '118jfx00204'.repeat(N / 11),
    'a chain of suffixes': `JFX-204${'-C'.repeat(N / 2)}`,
    'a chain of parts': `JFX-204${'-cd1'.repeat(N / 4)}`,
    resolutions: '1080p '.repeat(N / 6),
    'dotted numbers': `${'1.'.repeat(N / 2)}gb`,
    'extensions and spaces': `x.mp4${' '.repeat(50)}`.repeat(N / 55),
    'extensions only': '.mp4'.repeat(N / 4),
    hosts: 'www.films.test '.repeat(N / 15),
    'one long host': `${'a.'.repeat(N / 2)}test@JFX-204`,
    markers: '中文字幕'.repeat(N / 4),
    'long-vowel marks': 'ー'.repeat(N),
    'full-width codes': 'ＪＦＸ－２０４　'.repeat(N / 8),
    'copy counters': '(1)'.repeat(N / 3),
    'invisible characters': `JFX${'​'.repeat(N)}-204`,
    surrogates: '\ud800'.repeat(N),
    'combining marks': `JFX-204${'́'.repeat(N)}`,
    editions: '2nd edition '.repeat(N / 12),
    'half editions': '2nd 2nd-2nd_second.'.repeat(N / 19),
  };

  const slowest = { name: '', ms: -1 };
  for (const [name, input] of Object.entries(inputs)) {
    it(`reads ${name} in linear time`, () => {
      const ms = Math.max(
        timed(() => parseCode(input, { minConfidence: 0 })),
        timed(() => extractCodes(input, { minConfidence: 0 })),
      );
      expect(ms).toBeLessThan(LIMIT_MS);
      if (ms > slowest.ms) Object.assign(slowest, { name, ms });
    });
  }

  it('says which of them was slowest', () => {
    report(
      `adversarial: ${Object.keys(inputs).length} inputs of about ${N} characters; slowest "${slowest.name}" ${slowest.ms} ms`,
    );
    expect(slowest.ms).toBeGreaterThanOrEqual(0);
  });

  it('still finds the code in them', () => {
    expect(parseCode(inputs.spaces!)?.key).toBe('JFX-204');
    expect(parseCode(inputs.slashes!)?.key).toBe('JFX-204');
    expect(parseCode(inputs['the same code']!)?.key).toBe('JFX-204');
    expect(parseCode(inputs['a chain of suffixes']!)?.variant.subtitled).toBe(true);
    expect(parseCode(inputs['one long host']!)?.key).toBe('JFX-204');
    expect(parseCode(inputs['invisible characters']!)?.key).toBe('JFX-204');
    expect(parseCode(inputs['combining marks']!)?.key).toBe('JFX-204');
    expect(extractCodes(inputs['the same code']!)).toHaveLength(N / 8);
    expect(extractCodes(inputs['full-width codes']!)).toHaveLength(N / 8);
    expect(extractCodes(inputs['content ids']!)).toHaveLength(Math.floor(N / 12));
    expect(parseCode(inputs['spaces inside a code']!)).toBeNull();
    expect(parseCode(inputs['glued content ids']!)).toBeNull();
  });

  it('groups many names and builds a large index without slowing down', () => {
    const names = Array.from({ length: 30_000 }, (_, i) => `JFX-${100 + (i % 5000)}${i % 3 === 0 ? '-C' : ''}.mp4`);
    let groups = 0;
    expect(timed(() => (groups = groupByWork(names).groups.length))).toBeLessThan(LIMIT_MS * 2);
    expect(groups).toBe(5000);
    const people = Array.from({ length: 30_000 }, (_, i) => ({ id: `p${i}`, name: `演员${i}`, aliases: [] }));
    expect(timed(() => createPersonIndex(people).resolve('演员29999'))).toBeLessThan(LIMIT_MS);
  });

  it('prepares a large list of labels once', () => {
    const labels = Array.from(
      { length: 20_000 },
      (_, i) =>
        `J${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + (Math.floor(i / 26) % 26))}${i % 7 === 0 ? i % 100 : ''}`,
    );
    const options = { labels, onlyKnownLabels: true };
    expect(parseCode('JAA-204', options)?.key).toBe('JAA-204');
    const elapsed = timed(() => {
      for (let i = 0; i < 2000; i++) parseCode('JAA-204 雨夜的车站 1080p.mp4', { labels, onlyKnownLabels: true });
    });
    expect(elapsed).toBeLessThan(LIMIT_MS);
    expect(parseCode('KTR-101', options)).toBeNull();
  });
});

describe('input that looks like something else', () => {
  it('is not fooled by pattern characters in the text or in the labels', () => {
    const nasty = [
      '.*',
      '(a+)+$',
      '[',
      ']',
      '\\',
      '^$',
      '{2,}',
      '|',
      '?',
      '+',
      '\u0000',
      '${x}',
      '%s',
      '<script>',
      '--',
      "' OR 1=1",
    ];
    for (const text of nasty) {
      expect(parseCode(text), text).toBeNull();
      expect(parseCode(`${text} JFX-204 ${text}`, { minConfidence: 0 })?.key, text).toBe('JFX-204');
      expect(parseCode('JFX-204', { labels: nasty })?.key, text).toBe('JFX-204');
      expect(normalizeCode(text), text).toBeNull();
      expect(foldName(text)).toBe(foldName(foldName(text)));
    }
    expect(parseCode('A.B-204', { labels: ['A.B'] })).toBeNull();
    expect(parseCode('AB-204', { labels: ['A.B'] })?.notes).toContain('known-label');
  });

  it('does not read names of object members as labels or keys', () => {
    for (const text of ['__proto__', 'constructor', 'toString', 'hasOwnProperty-204x', 'prototype']) {
      expect(parseCode(text)?.key ?? null, text).not.toBe(text);
    }
    expect(parseCode('constructor-204', { labels: ['constructor'] })?.key).toBe('CONSTRUCTOR-204');
    const index = createPersonIndex([
      { id: '__proto__', name: 'constructor', aliases: [{ name: 'toString', kind: 'former' }] },
    ]);
    expect(index.get('__proto__')?.name).toBe('constructor');
    expect(index.resolve('tostring')?.id).toBe('__proto__');
    expect(index.get('constructor')).toBeNull();
    expect(index.lookup('valueOf')).toEqual([]);
  });

  it('keeps apart codes that differ by one character', () => {
    const near = [
      'JFX-204',
      'JFX-205',
      'JFX-2040',
      'JFX-024',
      'JFX-104',
      'JFY-204',
      'JF-204',
      'JFXX-204',
      'XJFX-204',
      'JFXVR-204',
    ];
    expect(new Set(near.map((text) => parseCode(text)!.key)).size).toBe(near.length);
  });

  it('reads digits of other scripts and look-alike letters as what they are, not as a code', () => {
    // Arabic-Indic digits, Cyrillic and Greek capitals that look like Latin ones.
    for (const text of ['JFX-٢٠٤', 'JFX-२०४', 'ЈҒХ-204', 'ΑΒΓ-204', 'ＪＦＸ－二〇四']) {
      expect(parseCode(text, { minConfidence: 0 }), text).toBeNull();
    }
  });

  it('reads the code out of a name padded with look-alike noise', () => {
    const cases: Array<[string, string]> = [
      ['x264-JFX-204-x265', 'JFX-204'],
      ['1080p.720p.JFX-204.480p', 'JFX-204'],
      ['cd1 cd2 cd3 JFX-204', 'JFX-204'],
      ['IMG_1234 DSC_0042 JFX_204', 'JFX-204'],
      ['2026-12-13 2026.12.13 JFX-204 20261213', 'JFX-204'],
      ['Top 100 Vol.12 Part 2 JFX-204', 'JFX-204'],
      ['[1][2][3][JFX-204][4]', 'JFX-204'],
      ['@@@JFX-204@@@', 'JFX-204'],
      ['...JFX-204...mp4', 'JFX-204'],
      ['---JFX-204---', 'JFX-204'],
      ['20261213JFX-204', 'JFX-204'],
      ['20261213_101500jfx204c', 'JFX-204'],
      ['mp4.JFX-204.mp4.mp4', 'JFX-204'],
      ['h_h_h_1234jfx00204', 'cid:h_1234jfx00204'],
      ['0000118jfx00204', 'JFX-204'],
    ];
    for (const [text, key] of cases) expect(parseCode(text, { minConfidence: 0 })?.key, text).toBe(key);
  });

  it('does not make a code out of two things that only stand next to each other', () => {
    for (const text of [
      'JFX\n204',
      'JFX|204',
      'JFX/204',
      'JFX:204',
      'JFX,204',
      'JFX+204',
      'JFX=204',
      'JFX~204',
      'JFX*204',
      'JFX[204]',
      'JFX(204)',
    ]) {
      const parsed = parseCode(text, { minConfidence: 0 });
      // A line break is a space to the parser; everything else keeps them apart.
      expect(parsed?.key ?? null, JSON.stringify(text)).toBe(text === 'JFX\n204' ? 'JFX-204' : null);
    }
  });
});
