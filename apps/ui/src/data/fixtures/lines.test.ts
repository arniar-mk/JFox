import { hasFlag } from '@jfox/subtitle-core';
import { describe, expect, it } from 'vitest';
import { getFixtureCatalog } from './catalog';
import { generateCues, MAX_LINE_USES } from './cues';
import { DEMO_SCENES, isChoice, UNCLEAR_LINE } from './lines';

const catalog = getFixtureCatalog();
const packages = [...catalog.packages.values()];
const speech = (pack: (typeof packages)[number]) =>
  pack.cues.filter((cue) => !hasFlag(cue, 'song') && !hasFlag(cue, 'sign') && !hasFlag(cue, 'unclear'));

/** Titles (not episodes) with a line containing `word`, and how many such lines each has. */
function saying(word: string): Map<string, number> {
  const titles = new Map<string, number>();
  for (const pack of packages) {
    const n = pack.cues.filter((cue) => cue.text.zh?.includes(word)).length;
    if (n > 0) titles.set(pack.unit.titleId, (titles.get(pack.unit.titleId) ?? 0) + n);
  }
  return titles;
}

describe('demo dialogue', () => {
  it('has at least 150 lines in scenes of 8 to 15, each said one way only', () => {
    const lines = DEMO_SCENES.flat();
    expect(lines.length).toBeGreaterThanOrEqual(150);
    for (const scene of DEMO_SCENES) {
      expect(scene.length).toBeGreaterThanOrEqual(8);
      expect(scene.length).toBeLessThanOrEqual(15);
    }
    const said = lines
      .filter((line) => line !== UNCLEAR_LINE)
      .flatMap((line) => (isChoice(line) ? line.variants : [line]))
      .map(([zh]) => zh);
    expect(new Set(said).size).toBe(said.length);
  });

  it('uses no line more than three times in a film or an episode', () => {
    for (const pack of packages) {
      const uses = new Map<string, number>();
      for (const cue of speech(pack))
        uses.set(cue.text.zh ?? cue.text.ja!, (uses.get(cue.text.zh ?? cue.text.ja!) ?? 0) + 1);
      expect(Math.max(...uses.values()), playableKeyOf(pack)).toBeLessThanOrEqual(MAX_LINE_USES);
    }
  });

  it('opens each title on its own conversation', () => {
    const openings = packages.map((pack) =>
      speech(pack)
        .slice(0, 3)
        .map((cue) => cue.text.ja ?? cue.text.zh)
        .join('|'),
    );
    // Twenty scenes for thirty units: a few share an opening scene, most do not.
    expect(new Set(openings).size).toBeGreaterThan(packages.length / 2);
    const demo = catalog.packages.get('JFX-204')!;
    const episode = catalog.packages.get('ani-yoru-no-eki#ep-03')!;
    expect(
      speech(demo)
        .slice(0, 5)
        .map((cue) => cue.text.ja),
    ).not.toEqual(
      speech(episode)
        .slice(0, 5)
        .map((cue) => cue.text.ja),
    );
  });

  it('keeps a phrase people search for in a few titles, not in all', () => {
    const reunion = saying('好久不见');
    expect(reunion.size).toBeGreaterThanOrEqual(3);
    expect(reunion.size).toBeLessThanOrEqual(6);
    // Find's screenshots look for it among 演员甲's films and among animation.
    expect(reunion.has('JFX-209')).toBe(true);
    expect([...reunion.keys()].some((id) => catalog.records.get(id)?.kind === 'animation')).toBe(true);

    const train = saying('电车');
    expect(train.size).toBeGreaterThanOrEqual(1);
    expect(train.size).toBeLessThanOrEqual(3);
    // The player's screenshot searches the demo film for it.
    expect(train.has('JFX-204')).toBe(true);
  });

  it('keeps the timing of the cues whatever the words', () => {
    const options = {
      seed: 5,
      durationMs: 60 * 60_000,
      languages: ['zh', 'ja'],
      silence: [20, 90],
      conversations: 'varied',
    } as const;
    const times = (cues: ReturnType<typeof generateCues>) => cues.map((cue) => [cue.start, cue.end]);
    const plain = generateCues(options);
    const titled = generateCues({ ...options, unit: { titleId: 'JFX-204' } });
    expect(times(titled)).toEqual(times(plain));
    expect(titled.map((cue) => cue.text.zh)).not.toEqual(plain.map((cue) => cue.text.zh));
  });
});

function playableKeyOf(pack: (typeof packages)[number]): string {
  return `${pack.unit.titleId}#${pack.unit.episodeId ?? ''}`;
}
