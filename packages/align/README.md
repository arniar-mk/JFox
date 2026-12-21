# @jfox/align

Fits a published subtitle to a different cut of the same film without speech recognition. The publisher stores, with the subtitle package, a map of where the reference audio is active. The client computes the same map from the audio the user is playing. The two maps are compared: one offset for the whole file, or one per stretch when material was inserted or removed. Pure TypeScript, no dependencies, no DOM, no Node.

## API

Times are milliseconds. An offset is what `toSubtitleTime(mediaMs, offsetMs)` in `@jfox/subtitle-core` expects: local time = reference time + offset; positive when the subtitles must appear later on this file.

```ts
type Interval = readonly [start: number, end: number];           // same shape as in subtitle-core
interface ActivityMap { hopMs: number; frames: Uint8Array }      // one byte per 10 ms: 1 active, 0 not
type ActivityInput = ActivityMap | readonly Interval[];          // every alignment function takes either

// 1. The activity map: publisher and client run the same code
activityFromPcm(samples: Float32Array, sampleRate: number): ActivityMap
createActivityDetector(sampleRate): { push(chunk: Float32Array): void; snapshot(): ActivityMap; frameCount; sampleRate }
encodeActivity(map): string                    decodeActivity(text): ActivityMap | null     // base64 of run lengths
packActivity(map): Uint8Array                  unpackActivity(bytes): ActivityMap | null
activityFromIntervals(intervals, durationMs?): ActivityMap
activityToIntervals(map): Interval[]           activityDensity(map): number           activityDurationMs(map): number

// 2. One offset for the whole file
globalOffset(reference, local, options?): GlobalOffset | null
//   { offsetMs, confidence, psr, correlation, overlapMs, runnerUp: OffsetCandidate | null, candidates }
//   options: { minOffsetMs?, maxOffsetMs?, minOverlapMs?, referenceDurationMs?, localDurationMs? }

// 3. An offset per stretch: inserted and removed material
alignPiecewise(reference, local, options?): PiecewiseAlignment
//   { segments: { refStartMs, refEndMs, offsetMs: number | null, matched: number | null }[],
//     correlation, matched, comparedMs, comparedSpeechMs,
//     confirming: Fit, judgedMinutes, contradictedMinutes, global }
//   Fit: { comparedMs, referenceSpeechMs, localSpeechMs, matchedSpeechMs, correlation }
//   options: the above, plus { global?, splitPenaltyMs? }

// 4. Apply, ask the user, or give up
decideAlignment(alignment): { action: 'apply' | 'ask' | 'reject'; reason: AlignmentReason }
//   apply: 'confident'
//   ask: 'weak-peak' | 'poor-fit' | 'little-speech' | 'one-stretch' | 'many-splits' | 'ambiguous'
//   reject: 'no-signal' | 'no-match' | 'contradicted'
align(reference, local, options?): Alignment   // 2, 3 and 4 in one call: the piecewise result plus `decision`

// 5. Applying a result
applyAlignment(cues, segments, { durationMs?, minCueMs? }?): { cues; dropped: number }
alignBand(band, segments, { durationMs? }?): Interval[]          // the dialogue band of the file being played
toLocalTime(segments, referenceMs): number | null                // null: that moment was cut out
toReferenceTime(segments, localMs): number | null                // null: inserted material plays there
```

Also exported: every threshold as a named constant (listed under "Constants"), `confidenceFromPsr`, `countSplits`, and the FFT (`createFftPlan`, `fft`, `inverseFft`, `nextPowerOfTwo`).

No function throws. Bad input is tolerated (unsorted or overlapping intervals, samples that are not numbers, a sample rate of zero, bytes that are not a packed map) and "no answer" is `null` or an empty list of segments.

## Use

The publisher, once per reference master:

```ts
const detector = createActivityDetector(16_000);
for await (const chunk of decodeMono16k(masterAudio)) detector.push(chunk); // decoding is the caller's
pack.alignment = {
  method: 'speech-map',
  reference: { v: ACTIVITY_DETECTOR_VERSION, map: encodeActivity(detector.snapshot()) },
};
```

