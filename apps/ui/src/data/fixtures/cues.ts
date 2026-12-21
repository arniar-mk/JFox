import type { Cue, CueFlag, LanguageCode } from '@jfox/subtitle-core';
import { createRandom, hashString } from '../../lib/random';
import { DEMO_SCENES, isChoice, UNCLEAR_LINE, type DemoLine, type SceneLine } from './lines';

export interface CueGeneratorOptions {
  readonly seed: number;
  readonly durationMs: number;
  readonly languages: readonly LanguageCode[];
  /** Range of silence between conversations, seconds. */
  readonly silence: readonly [min: number, max: number];
  /**
   * `short`: every conversation has 3 to 8 lines (the demo film's brief).
   * `varied`: mostly short exchanges with the occasional long scene of up to
   * 40 lines, as films tend to go.
   */
  readonly conversations: 'short' | 'varied';
  /** Seconds before the first line. Default 70 to 120. */
  readonly leadIn?: readonly [min: number, max: number];
  /**
   * Animation: an opening song near the start and a sign now and then. The
   * song is one long cue flagged `song`, with ordinary lines after it.
   */
  readonly episode?: boolean;
  /**
   * The title (and episode) the cues are for. It picks the scene the
   * dialogue opens on and which way a `LineChoice` goes for the title, so
   * two films never run the same exchange at the same point. Without it
   * both follow `seed`.
   */
  readonly unit?: { readonly titleId: string; readonly episodeId?: string | null };
}

/** No line is said more than this many times in one film (or one episode). */
export const MAX_LINE_USES = 3;

/** Every line of every scene in order, and where each scene starts in that list. */
const LINES: readonly SceneLine[] = DEMO_SCENES.flat();
const SCENE_STARTS: readonly number[] = DEMO_SCENES.map((_, i) =>
  DEMO_SCENES.slice(0, i).reduce((sum, scene) => sum + scene.length, 0),
);

/** FNV-1a, finished with a mix so that ids a letter apart land far apart. */
function spread(text: string): number {
  let h = hashString(text);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The way a title says a line: the line itself, or the variant its hash picks. */
export function lineFor(line: SceneLine, titleKey: string): DemoLine {
  if (!isChoice(line)) return line;
  return line.variants[spread(`${line.choice}:${titleKey}`) % line.variants.length]!;
}

/** The scene a title's (or an episode's) dialogue opens on. */
export function openingScene(unit: { titleId: string; episodeId?: string | null }): number {
  return spread(`${unit.titleId}#${unit.episodeId ?? ''}`) % DEMO_SCENES.length;
}

const LANGUAGE_COLUMN: Readonly<Record<string, 0 | 1 | 2>> = { zh: 0, ja: 1, en: 2 };
const SONG_LINE = ['♪ 片头曲 ♪', '♪ オープニング ♪', '♪ Opening theme ♪'] as const;
const SIGN_LINE = ['（站牌：夜之车站）', '（看板：夜の駅）', '(Sign: Night Station)'] as const;

function textFor(
  source: readonly [string, string, string],
  languages: readonly LanguageCode[],
): Record<string, string> {
  const text: Record<string, string> = {};
  for (const language of languages) {
    const column = LANGUAGE_COLUMN[language];
    if (column !== undefined) text[language] = source[column];
  }
  return text;
}

/**
 * Generates a film's (or an episode's) worth of cues: conversations of
 * several lines, each line 2 to 6 seconds, separated by stretches with no
 * dialogue. The words walk the demo scenes in order from the unit's opening
 * scene; no line is used more than `MAX_LINE_USES` times. Deterministic.
 */
export function generateCues(options: CueGeneratorOptions): Cue[] {
  const random = createRandom(options.seed);
  const total = options.durationMs / 1000;
  const [silenceMin, silenceMax] = options.silence;
  const [leadMin, leadMax] = options.leadIn ?? [70, 120];
  const tail = Math.min(200, total * 0.08);
  const cues: Cue[] = [];
  let t = leadMin + random() * (leadMax - leadMin);
  // Drawn either way, so the timing (and with it every band) does not depend on the words.
  const draw = random();
  const scene = options.unit ? openingScene(options.unit) : Math.floor(draw * DEMO_SCENES.length);
  const titleKey = options.unit?.titleId ?? `seed:${options.seed}`;
  // The scenes in order from the opening one, round again when they run out; a line used up is skipped.
  const uses = new Uint8Array(LINES.length);
  let at = SCENE_STARTS[scene]!;
  const nextLine = (): DemoLine | null => {
    for (let step = 0; step < LINES.length; step++) {
      const index = (at + step) % LINES.length;
      if (uses[index]! >= MAX_LINE_USES) continue;
      uses[index]!++;
      at = index + 1;
      return lineFor(LINES[index]!, titleKey);
    }
    return null;
  };
  let conversation = 0;

  if (options.episode) {
    // The opening: 88 seconds of song, after a short cold open.
    const flags: CueFlag[] = ['song'];
    cues.push({ start: 20_000, end: 108_000, text: textFor(SONG_LINE, options.languages), flags });
    t = Math.max(t, 112 + random() * 10);
  }

  speech: while (t < total - tail) {
    const count =
      options.conversations === 'short' ? 3 + Math.floor(random() * 6) : 3 + Math.floor(random() ** 2.2 * 38);
    if (options.episode && conversation === 1) {
      const flags: CueFlag[] = ['sign'];
      cues.push({
        start: Math.round(t * 1000),
        end: Math.round((t + 3) * 1000),
        text: textFor(SIGN_LINE, options.languages),
        flags,
      });
      t += 3.6;
    }
    for (let i = 0; i < count && t < total - 30; i++) {
      const length = 2 + 4 * random() ** 1.5;
      const source = nextLine();
      if (!source) break speech;
      cues.push({
        start: Math.round(t * 1000),
        end: Math.round((t + length) * 1000),
        text: textFor(source, options.languages),
        ...(source === UNCLEAR_LINE ? { flags: ['unclear'] as const } : {}),
      });
      t += length + 0.5 + random() * 2.6;
    }
    t += silenceMin + random() * (silenceMax - silenceMin);
    conversation++;
  }
  return cues;
}

/** Average seconds of speech, and of elapsed time, in one `varied` conversation. */
const SPEECH_PER_CONVERSATION = 51.8;
const SPAN_PER_CONVERSATION = 75.9;

/** Silence range that makes dialogue about `share` (0..1) of the runtime with `varied` conversations. */
export function silenceForShare(share: number): readonly [number, number] {
  const mean = Math.max(12, SPEECH_PER_CONVERSATION / share - SPAN_PER_CONVERSATION);
  return [mean * 0.32, mean * 1.68];
}
