import { describe, expect, it } from 'vitest';
import { createPersonIndex, extractCodes, groupByWork, parseCode, variantKey, type Person } from '../src/index';
import { answerOf, makePlainNegative, makeSample, makeWordNegative, type Sample } from './support/corpus';
import { createRandom } from './support/random';
import readme from '../README.md?raw';

/*
 * The numbers in the README come from here. Run
 *   pnpm exec vitest run packages/codes/test/corpus.test.ts --disable-console-intercept
 * to print them again. The corpus is generated (see support/corpus.ts): it
 * measures whether the rules agree with themselves over many combinations,
 * not how often they are right on names found in the wild. The corpus is
 * seeded, so its accuracy is the same on every run: the README must give
 * exactly these figures (times are only bounded).
 */

const SEED = 20261214;
const POSITIVES = 20_000;
const NEGATIVES = 20_000;
const WORDS = 5_000;

const report = (line: string): void => {
  (globalThis as { console?: { log(text: string): void } }).console?.log(line);
};
const percent = (part: number, whole: number): string => `${((100 * part) / whole).toFixed(2)}%`;
const thousands = (count: number): string => String(count).replace(/\B(?=(\d{3})+$)/g, ',');
/** The README's row of the "Measured" table that starts with `what`. */
const measured = (what: string): string => readme.split('\n').find((line) => line.startsWith(`| ${what} `)) ?? '';

const r = createRandom(SEED);
const samples: Sample[] = Array.from({ length: POSITIVES }, () => makeSample(r));
const plain: string[] = Array.from({ length: NEGATIVES }, () => makePlainNegative(r));
const words: string[] = Array.from({ length: WORDS }, () => makeWordNegative(r));

