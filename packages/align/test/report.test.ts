import { describe, expect, it } from 'vitest';
import {
  activityFromPcm,
  align,
  alignPiecewise,
  encodeActivity,
  globalOffset,
  type AlignmentAction,
  type AlignmentReason,
} from '../src/index';
import { REPORT, REPORT_SPEED_ONLY, now, print } from './support/env';
import {
  compose,
  createRandom,
  minutes,
  randomDialogue,
  seconds,
  shifted,
  synthVoice,
  withInsertion,
  withJitter,
  withRemoval,
} from './support/synth';
import {
  CUT_KINDS,
  asMap,
  firstApply,
  makeCut,
  makeFiller,
  makeFilm,
  runTrial,
  sharedOpening,
  sparseStrangers,
  type TrialOptions,
  type TrialResult,
} from './support/trials';

/*
 * The measurements quoted in the README. Skipped in the normal run:
 *
 *   ALIGN_REPORT=1 pnpm exec vitest run packages/align/test/report.test.ts --disableConsoleIntercept
 *
 * prints the tables (about ten minutes); `ALIGN_REPORT=speed` prints the timings only. Without
 * `--disableConsoleIntercept` vitest may keep the printed tables to itself.
 */

const percent = (part: number, whole: number, digits = 1) =>
  whole > 0 ? `${((100 * part) / whole).toFixed(digits)}%` : 'n/a';
const quantile = (values: number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : Number.NaN;
};

interface Tally {
  trials: number;
  actions: Record<AlignmentAction, number>;
  /** Applied, and at least 98% of the speech in place. */
  appliedRight: number;
  appliedWrong: number;
  present: number;
  placed: number;
  misplaced: number;
  lost: number;
  removed: number;
  kept: number;
  worstPlaced: number;
  offsetErrors: number[];
  times: number[];
  psr: number[];
}

function tally(seedPrefix: string, trials: number, options: TrialOptions, keep?: (t: TrialResult) => boolean): Tally {
  const out: Tally = {
    trials: 0,
    actions: { apply: 0, ask: 0, reject: 0 },
    appliedRight: 0,
    appliedWrong: 0,
    present: 0,
    placed: 0,
    misplaced: 0,
    lost: 0,
    removed: 0,
    kept: 0,
    worstPlaced: 1,
    offsetErrors: [],
    times: [],
    psr: [],
  };
  for (let trial = 0; trial < trials; trial++) {
    const outcome = runTrial(`${seedPrefix}-${trial}`, options);
    if (keep && !keep(outcome)) continue;
    const { result, score } = outcome;
    out.trials++;
    out.actions[result.decision.action]++;
    const right = options.kind !== 'wrong' && outcome.placed >= 0.98;
    if (result.decision.action === 'apply') {
      if (right) out.appliedRight++;
      else out.appliedWrong++;
    }
    out.present += score.present;
    out.placed += score.placed;
    out.misplaced += score.misplaced;
    out.lost += score.lost;
    out.removed += score.removed;
    out.kept += score.kept;
    out.worstPlaced = Math.min(out.worstPlaced, outcome.placed);
    if (result.global && outcome.trueOffsetMs !== null) {
      out.offsetErrors.push(Math.abs(result.global.offsetMs - outcome.trueOffsetMs));
    }
    if (result.global) out.psr.push(result.global.psr);
    out.times.push(outcome.elapsedMs);
  }
  return out;
}