The client, while the audio of the file decodes (any sample rate from 8 kHz; the samples are not kept):

```ts
const reference = decodeActivity(pack.alignment.reference.map); // null: not a map of this version
const detector = createActivityDetector(audio.sampleRate);
let checked = 0;
for await (const chunk of decodeMono(file)) {
  detector.push(chunk);
  const minutes = Math.floor((detector.frameCount * ACTIVITY_HOP_MS) / 60_000);
  if (minutes < 10 || minutes === checked) continue; // from ten minutes on, once a minute
  checked = minutes;
  const result = align(reference, detector.snapshot());
  if (result.decision.action === 'apply') {
    const { cues } = applyAlignment(pack.cues, result.segments, { durationMs: clock.duration });
    const band = alignBand(pack.band, result.segments, { durationMs: clock.duration });
    break; // show cues and band with offset 0
  }
  // 'ask': show result.global.offsetMs as a suggestion with the manual nudge. 'reject': leave the file alone.
}
// Decoding ended without an 'apply' (or the file is shorter than ten minutes): align once more with all of it.
```

Not before ten minutes, and not on every chunk. Each check is another chance for a film that merely resembles this one, and the first minutes are where films resemble each other most: a distributor's ident or the same trailers in front. Checked once a minute from five minutes, a different film that shares its first three minutes with this one was applied in 10 of 50 files; from ten minutes in none, while the film itself was applied at the first or second check (see "Checked once a minute"). The detector takes about 0.1 s for ten minutes of audio at 16 kHz.

A file that only starts earlier or later gives one segment, and `segments[0].offsetMs` can go straight into `toSubtitleTime`. With the first minutes alone, a cut later in the film is not yet known: run `align` again when the whole file has been decoded.

## How it works

**Activity detector** (`detector.ts`). Samples are averaged down to about 8 kHz. Every 10 ms a 16 ms Hann window goes through a 128-point FFT and two numbers are kept: the level of the 300-3000 Hz band and its spectral flatness. A frame is active when the level is 9 dB above the local floor (the 10th percentile of the level within 10 s on either side), above -60 dBFS, and the flatness is at most 0.35. Single frames are dropped, gaps up to 200 ms closed, runs under 100 ms dropped. It is not a speech detector: it marks sound in the speech band that stands out and is not noise-like, and that is all two runs over the same sound need to agree on.

- _The same everywhere._ Only `+ - * /`, comparisons and typed-array bit access are used: cosines for the window and the FFT, and the base-2 logarithm, are computed in `dmath.ts` instead of `Math.cos` and `Math.log2`, which may differ in the last bit between engines. So the same samples give the same map in Node, Chromium and WebKit by construction (run on V8 only: see "Limits"). A golden test pins the map of a fixed signal: if it changes, raise `ACTIVITY_DETECTOR_VERSION` and re-issue the reference maps.
- _Local._ A frame depends on the 10.4 s around it and on nothing else. A cut changes the map only next to the cut, and the map of the first minutes of a file is the beginning of the map of the whole file (both are tested bit for bit).
- _Streaming._ `createActivityDetector` takes chunks of any size and keeps two 4-byte numbers per frame, not the samples, in arrays that double as they fill (8.4 MB for two hours). Chunking does not change the result.
- _Volume._ The floor is relative, so gain does not matter above the gate; a gain of a power of two leaves the map bit-identical.

**Packed map** (`activity.ts`). Version byte, hop, frame count, then run lengths as varints, alternating inactive and active; base64 for JSON. Every map has exactly one packed form. The decoder checks everything and refuses a declared length beyond 24 hours.

**Global offset** (`correlate.ts`, `fft.ts`). Both maps are brought to 40 ms bins, made zero-mean and cross-correlated at every lag with a radix-2 FFT written here (one forward transform for both signals, one inverse). The cross-spectrum is weighted to keep 1-4 Hz: slower than that a map says which scenes talk, which is alike minutes apart and buries the peak in a hill; faster than that it is the exact frame of each edge, which two encodes do not share. Each lag is divided by the square root of the shared length, lags sharing less than a minute are left out, and lags sharing less than a quarter of the shorter map are weighted down. The strongest peaks are then placed to the frame by counting overlap exactly, a few frames to either side.