describe('the generated corpus', () => {
  it('is read right: code, variant and content ID', () => {
    const byForm = new Map<string, { total: number; right: number }>();
    let right = 0;
    let sure = 0;
    let keyRight = 0;
    for (const sample of samples) {
      const parsed = parseCode(sample.text);
      const form = byForm.get(sample.form) ?? { total: 0, right: 0 };
      byForm.set(sample.form, form);
      form.total++;
      if (parsed?.key === sample.key) keyRight++;
      const answer = parsed ? `${parsed.key}|${variantKey(parsed.variant)}` : 'null';
      if (answer !== answerOf(sample) || (parsed?.contentId?.value ?? null) !== sample.contentId) continue;
      right++;
      form.right++;
      if (parsed!.confidence >= 0.8) sure++;
    }
    report(
      `names with a code: ${POSITIVES}; key right ${percent(keyRight, POSITIVES)}; key, variant and content ID right ${percent(right, POSITIVES)}; of those at confidence 0.8 or more ${percent(sure, right)}`,
    );
    for (const [form, count] of byForm)
      report(`  ${form.padEnd(14)} ${String(count.total).padStart(5)}  ${percent(count.right, count.total)}`);
    expect(keyRight).toBe(POSITIVES);
    expect(right).toBe(POSITIVES);
    expect(sure / right).toBeGreaterThan(0.75);
    expect(measured('Names with a code')).toContain(
      `${thousands(POSITIVES)}: key right ${percent(keyRight, POSITIVES)}; key, variant and content ID all right ${percent(right, POSITIVES)}, ${percent(sure, right)} of them at 0.8 or more`,
    );
  });

  it('reads nothing from names without a code', () => {
    const read = plain.filter((name) => parseCode(name) !== null).length;
    const found = plain.filter((name) => extractCodes(name).length > 0).length;
    report(
      `names without a code: ${NEGATIVES}; read as one ${percent(read, NEGATIVES)} (parseCode), ${percent(found, NEGATIVES)} (extractCodes)`,
    );
    expect(read).toBe(0);
    expect(found).toBe(0);
    expect(measured('Names without a code')).toContain(`${thousands(NEGATIVES)} camera files`);
    expect(measured('Names without a code')).toContain(`${percent(read, NEGATIVES)} read as a code`);
  });

  it('cannot tell a word and a number from a code, unless it is told the labels', () => {
    const readings = words.map((name) => parseCode(name));
    const read = readings.filter((parsed) => parsed !== null).length;
    const sure = readings.filter((parsed) => parsed !== null && parsed.confidence >= 0.8).length;
    const labels = new Set(samples.map((sample) => sample.key.slice(0, sample.key.lastIndexOf('-'))));
    const strict = { labels, onlyKnownLabels: true };
    const readStrict = words.filter((name) => parseCode(name, strict) !== null).length;
    const rightStrict = samples.filter((sample) => parseCode(sample.text, strict)?.key === sample.key).length;
    report(
      `a word and a number ("room 204"): ${WORDS}; read as a code ${percent(read, WORDS)}, at 0.8 or more ${percent(sure, WORDS)}; with the ${labels.size} labels of the corpus and onlyKnownLabels ${percent(readStrict, WORDS)}, names with a code still right ${percent(rightStrict, POSITIVES)}`,
    );
    // The limit is real and documented: these bounds only keep the README honest.
    expect(read / WORDS).toBeGreaterThan(0.8);
    expect(read / WORDS).toBeLessThan(0.95);
    // Words of seven letters and more ("meeting", "lecture") stay below 0.8: see long-label.
    expect(sure / WORDS).toBeGreaterThan(0.4);
    expect(sure / WORDS).toBeLessThan(0.55);
    expect(readStrict).toBe(0);
    expect(rightStrict).toBe(POSITIVES);
    expect(measured('A word and a number')).toContain(
      `${thousands(WORDS)} (\`room 204\`, \`meeting-012\`): ${percent(read, WORDS)} read as a code, ${percent(sure, WORDS)} at 0.8 or more; with the ${thousands(labels.size)} labels of the corpus and \`onlyKnownLabels\` ${percent(readStrict, WORDS)}, and the names with a code still ${percent(rightStrict, POSITIVES)} right`,
    );
    expect(readme).toContain(
      `${percent(read, WORDS)} of such names are read as a code, ${percent(sure, WORDS)} at 0.8 or more`,
    );
  });

  it('is read quickly', () => {
    for (const sample of samples.slice(0, 2000)) parseCode(sample.text);
    const characters = samples.reduce((sum, sample) => sum + sample.text.length, 0);
    const started = Date.now();
    for (const sample of samples) parseCode(sample.text);
    const parseMs = Date.now() - started;
    const page = samples.map((sample) => sample.text).join('\n');
    const startedExtract = Date.now();
    const found = extractCodes(page).length;
    const extractMs = Date.now() - startedExtract;
    const names = samples.map((sample) => sample.text);
    const startedGroup = Date.now();
    const groups = groupByWork(names).groups.length;
    const groupMs = Date.now() - startedGroup;
    report(
      `time: parseCode ${((parseMs / POSITIVES) * 1000).toFixed(1)} µs a name (mean ${(characters / POSITIVES).toFixed(0)} characters); extractCodes ${extractMs} ms for ${page.length} characters holding ${found} codes; groupByWork ${groupMs} ms for ${POSITIVES} names in ${groups} groups`,
    );
    // Loose bounds: a slow machine must pass, a quadratic mistake must not.
    expect(parseMs / POSITIVES).toBeLessThan(0.5);
    expect(extractMs).toBeLessThan(5000);
    expect(groupMs).toBeLessThan(10000);
  });

  it('finds people quickly', () => {
    const random = createRandom(SEED + 1);
    const kana = 'かきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろ';
    const people: Person[] = Array.from({ length: 10_000 }, (_, i) => ({
      id: `p${i}`,
      name: `演员${i}`,
      aliases: [
        { name: `${random.string(kana, 3)} ${random.string(kana, 3)}`, kind: 'reading' },
        { name: `Yanyuan ${i}`, kind: 'romanisation' },
      ],
    }));
    const startedBuild = Date.now();
    const index = createPersonIndex(people);
    const buildMs = Date.now() - startedBuild;
    const lookups = 100_000;
    let hits = 0;
    const startedLookup = Date.now();
    for (let i = 0; i < lookups; i++) {
      const person = people[i % people.length]!;
      const name = i % 2 === 0 ? person.aliases[0]!.name : person.name;
      if (index.lookup(name).some((match) => match.person === person)) hits++;
    }
    const lookupMs = Date.now() - startedLookup;
    report(
      `people: an index of ${index.size} built in ${buildMs} ms; a lookup ${((lookupMs / lookups) * 1000).toFixed(1)} µs`,
    );
    expect(hits).toBe(lookups);
    expect(buildMs).toBeLessThan(5000);
    expect(lookupMs / lookups).toBeLessThan(0.5);
  });
});