/** Different films made to look alike, the client loop, and the shortest stretch that is found. */
function lookAlikeSections(lines: string[], flush: () => void): void {
  lines.push('', '### A different film made to look alike (one check)', '');
  lines.push(
    "Sparse: two unrelated films of 100 minutes with the dialogue density given. Shared opening: two different films behind the same opening material (a distributor's ident) of the length given.",
    '',
    '| Set-up | Audio | Trials | Rejected | Asked | Applied | Most common reason |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  const lookAlike = (label: string, make: (trial: number) => { reference: Uint8Array; local: Uint8Array }) => {
    for (const firstMinutes of [5, 10, 20, 0]) {
      const actions: Record<AlignmentAction, number> = { apply: 0, ask: 0, reject: 0 };
      const reasons = new Map<AlignmentReason, number>();
      const trials = 100;
      for (let trial = 0; trial < trials; trial++) {
        const { reference, local } = make(trial);
        const excerpt = firstMinutes ? local.subarray(0, minutes(firstMinutes)) : local;
        const { decision } = align(asMap(reference), asMap(excerpt));
        actions[decision.action]++;
        reasons.set(decision.reason, (reasons.get(decision.reason) ?? 0) + 1);
      }
      const common = [...reasons].sort((a, b) => b[1] - a[1])[0];
      lines.push(
        `| ${label} | ${firstMinutes ? `${firstMinutes} min` : 'whole'} | ${trials} | ${actions.reject} | ${actions.ask} | ${actions.apply} | ${common ? `\`${common[0]}\`` : ''} |`,
      );
    }
  };
  for (const density of [0.02, 0.03, 0.05]) {
    lookAlike(`sparse, ${density * 100}%`, (trial) => sparseStrangers(`report-sparse-${density}-${trial}`, density));
  }
  for (const length of [60, 120, 180]) {
    lookAlike(`shared opening, ${length} s`, (trial) => sharedOpening(`report-opening-${length}-${trial}`, length));
  }

  flush();
  lines.push('', '### Checked once a minute (the loop in "Use")', '');
  lines.push(
    'The first `apply` of `align` run once a minute on the audio decoded so far, up to 20 minutes.',
    '',
    '| From | File | Trials | Applied | Applied and wrong | Minute of the first apply, median (max) |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const fromMinutes of [5, 10]) {
    const files: Array<[string, (trial: number) => { reference: Uint8Array; local: Uint8Array; lag?: number }]> = [
      [
        'the film: offset or intro',
        (trial) => {
          const random = createRandom(`report-loop-${trial}`);
          const film = makeFilm(random);
          const cut = makeCut(random, film, trial % 2 ? 'intro' : 'offset');
          const first = cut.truth.find((segment) => segment.lag !== null)!;
          return { reference: film, local: cut.frames, lag: first.lag! };
        },
      ],
      [
        'another film',
        (trial) => {
          const random = createRandom(`report-loop-other-${trial}`);
          return { reference: makeFilm(random), local: makeFilm(random) };
        },
      ],
      ['sparse, 3%', (trial) => sparseStrangers(`report-loop-sparse-${trial}`, 0.03)],
      ['shared opening, 60 s', (trial) => sharedOpening(`report-loop-opening-60-${trial}`, 60)],
      ['shared opening, 180 s', (trial) => sharedOpening(`report-loop-opening-180-${trial}`, 180)],
    ];
    for (const [label, make] of files) {
      const trials = 50;
      const at: number[] = [];
      let wrong = 0;
      for (let trial = 0; trial < trials; trial++) {
        const { reference, local, lag } = make(trial);
        const applied = firstApply(reference, local, fromMinutes, 20);
        if (!applied) continue;
        at.push(applied.minute);
        const right = lag !== undefined && applied.result.segments.every((segment) => segment.offsetMs === lag * 10);
        if (!right) wrong++;
      }
      lines.push(
        `| ${fromMinutes} min | ${label} | ${trials} | ${at.length} | ${wrong} | ${at.length ? `${quantile(at, 0.5)} (${quantile(at, 1)})` : '-'} |`,
      );
    }
  }

  flush();
  lines.push('', '### A short stretch at an offset of its own', '');
  lines.push(
    'The opening of a 90-minute film (15 s to 2 min of it), then 60 s of other material, then the rest of the film: is the opening given its own segment, by how much it speaks?',
    '',
    '| Speech in the opening | Trials | Found |',
    '| --- | --- | --- |',
  );
  {
    const found = new Map<string, [number, number]>();
    const buckets: Array<[number, number, string]> = [
      [0, 5, 'under 5 s'],
      [5, 10, '5 to 10 s'],
      [10, 20, '10 to 20 s'],
      [20, Infinity, '20 s and more'],
    ];
    for (let trial = 0; trial < 40; trial++) {
      const random = createRandom(`report-opening-${trial}`);
      const film = makeFilm(random);
      for (const openingSeconds of [15, 30, 45, 60, 90, 120]) {
        const at = seconds(openingSeconds);
        const cut = withInsertion(film, at, makeFiller(random, 60, 60));
        const { segments } = alignPiecewise(asMap(film), asMap(cut.frames));
        let speech = 0;
        for (let frame = 0; frame < at; frame++) speech += film[frame]!;
        const label = buckets.find(([low, high]) => speech / 100 >= low && speech / 100 < high)![2];
        const counts = found.get(label) ?? [0, 0];
        counts[0]++;
        if (segments.length > 1 && segments[0]!.offsetMs === 0) counts[1]++;
        found.set(label, counts);
      }
    }
    for (const [, , label] of buckets) {
      const [trials, hits] = found.get(label) ?? [0, 0];
      lines.push(`| ${label} | ${trials} | ${percent(hits, trials, 0)} |`);
    }
  }
}

/** The same film, through a detector that misses phrases, invents others and moves every edge. */
function disagreementSection(lines: string[]): void {
  lines.push('', '### A local map that disagrees in whole phrases', '');
  lines.push(
    'Mild: every edge moved by up to 30 ms, one phrase in ten missed and as many invented. Heavy: 100 ms, one in four. Cut: offset, -30 s to +120 s. "Applied and wrong": an offset more than 50 ms from the truth.',
    '',
    '| Disagreement | Audio | Trials | Applied | Asked | Gave up | Applied and wrong |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const [label, edgeFrames, share] of [
    ['mild', 3, 0.1],
    ['heavy', 10, 0.25],
  ] as const) {
    for (const firstMinutes of [5, 10, 20, 0]) {
      const actions: Record<AlignmentAction, number> = { apply: 0, ask: 0, reject: 0 };
      let wrong = 0;
      const trials = 60;
      for (let trial = 0; trial < trials; trial++) {
        const random = createRandom(`report-jitter-${label}-${firstMinutes}-${trial}`);
        const film = makeFilm(random);
        const cut = makeCut(random, film, 'offset');
        const lag = cut.truth.find((segment) => segment.lag !== null)!.lag!;
        const excerpt = firstMinutes ? cut.frames.subarray(0, minutes(firstMinutes)) : cut.frames;
        const local = withJitter(random, excerpt, { edgeFrames, missed: share, invented: share });
        const result = align(asMap(film), asMap(local));
        actions[result.decision.action]++;
        const right = result.segments.every(
          (segment) => segment.offsetMs !== null && Math.abs(segment.offsetMs - lag * 10) <= 50,
        );
        if (result.decision.action === 'apply' && !right) wrong++;
      }
      lines.push(
        `| ${label} | ${firstMinutes ? `${firstMinutes} min` : 'whole'} | ${trials} | ${percent(actions.apply, trials, 0)} | ${percent(actions.ask, trials, 0)} | ${percent(actions.reject, trials, 0)} | ${wrong} |`,
      );
    }
  }
}

describe.skipIf(!REPORT)('report', () => {
  it('measures accuracy and speed on synthetic films', { timeout: 3_600_000 }, () => {
    // Printed section by section, so that a run that is cut short still shows what it measured.
    let printed = 0;
    const lines: string[] = [];
    const flush = () => {
      print(lines.slice(printed).join('\n'));
      printed = lines.length;
    };
    const noises = REPORT_SPEED_ONLY ? [] : [0, 0.1];

    lines.push('### Whole file', '');
    lines.push(
      '| Cut | Noise | Trials | Applied | Speech in place | Worst film | Misplaced | Declared missing | Removed speech still shown | Time, median (max) |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const kind of CUT_KINDS) {
      for (const noise of noises) {
        const t = tally(`whole-${kind}`, 100, { kind, noise });
        lines.push(
          `| ${kind} | ${noise * 100}% | ${t.trials} | ${percent(t.actions.apply, t.trials, 0)} (wrong: ${t.appliedWrong}) | ${percent(t.placed, t.present, 3)} | ${(100 * t.worstPlaced).toFixed(1)}% | ${percent(t.misplaced, t.present, 3)} | ${percent(t.lost, t.present, 3)} | ${percent(t.kept, t.removed, 2)} | ${quantile(t.times, 0.5).toFixed(0)} ms (${quantile(t.times, 1).toFixed(0)} ms) |`,
        );
      }
    }

    flush();
    lines.push('', '### Global offset alone (cuts: offset and intro)', '');
    lines.push(
      '| Noise | Trials | Exact to the frame | Within 50 ms | Largest error |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const noise of noises) {
      const errors = [
        ...tally('whole-offset', 100, { kind: 'offset', noise }).offsetErrors,
        ...tally('whole-intro', 100, { kind: 'intro', noise }).offsetErrors,
      ];
      lines.push(
        `| ${noise * 100}% | ${errors.length} | ${percent(errors.filter((e) => e === 0).length, errors.length)} | ${percent(errors.filter((e) => e <= 50).length, errors.length)} | ${quantile(errors, 1)} ms |`,
      );
    }

    flush();
    lines.push('', '### Only the first minutes of the local audio (cut: offset, -30 s to +120 s)', '');
    lines.push(
      '| Audio | Noise | Trials | Offset right | Applied | Asked | Gave up | Applied and wrong |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const firstMinutes of [2, 5, 10, 20]) {
      for (const noise of noises) {
        // Only trials in which at least a minute of the film is inside the excerpt at all.
        const t = tally(
          `first-${firstMinutes}`,
          200,
          { kind: 'offset', firstMinutes, noise },
          (o) => o.filmMinutes >= 1,
        );
        lines.push(
          `| ${firstMinutes} min | ${noise * 100}% | ${t.trials} | ${percent(t.offsetErrors.filter((e) => e <= 50).length, t.trials)} | ${percent(t.actions.apply, t.trials)} | ${percent(t.actions.ask, t.trials)} | ${percent(t.actions.reject, t.trials)} | ${t.appliedWrong} |`,
        );
      }
    }

    flush();
    lines.push('', '### A different film', '');
    lines.push(
      '| Audio | Noise | Trials | Rejected | Asked | Applied | Largest peak-to-sidelobe ratio |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const firstMinutes of [0, 20, 10, 5, 2]) {
      for (const noise of noises) {
        const t = tally(`wrong-${firstMinutes}`, 300, { kind: 'wrong', firstMinutes, noise });
        lines.push(
          `| ${firstMinutes ? `${firstMinutes} min` : 'whole'} | ${noise * 100}% | ${t.trials} | ${percent(t.actions.reject, t.trials)} | ${t.actions.ask} | ${t.actions.apply} | ${quantile(t.psr, 1).toFixed(1)} |`,
        );
      }
    }

    flush();
    // The sections below have no timings: the speed-only run leaves them out.
    if (!REPORT_SPEED_ONLY) {
      lookAlikeSections(lines, flush);
      flush();
      disagreementSection(lines);
    }
    flush();
    lines.push('', '### Speed', '');
    const time = (run: () => void, runs: number) => {
      run();
      const times: number[] = [];
      for (let i = 0; i < runs; i++) {
        const started = now();
        run();
        times.push(now() - started);
      }
      return quantile(times, 0.5);
    };
    const random = createRandom('report-speed');
    lines.push('| What | Time (median) |', '| --- | --- |');
    for (const length of [60, 120, 180]) {
      const film = randomDialogue(random, { frames: minutes(length), density: 0.15 });
      const cut = compose(withRemoval(film, minutes(length * 0.6), minutes(length * 0.6 + 3)), (frames) =>
        shifted(frames, seconds(41)),
      );
      const a = asMap(film);
      const b = asMap(cut.frames);
      lines.push(
        `| \`globalOffset\`, ${length} min against ${length} min | ${time(() => globalOffset(a, b), 15).toFixed(0)} ms |`,
      );
      lines.push(
        `| \`align\` (offset, a removed scene), ${length} min | ${time(() => align(a, b), 15).toFixed(0)} ms |`,
      );
      if (length === 120) {
        const part = asMap(cut.frames.subarray(0, minutes(10)));
        lines.push(
          `| \`align\`, first 10 min against ${length} min | ${time(() => align(a, part), 15).toFixed(0)} ms |`,
        );
        const text = encodeActivity(a);
        lines.push(`| (size of the packed two-hour map, base64) | ${(text.length / 1024).toFixed(1)} KB |`);
      }
    }
    for (const rate of [16_000, 48_000]) {
      const samples = synthVoice('report', rate, 120_000, [
        [5000, 20_000],
        [40_000, 70_000],
        [90_000, 110_000],
      ]);
      const perHour = time(() => activityFromPcm(samples, rate), 5) * 30;
      lines.push(`| \`activityFromPcm\`, one hour of audio at ${rate / 1000} kHz | ${(perHour / 1000).toFixed(2)} s |`);
    }

    flush();
    expect(lines.length).toBeGreaterThan(10);
  });
});