The **peak-to-sidelobe ratio** (PSR) is the height of the peak over the standard deviation of all other lags, both measured from their mean. `confidence` is linear in it: 0 at 8, 1 at 28. `runnerUp` is the strongest peak more than 5 s away.

**Piecewise alignment** (`piecewise.ts`). The reference is divided into cells: one phrase (pauses under 300 ms closed, at most 6 s) with half of the silence on either side. A cell placed at an offset scores the covariance of reference and local map over the cell; it may only be placed where it reaches half of a perfect score. Dynamic programming over the cells picks for each one of the candidate offsets, or none, maximising the total; a change of offset costs 8 s of perfectly matched speech, and the order of the film is enforced (after a jump back by Δ the next placed cell starts at least Δ after the last one: that stretch of the reference is what was removed). Candidate offsets are the peaks of the global correlation. A stretch too short to show there (a three-minute opening before an inserted recap) is found afterwards by correlating reference that found no place against the local audio that nothing was placed on. Each boundary is finally moved to the frame where the two sides disagree least with the local map, so an edit in the middle of a line is placed exactly.

Segments cover the reference from 0 to its end. A removed stretch is a segment with `offsetMs: null`; inserted material is the hole between the images of two segments. The first and the last segment extend to the ends of the reference: what the analysed audio has not reached keeps the last known offset.

Last, the result is weighed from the side of the local audio, against films made to look alike. A peak can rest on very little: in films of sparse dialogue, two phrases of another film fit somewhere by chance, and two films behind the same distributor's ident fit perfectly for that minute. Both stand out from a correlation that has little else in it. Two measures go with every result:

- `confirming`: the fit outside the 90 s of local audio in which the most speech lines up. For the same film it is the fit, a little shorter; for a chance fit or a shared opening there is next to nothing in it.
- `judgedMinutes`, `contradictedMinutes`: the local audio in minutes from its start. A minute in which the reference, where the segments place it, speaks for 3 s or more is judged, and contradicts the fit when less than 40% of that speech is active in the local map. So is a minute in which the file speaks for 3 s or more (in runs of at least 100 ms, as the detector makes them), and it contradicts when less than a quarter of that lies where the reference speaks: a quiet stretch of the reference does not hide a talkative other film. The file's side needs less agreement because phrases a detector invents fall into silence. Each minute counts once, so a talkative opening cannot outvote the minutes after it.

**Decision** (`decide.ts`). `reject` when nothing could be correlated (`no-signal`); when the confidence is below 0.15 or the correlation of the aligned maps below 0.2 (`no-match`); or when more than 35% of the judged minutes contradict the fit (`contradicted`: the reference speaks and the file does not follow, or the other way round). Otherwise `ask` when the confidence is below 0.3 (`weak-peak`), the correlation below 0.25 (`poor-fit`), under 8 s of reference speech was compared (`little-speech`), under 8 s of speech lines up outside the strongest 90 s or the correlation there is below 0.25 (`one-stretch`: an opening other films may share, or a film that has spoken in one scene only so far), the offset changes more than 3 times (`many-splits`), or a second peak reaches 80% of the first at an offset no segment uses (`ambiguous`: the film is in the file twice). Otherwise `apply`.

**Applying** (`apply.ts`). A cue goes with the segment that holds most of it, is moved as a whole and is cut at the end of its segment, so it never runs into inserted material or the next cue. Cues of a removed stretch, and cues outside the file, are dropped and counted. `alignBand` does the same for the dialogue band, dividing intervals at boundaries.

## Measured

