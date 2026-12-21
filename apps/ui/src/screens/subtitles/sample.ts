import { formatSrtTime } from '@jfox/subtitle-core';
import { generateCues, silenceForShare } from '../../data/fixtures/cues';

/*
 * A subtitle file for the tests: a film's worth of the demo dialogue as
 * SubRip, named after a fixture title the library has nothing for, with five
 * of the mistakes hand-made files carry. Fictional, like every fixture.
 */

export const SAMPLE_FILENAME = 'JFX-240 海边旅馆.zh.srt';
const SAMPLE_MINUTES = 108;

/** What the parser is expected to report for the sample. */
export const SAMPLE_PROBLEMS = { skipped: 3, repaired: 2 } as const;

/** Blocks (0-based) that are broken on purpose, and how. */
const BAD_TIMECODE = 12;
const EMPTY_TEXT = 47;
const ORPHAN_TEXT = 90;
const NO_SEPARATOR = 150;
const ENDS_BEFORE_START = 200;

export function buildSampleSrt(): string {
  const cues = generateCues({
    seed: 240,
    durationMs: SAMPLE_MINUTES * 60_000,
    languages: ['zh'],
    silence: silenceForShare(0.12),
    conversations: 'varied',
  });
  let out = '';
  cues.forEach((cue, index) => {
    const text = cue.text.zh ?? '';
    let timing = `${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}`;
    let body = text;
    if (index === BAD_TIMECODE) timing = timing.replace(/^\d\d:\d/, '00:x');
    if (index === EMPTY_TEXT) body = '';
    if (index === ORPHAN_TEXT) body = `${text}\n\n（门外的脚步声）`;
    if (index === ENDS_BEFORE_START) timing = `${formatSrtTime(cue.end)} --> ${formatSrtTime(cue.start)}`;
    out += `${index + 1}\n${timing}\n${body}\n`;
    if (index !== NO_SEPARATOR) out += '\n';
  });
  return out;
}