Synthetic data only, generated in `test/support` from a seeded generator: films of 60 to 180 minutes with 8 to 25% dialogue in scenes of varying talkativeness; other material (intros, inserted stretches) with sound of its own. "Noise 10%" flips every tenth frame of the local map at random. "Speech in place" is the share of the film's active frames, among those present in the analysed audio, that the result puts within 50 ms of where they are. Reproduce with `ALIGN_REPORT=1 pnpm exec vitest run packages/align/test/report.test.ts --disableConsoleIntercept` (about ten minutes; `ALIGN_REPORT=speed` for the timings alone).

Machine: Apple M4 (10 cores), 16 GB, macOS 26.6, Node 25.6.1, vitest 4.1.12; measured on 14 December 2026 with other work running on the machine.

### Whole file

| Cut               | Noise | Trials | Applied         | Speech in place | Worst film | Misplaced | Declared missing | Removed speech still shown | Time, median (max) |
| ----------------- | ----- | ------ | --------------- | --------------- | ---------- | --------- | ---------------- | -------------------------- | ------------------ |
| offset            | 0%    | 100    | 100% (wrong: 0) | 100.000%        | 100.0%     | 0.000%    | 0.000%           | 0.00%                      | 53 ms (129 ms)     |
| offset            | 10%   | 100    | 100% (wrong: 0) | 100.000%        | 100.0%     | 0.000%    | 0.000%           | 0.00%                      | 50 ms (106 ms)     |
| intro             | 0%    | 100    | 100% (wrong: 0) | 100.000%        | 100.0%     | 0.000%    | 0.000%           | n/a                        | 59 ms (269 ms)     |
| intro             | 10%   | 100    | 100% (wrong: 0) | 100.000%        | 100.0%     | 0.000%    | 0.000%           | n/a                        | 56 ms (182 ms)     |
| insertion         | 0%    | 100    | 100% (wrong: 0) | 99.999%         | 100.0%     | 0.001%    | 0.000%           | n/a                        | 54 ms (118 ms)     |
| insertion         | 10%   | 100    | 100% (wrong: 0) | 99.998%         | 99.9%      | 0.002%    | 0.000%           | n/a                        | 50 ms (119 ms)     |
| removal           | 0%    | 100    | 100% (wrong: 0) | 99.999%         | 99.9%      | 0.000%    | 0.001%           | 0.64%                      | 53 ms (144 ms)     |
| removal           | 10%   | 100    | 100% (wrong: 0) | 99.998%         | 99.9%      | 0.000%    | 0.002%           | 0.08%                      | 50 ms (115 ms)     |
| removal+offset    | 0%    | 100    | 100% (wrong: 0) | 99.997%         | 99.9%      | 0.000%    | 0.003%           | 2.43%                      | 55 ms (119 ms)     |
| removal+offset    | 10%   | 100    | 100% (wrong: 0) | 99.998%         | 99.9%      | 0.000%    | 0.002%           | 0.90%                      | 53 ms (135 ms)     |
| insertion+removal | 0%    | 100    | 100% (wrong: 0) | 99.989%         | 99.7%      | 0.004%    | 0.007%           | 0.23%                      | 55 ms (125 ms)     |
| insertion+removal | 10%   | 100    | 100% (wrong: 0) | 99.990%         | 99.8%      | 0.006%    | 0.003%           | 0.14%                      | 51 ms (104 ms)     |

### Global offset alone (cuts: offset and intro)

| Noise | Trials | Exact to the frame | Within 50 ms | Largest error |
| ----- | ------ | ------------------ | ------------ | ------------- |
| 0%    | 200    | 100.0%             | 100.0%       | 0 ms          |
| 10%   | 200    | 100.0%             | 100.0%       | 0 ms          |

### Only the first minutes of the local audio (cut: offset, -30 s to +120 s)

| Audio  | Noise | Trials | Offset right | Applied | Asked | Gave up | Applied and wrong |
| ------ | ----- | ------ | ------------ | ------- | ----- | ------- | ----------------- |
| 2 min  | 0%    | 118    | 98.3%        | 2.5%    | 92.4% | 5.1%    | 0                 |
| 2 min  | 10%   | 118    | 95.8%        | 1.7%    | 78.8% | 19.5%   | 0                 |
| 5 min  | 0%    | 200    | 100.0%       | 71.5%   | 28.5% | 0.0%    | 0                 |
| 5 min  | 10%   | 200    | 100.0%       | 70.5%   | 28.5% | 1.0%    | 0                 |
| 10 min | 0%    | 200    | 100.0%       | 98.5%   | 1.5%  | 0.0%    | 0                 |
| 10 min | 10%   | 200    | 100.0%       | 98.5%   | 1.0%  | 0.5%    | 0                 |
| 20 min | 0%    | 200    | 100.0%       | 100.0%  | 0.0%  | 0.0%    | 0                 |
| 20 min | 10%   | 200    | 100.0%       | 100.0%  | 0.0%  | 0.0%    | 0                 |

### A different film

| Audio  | Noise | Trials | Rejected | Asked | Applied | Largest peak-to-sidelobe ratio |
| ------ | ----- | ------ | -------- | ----- | ------- | ------------------------------ |
| whole  | 0%    | 300    | 100.0%   | 0     | 0       | 6.4                            |
| whole  | 10%   | 300    | 100.0%   | 0     | 0       | 6.3                            |
| 20 min | 0%    | 300    | 100.0%   | 0     | 0       | 8.6                            |
| 20 min | 10%   | 300    | 100.0%   | 0     | 0       | 8.0                            |
| 10 min | 0%    | 300    | 100.0%   | 0     | 0       | 7.9                            |
| 10 min | 10%   | 300    | 100.0%   | 0     | 0       | 7.5                            |
| 5 min  | 0%    | 300    | 100.0%   | 0     | 0       | 9.6                            |
| 5 min  | 10%   | 300    | 100.0%   | 0     | 0       | 10.0                           |
| 2 min  | 0%    | 300    | 100.0%   | 0     | 0       | 10.9                           |
| 2 min  | 10%   | 300    | 100.0%   | 0     | 0       | 9.6                            |

### A different film made to look alike (one check)

Sparse: two unrelated films of 100 minutes with the dialogue density given. Shared opening: two different films behind the same opening material (a distributor's ident) of the length given.

| Set-up                | Audio  | Trials | Rejected | Asked | Applied | Most common reason |
| --------------------- | ------ | ------ | -------- | ----- | ------- | ------------------ |
| sparse, 2%            | 5 min  | 100    | 72       | 28    | 0       | `contradicted`     |
| sparse, 2%            | 10 min | 100    | 89       | 11    | 0       | `no-match`         |
| sparse, 2%            | 20 min | 100    | 98       | 2     | 0       | `no-match`         |
| sparse, 2%            | whole  | 100    | 100      | 0     | 0       | `no-match`         |
| sparse, 3%            | 5 min  | 100    | 91       | 9     | 0       | `no-match`         |
| sparse, 3%            | 10 min | 100    | 99       | 1     | 0       | `no-match`         |
| sparse, 3%            | 20 min | 100    | 100      | 0     | 0       | `no-match`         |
| sparse, 3%            | whole  | 100    | 100      | 0     | 0       | `no-match`         |
| sparse, 5%            | 5 min  | 100    | 100      | 0     | 0       | `no-match`         |
| sparse, 5%            | 10 min | 100    | 100      | 0     | 0       | `no-match`         |
| sparse, 5%            | 20 min | 100    | 100      | 0     | 0       | `no-match`         |
| sparse, 5%            | whole  | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 60 s  | 5 min  | 100    | 99       | 1     | 0       | `no-match`         |
| shared opening, 60 s  | 10 min | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 60 s  | 20 min | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 60 s  | whole  | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 120 s | 5 min  | 100    | 97       | 2     | 1       | `contradicted`     |
| shared opening, 120 s | 10 min | 100    | 100      | 0     | 0       | `contradicted`     |
| shared opening, 120 s | 20 min | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 120 s | whole  | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 180 s | 5 min  | 100    | 84       | 2     | 14      | `contradicted`     |
| shared opening, 180 s | 10 min | 100    | 100      | 0     | 0       | `contradicted`     |
| shared opening, 180 s | 20 min | 100    | 100      | 0     | 0       | `no-match`         |
| shared opening, 180 s | whole  | 100    | 100      | 0     | 0       | `no-match`         |

### Checked once a minute (the loop in "Use")

The first `apply` of `align` run once a minute on the audio decoded so far, up to 20 minutes.

| From   | File                      | Trials | Applied | Applied and wrong | Minute of the first apply, median (max) |
| ------ | ------------------------- | ------ | ------- | ----------------- | --------------------------------------- |
| 5 min  | the film: offset or intro | 50     | 50      | 0                 | 5 (11)                                  |
| 5 min  | another film              | 50     | 0       | 0                 | -                                       |
| 5 min  | sparse, 3%                | 50     | 0       | 0                 | -                                       |
| 5 min  | shared opening, 60 s      | 50     | 0       | 0                 | -                                       |
| 5 min  | shared opening, 180 s     | 50     | 10      | 10                | 5 (6)                                   |
| 10 min | the film: offset or intro | 50     | 50      | 0                 | 10 (11)                                 |
| 10 min | another film              | 50     | 0       | 0                 | -                                       |
| 10 min | sparse, 3%                | 50     | 0       | 0                 | -                                       |
| 10 min | shared opening, 60 s      | 50     | 0       | 0                 | -                                       |
| 10 min | shared opening, 180 s     | 50     | 0       | 0                 | -                                       |

### A short stretch at an offset of its own

The opening of a 90-minute film (15 s to 2 min of it), then 60 s of other material, then the rest of the film: is the opening given its own segment, by how much it speaks?

| Speech in the opening | Trials | Found |
| --------------------- | ------ | ----- |
| under 5 s             | 110    | 3%    |
| 5 to 10 s             | 53     | 42%   |
| 10 to 20 s            | 47     | 94%   |
| 20 s and more         | 30     | 97%   |

### A local map that disagrees in whole phrases

Mild: every edge moved by up to 30 ms, one phrase in ten missed and as many invented. Heavy: 100 ms, one in four. Cut: offset, -30 s to +120 s. "Applied and wrong": an offset more than 50 ms from the truth.

| Disagreement | Audio  | Trials | Applied | Asked | Gave up | Applied and wrong |
| ------------ | ------ | ------ | ------- | ----- | ------- | ----------------- |
| mild         | 5 min  | 60     | 72%     | 28%   | 0%      | 0                 |
| mild         | 10 min | 60     | 100%    | 0%    | 0%      | 0                 |
| mild         | 20 min | 60     | 100%    | 0%    | 0%      | 0                 |
| mild         | whole  | 60     | 100%    | 0%    | 0%      | 0                 |
| heavy        | 5 min  | 60     | 62%     | 28%   | 10%     | 0                 |
| heavy        | 10 min | 60     | 90%     | 2%    | 8%      | 0                 |
| heavy        | 20 min | 60     | 98%     | 0%    | 2%      | 0                 |
| heavy        | whole  | 60     | 100%    | 0%    | 0%      | 0                 |

### Speed

| What                                           | Time (median) |
| ---------------------------------------------- | ------------- |
| `globalOffset`, 60 min against 60 min          | 18 ms         |
| `align` (offset, a removed scene), 60 min      | 25 ms         |
| `globalOffset`, 120 min against 120 min        | 38 ms         |
| `align` (offset, a removed scene), 120 min     | 63 ms         |
| `align`, first 10 min against 120 min          | 22 ms         |
| (size of the packed two-hour map, base64)      | 2.4 KB        |
| `globalOffset`, 180 min against 180 min        | 75 ms         |
| `align` (offset, a removed scene), 180 min     | 105 ms        |
| `activityFromPcm`, one hour of audio at 16 kHz | 0.71 s        |
| `activityFromPcm`, one hour of audio at 48 kHz | 1.25 s        |

An apply counts as wrong when less than 98% of the speech is in place (whole file, first minutes), when an offset is not the true one (checked once a minute), or when it is more than 50 ms off (whole phrases). The constants of the decision were set on these trials. The films made to look alike are the two set-ups in which a review found a wrong film applied, three of forty sparse films at 3% and five of twenty shared openings from five minutes, with longer openings added. Real audio has not been measured here: see "Limits".

## Constants

| Constant                                                                                                        | Value                   | Meaning                                                                                                               |
| --------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ACTIVITY_HOP_MS`                                                                                               | 10                      | frame length                                                                                                          |
| `ACTIVITY_DETECTOR_VERSION`                                                                                     | 1                       | store it with a reference map; never compare maps of different versions                                               |
| `ACTIVITY_MIN_SAMPLE_RATE`, `ACTIVITY_INTERNAL_RATE`                                                            | 8000, 8000 Hz           | lowest input rate; the rate the analysis runs at                                                                      |
| `ACTIVITY_WINDOW_MS`, `ACTIVITY_BAND_HZ`                                                                        | 16, [300, 3000]         | analysis window; band measured                                                                                        |
| `ACTIVITY_MARGIN_DB`, `ACTIVITY_GATE_DBFS`                                                                      | 9, -60                  | above the local floor; absolute gate                                                                                  |
| `ACTIVITY_FLATNESS_MAX`                                                                                         | 0.35                    | largest flatness of an active frame                                                                                   |
| `ACTIVITY_FLOOR_PERCENTILE`, `ACTIVITY_CONTEXT_MS`                                                              | 0.1, 10 000             | the floor: which percentile, of how much on either side                                                               |
| `ACTIVITY_BLIP_MS`, `ACTIVITY_FILL_GAP_MS`, `ACTIVITY_MIN_RUN_MS`                                               | 10, 200, 100            | smoothing                                                                                                             |
| `ACTIVITY_FORMAT_VERSION`, `MAX_ACTIVITY_FRAMES`                                                                | 1, 8 640 000            | packed form; longest map (24 h)                                                                                       |
| `CORRELATION_DECIMATION`                                                                                        | 4                       | frames per correlation bin                                                                                            |
| `CORRELATION_HIGHPASS_HZ`, `CORRELATION_LOWPASS_HZ`                                                             | 1, 4                    | modulation band the correlation keeps                                                                                 |
| `MIN_OVERLAP_MS`, `OVERLAP_FULL_WEIGHT`                                                                         | 60 000, 0.25            | least shared length of a lag; share below which a lag counts for less                                                 |
| `PEAK_EXCLUSION_MS`, `MAX_CANDIDATES`                                                                           | 5000, 6                 | what belongs to a peak; peaks kept                                                                                    |
| `PSR_FLOOR`, `PSR_FULL`                                                                                         | 8, 28                   | confidence 0 and 1                                                                                                    |
| `PHRASE_MERGE_GAP_MS`, `PHRASE_MAX_MS`                                                                          | 300, 6000               | cells                                                                                                                 |
| `SPLIT_PENALTY_MS`, `CELL_MIN_MATCH`                                                                            | 8000, 0.5               | cost of a change of offset; least score of a placed cell                                                              |
| `CANDIDATE_MIN_PSR`, `MAX_OFFSETS`                                                                              | 7, 16                   | which global peaks are tried; how many offsets at most                                                                |
| `RESIDUAL_MIN_MS`, `RESIDUAL_MIN_PSR`, `RESIDUAL_MIN_CORRELATION`, `RESIDUAL_FIRM_SPEECH_MS`, `RESIDUAL_ROUNDS` | 20 000, 9, 0.3, 5000, 3 | the search for stretches the global correlation cannot see                                                            |
| `CONFIRM_WINDOW_MS`                                                                                             | 90 000                  | set aside when the fit is confirmed: the stretch where the most speech lines up                                       |
| `JUDGE_WINDOW_MS`, `JUDGE_MIN_SPEECH_MS`                                                                        | 60 000, 3000            | minutes of local audio; judged from this much speech of the reference or of the file                                  |
| `JUDGE_MIN_MATCHED`, `JUDGE_MIN_LOCAL_MATCHED`                                                                  | 0.4, 0.25               | a minute contradicts below this share of the reference's speech heard, or of the file's speech found in the reference |
| `APPLY_MIN_CONFIDENCE`, `ASK_MIN_CONFIDENCE`                                                                    | 0.3, 0.15               | PSR 14 and 11                                                                                                         |
| `APPLY_MIN_CORRELATION`, `ASK_MIN_CORRELATION`                                                                  | 0.25, 0.2               | fit of the aligned maps, and of what confirms it (apply only)                                                         |
| `APPLY_MIN_SPEECH_MS`, `APPLY_MAX_SPLITS`, `AMBIGUOUS_RUNNER_UP`                                                | 8000, 3, 0.8            | speech compared, and speech lining up outside the strongest 90 s; plausibility; ambiguity                             |
| `CONTRADICTED_MAX_SHARE`                                                                                        | 0.35                    | share of the judged minutes that may contradict a result                                                              |

## Limits

- **No real audio was used.** The detector's thresholds (margin, gate, flatness) and the decision's thresholds were set on synthetic signals and maps. They need one pass over real pairs of encodes before the reference maps are issued in bulk; changing a detector constant means a new `ACTIVITY_DETECTOR_VERSION`.
- **Bit-identical across engines by construction, verified on V8 only.** The golden test in `detector.test.ts` is the check to run once in WebKit.
- **Speed changes are not handled.** A file at 25 frames a second against a 24-frame reference (4%) is rejected. A difference of 0.1% (24 against 23.976) drifts by 3.6 s an hour: it comes out as `ask` or `reject`, never as `apply` (tested), but it is not corrected.
- **A stretch needs speech to be found.** A stretch at an offset of its own with under 5 s of speech (a silent opening before an inserted logo) keeps the offset of its neighbour; with 5 to 10 s it is found about half the time, from 10 s nearly always (see "A short stretch at an offset of its own"). Where an edit falls into silence, the boundary is anywhere in that silence; that changes no cue.
- **Replaced material is not detected.** A scene swapped for another of the same length keeps its offset; only `matched` of that segment drops (tested). Its minutes count as contradicting the fit, so a file with more than 35% of its judged minutes replaced is rejected.
- **A different film is told apart by what it does not share.** When most of the analysed audio is material the two films share, nothing tells them apart: with the same three-minute opening, 14 of 100 different films were applied from their first five minutes (with a two-minute one, 1 of 100), none from ten (see "A different film made to look alike"). The loop in "Use" therefore starts at ten minutes. An opening shared for longer still would need longer still.
- **Two minutes are seldom enough to apply** (2% of files): with 90 s set aside, little is left to confirm the fit, and the offset, right in 96 to 98% of files, is asked about instead (mostly `one-stretch`). From five minutes 71% of files are applied, from ten 98.5%, from twenty all (see "Only the first minutes"). None of them wrongly.
- **Heavy disagreement between the two maps costs short excerpts.** With one phrase in four missed and as many invented, minutes here and there contradict the fit: 8% of ten-minute excerpts and 2% of twenty-minute ones were rejected as `contradicted`, none of the whole files (see "A local map that disagrees in whole phrases"). The loop in "Use" goes on checking, so such a file is applied later or at the end.
- A map with a strict rhythm (the same pattern every few seconds) fits at every period and is not applied.
- Decoding and resampling audio is the caller's. The averaging filter inside is crude (a box); two files of the same film at different sample rates still agree to well over 99% of frames on the synthetic voice.

## Rules

- Pure TypeScript with zero runtime dependencies. The compiler sees `ES2023` only (no DOM, no Node types): the library runs in a browser, in the Electron main process and in tests alike.
- The public surface is `src/index.ts`; tests live in `test/*.test.ts` (vitest, no snapshots), their generators in `test/support/`.
- Fixtures and examples are fictional and safe for work (演员甲, JFX-204, 片商一).

```
pnpm --filter @jfox/align typecheck
pnpm exec vitest run packages/align
pnpm exec eslint packages/align
pnpm format packages/align
```
