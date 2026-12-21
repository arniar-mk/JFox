# @jfox/recommend

Recommendations made on the device, each with a reason the interface can phrase. Content-based: titles are compared by series, performers, director, studio and genres (TF-IDF weights, cosine similarity), and the only thing known about the user is what this device holds: favourites, finished and abandoned titles, follows, hidden titles. Nothing is fetched, stored or sent; every function is a pure function of its arguments.

## API

```ts
import { createRecommender, classifyHistory } from '@jfox/recommend';

const recommender = createRecommender(titles, { fieldWeights? });   // once per catalogue and content kind
recommender.size;                                                    // titles in it

recommender.recommend(signals, { limit?, popularity?, signalWeights?, diversity?, minScore? });
//  → { items: { id, score, reason }[], basis: 'taste' | 'follows' | 'popularity' }
recommender.similarTo(titleId, { limit?, exclude? });
//  → { id, score, reason, also }[]
recommender.explain(signals, titleId, { signalWeights? });
//  → { id, score, excluded, terms: { field, name, idf, weight, profile, contribution, sources }[] } | null

classifyHistory(entries, now, { abandonedAfterMs?, abandonedBelowShare?, glanceBelowMs? });
//  → { finished: string[], inProgress: string[], abandoned: string[] }
```

Constants, all exported: `SIGNAL_WEIGHTS`, `FIELD_WEIGHTS`, `FIELDS`, `DIVERSITY`, `REASON_MIN_SHARE`, `MAX_REASON_GENRES`, `POPULAR_MIN_SCORE` (-0.25), `DEFAULT_LIMIT` (20), `SIMILAR_LIMIT` (12), `SCORE_DECIMALS` (9), `ABANDONED_AFTER_MS`, `ABANDONED_BELOW_SHARE`, `GLANCE_BELOW_MS`. Types: `TitleFeatures`, `Signals`, `Follow`, `FollowKind`, `Recommendation`, `Recommendations`, `Basis`, `Reason`, `SharedFeature`, `ReasonSource`, `SimilarTitle`, `ScoreBreakdown`, `ScoreTerm`, `TermSource`, `ExclusionCause`, `Recommender`, `Field`, `FieldWeights`, `SignalKind`, `TitleSignal`, `SignalWeights`, the option types (`RecommenderOptions`, `RecommendOptions`, `DiversityOptions`, `SimilarOptions`, `ClassifyOptions`), `WatchEntry`, `WatchLists`.

### Example

The catalogue is `test/fixture.ts` (21 invented titles); `test/index.test.ts` checks this output.

```ts
const recommender = createRecommender(titles);

const { items, basis } = recommender.recommend(
  {
    favourites: ['JFX-188'],
    finished: ['JFX-117'],
    inProgress: ['JFX-204'],
    hidden: ['JFX-260'],
    follows: [{ kind: 'person', name: '演员甲' }],
  },
  { limit: 8, popularity: chartIds },
);

basis; // 'taste'
items;
// JFX-240  0.51  { kind: 'followedPerson', name: '演员甲' }
// JFX-231  0.37  { kind: 'followedPerson', name: '演员甲' }
// JFX-215  0.29  { kind: 'sameSeries', series: '夜话系列', source: { titleId: 'JFX-188', signal: 'favourite' },
//                  also: [{ kind: 'sameDirector', name: '导演乙' }, { kind: 'sameStudio', name: '片商一' },
//                         { kind: 'sharedGenres', genres: ['剧情', '夜晚'] }] }
// JFX-209  0.26  the same reason
// JFX-143  0.16  { kind: 'sameSeries', series: '旅途系列', source: { titleId: 'JFX-117', signal: 'finished' }, also: [sameDirector, …] }
// JFX-150  0.16  the same reason
// JFX-175  0.16  { kind: 'samePerson', name: '演员乙', source: { titleId: 'JFX-117', signal: 'finished' }, also: [] }
// JFX-162  0.05  { kind: 'sharedGenres', genres: ['夜晚'], source: { titleId: 'JFX-188', signal: 'favourite' }, also: [] }

recommender.similarTo('JFX-117', { limit: 3 });
// JFX-143  0.49  reason { kind: 'sameSeries', series: '旅途系列' }   also [sameDirector 导演丙, sameStudio 片商一, sharedGenres 旅行]
// JFX-150  0.49  the same
// JFX-175  0.32  reason { kind: 'samePerson', name: '演员乙' }       also []
```

## What goes in

**Titles**: `TitleFeatures = { id, cast?, series?, studio?, director?, genres? }`. Only `id` is required. The interface's `TitleDetail` fits as it is. Names are compared exactly after trimming, so giving one person one spelling is the catalogue's job. Two entries with one id: the first counts.

**One recommender per content kind.** The library has no notion of live action or animation: give it the titles of one kind and the result stays within that kind, with rarity measured within it. Signals may name titles of any kind; ids the catalogue does not know are ignored, so the same `Signals` object serves every kind (follows too: a followed name that no title has does nothing).

**Signals**: `{ favourites?, finished?, abandoned?, inProgress?, hidden?, follows? }`. Each list is a set of title ids (order and repeats do not matter); `follows` are `{ kind: 'person' | 'series' | 'studio' | 'director', name }`, where `person` is a performer. `classifyHistory` turns a watch history into `finished`, `inProgress` and `abandoned` (below).

**Popularity**: `options.popularity`, title ids, most popular first (a chart from a metadata source). The library has no popularity of its own.

## Rules

1. **Never recommended**: what is finished, hidden or in progress, and also what is abandoned (the user left it) and what is a favourite (the user already has it). `explain(...).excluded` names the cause.
2. **Personal first.** Every other title is scored against the profile. What scores above 0 is listed best first; equal scores are settled by popularity rank, then by id.
3. **Then the popularity ranking**, to fill the list, each with `reason: { kind: 'popular', rank }`: first, in rank order, the ranked titles the profile is not against (score 0 or more; with `minScore`, a weak match is one of them); then those it is against, but not much (from `POPULAR_MIN_SCORE`, -0.25, up to 0), the least rejected first, equal scores in rank order. A ranked title scoring below `POPULAR_MIN_SCORE` is not recommended at all, however popular. For a new user who has hidden or abandoned one title of the example catalogue, that leaves out what shares its performer, its series or all three of its genres, and keeps what shares one genre or only the director. A title that is neither personal nor ranked is not recommended.
4. **Caps on the first ten** (`DIVERSITY`: `window` 10, `perSeries` 2, `perPerson` 3). While filling the first ten places, a title that would be the third of its series or the fourth with one performer is held back and the next title moves up, popular ones included. The titles held back follow directly after the tenth place, in their old order. If the list runs out before ten places are filled, they fill them after all: the caps reorder, they never remove. `diversity: false` turns them off; `diversity: { perSeries: 1 }` changes one.
5. **Deterministic.** The same input gives the same output, and it does not depend on the order of the catalogue or of any signal list: titles are numbered by id and features by name, every sum runs in that order, scores are rounded to nine decimals before they are compared, and strings are compared by code unit, never by locale. No clock, no randomness.
6. **A shorter list is the beginning of a longer one**: `limit` only cuts the items (and `basis` describes what is left, below).

## How a score is made

A feature is one series, person, director, studio or genre. Its rarity is `idf = ln((N + 1) / (n + 1)) + 1` for `n` of `N` titles having it. A title is the vector of `FIELD_WEIGHTS[field] × idf` over its features, scaled to length 1.

| `FIELD_WEIGHTS` |     | `SIGNAL_WEIGHTS` |     |
| --------------- | --- | ---------------- | --- |
| `series`        | 1   | `follow`         | 4   |
| `person`        | 1   | `favourite`      | 3   |
| `director`      | 0.7 | `finished`       | 2   |
| `studio`        | 0.5 | `abandoned`      | -1  |
| `genre`         | 0.8 | `hidden`         | -2  |

The profile is the sum of every signal title's vector times its signal weight, plus the follow weight on each followed feature. A title named by several signals counts for each (favourite and finished: 5); a hidden title counts as hidden only. A title in progress has no weight: it has not said yet whether it was liked. The score of a candidate is the cosine between it and the profile, from -1 to 1.

Overrides (`signalWeights`, `fieldWeights`) replace single entries. Signal weights keep their sign: `follow`, `favourite` and `finished` are clamped to 0 or more, `abandoned` and `hidden` to 0 or less. A field weight below 0 is ignored (the default stays), and so is any value that is not a finite number. A follow weighing 0 is no follow at all: it neither scores nor is named as a reason.

## How the reason is chosen

A score is a sum of terms, one per feature of the title. What can be named:

- each series, person, director or studio that adds to the score, on its own;
- the genres together, as far as one title of the user's shares them (a reason names one title, so only what that title shares can stand behind it).

Of these, only what adds at least `REASON_MIN_SHARE` (half) of the largest is considered, and of those the most specific wins: something followed, then series, person, director, studio, genres. So a shared series is named even when three shared genres add a little more, and a shared studio that hardly matters is not.

The reason is then traced to a signal. A followed feature gives `followedPerson | followedSeries | followedStudio | followedDirector { name }`. Otherwise it is the favourite or finished title that put the most of that feature into the profile (for genres: the one whose shared genres add the most): `sameSeries { series } | samePerson { name } | sameDirector { name } | sameStudio { name } | sharedGenres { genres }`, each with `source: { titleId, signal: 'favourite' | 'finished' }` and `also`, the other things the title shares with that same source, most specific first. A feature the profile is on balance against is never named, in `reason` or in `also`. A hidden title is never a source, and nor is any title that weighs nothing or against on balance, such as one only abandoned; a favourite the user also abandoned still weighs 3 - 1 = 2 for and can be one (named `favourite`). `sharedGenres` lists at most three genres, the rarest first.

Phrasing is the interface's job. Its present reason kinds map like this:

| From this library                                        | Interface (`RecommendationReason`)       |
| -------------------------------------------------------- | ---------------------------------------- |
| `followedPerson`, `followedSeries`                       | the same                                 |
| `sameSeries`, source a favourite                         | `sameSeriesAsFavourite { ref, series }`  |
| `sameSeries`, source finished, `also` has `sameDirector` | `sameSeriesAndDirectorAsWatched { ref }` |
| `sameSeries` otherwise                                   | `sameSeries { series }`                  |
| `samePerson`                                             | `sameCast { name }`                      |
| `sameDirector`, `sameStudio`                             | the same                                 |
| `sharedGenres`                                           | `sharedGenres { ref, genres }`           |
| `followedStudio`, `followedDirector`, `popular`          | no wording yet                           |

## Cold start, and what `basis` says

`basis` describes the items returned, for a heading over them: `taste` when at least one is there for a favourite or finished title (its `reason` has a `source`), otherwise `follows` when at least one is there for something followed, otherwise `popularity` (every item is `popular`, or there is none). It does not say what was known: a favourite that resembles nothing gives `popularity`, and a `limit` that cuts off the only item of taste gives `follows` or `popularity`. Each item's own footing is its `reason`.

| The device knows                             | The list                                                                                          | `basis`                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| favourite or finished titles                 | what resembles them or has something followed, then the popularity ranking                        | `taste` (`follows` or `popularity` when nothing resembles them) |
| only follows                                 | what has something followed, then the popularity ranking                                          | `follows`                                                       |
| only hidden, abandoned or in-progress titles | the popularity ranking, with what resembles a hidden or abandoned title last or left out (rule 3) | `popularity`                                                    |
| nothing                                      | the popularity ranking, in order                                                                  | `popularity`                                                    |
| nothing, and no ranking was passed           | empty                                                                                             | `popularity`                                                    |

Only what the catalogue knows counts: a favourite with an unknown id or a follow no title has is nothing.

## Similar titles

`similarTo(id)` is the cosine between the title and every other one, best first, above 0 only. `reason` is chosen by the rule above (without follows); `also` is everything else the two share. It knows nothing of the user: pass `exclude` (any iterable of ids) for what must not appear, for example hidden titles. No caps: on a title page the rest of the series is the point.

## Explaining a score

```ts
recommender.explain(signals, 'JFX-209');
// { id: 'JFX-209', score: 0.26, excluded: null, terms: [
//   { field: 'series',   name: '夜话系列', idf: 2.30, weight: 0.42, profile: 0.21, contribution: 0.089,
//     sources: [{ signal: 'favourite', titleId: 'JFX-188', contribution: 0.089 }] },
//   { field: 'genre',    name: '剧情',    …, contribution: 0.057, … },
//   { field: 'genre',    name: '夜晚',    …, contribution: 0.050, … },
//   { field: 'director', name: '导演乙',  …, contribution: 0.044, … },
//   { field: 'studio',   name: '片商一',  …, contribution: 0.024,
//     sources: [{ signal: 'favourite', titleId: 'JFX-188', contribution: 0.015 },
//               { signal: 'finished',  titleId: 'JFX-117', contribution: 0.008 }] },
//   { field: 'person',   name: '演员丙',  …, profile: 0, contribution: 0, sources: [] },
//   { field: 'genre',    name: '访客',    …, profile: 0, contribution: 0, sources: [] } ] }
```

One term per feature of the title, largest contribution first, equal ones heaviest first (with no signals every contribution is 0, and the terms are the title's own vector, heaviest first). `weight` is the title's component, `profile` the profile's (scaled to length 1), `contribution` their product; the contributions add up to `score`, and the `sources` of a term add up to its contribution (a follow has `titleId: null`; abandoned and hidden titles show as negative parts). `score` is exactly the number a ranking reports.

## From a watch history

"Abandoned" is not something a player records. `classifyHistory(entries, now)` reads it off `{ titleId, positionMs, durationMs, completed, updatedAt }` entries (the interface's `Progress` fits); `now` is epoch ms, so the caller owns the clock. Entries of one title (episodes) are judged together:

- **finished**: any of them was watched to the end;
- otherwise the one watched last decides: touched within `ABANDONED_AFTER_MS` (30 days) it is **in progress**; older with less than `GLANCE_BELOW_MS` (2 minutes) watched it was a glance and is **forgotten** (in no list, so it can be recommended again); older and left before `ABANDONED_BELOW_SHARE` (half) it is **abandoned**; older and left later than that it stays **in progress**, because stopping near the end says nothing against a title.

## Measured

Apple M4, Node 25.6, `test/timing.test.ts`, three runs of the file; each cell is the middle of the three. The budget is 50 ms per ranking. Rows after the first two are the best and the median of 15 calls after a warm-up (9 where the catalogue is prepared), and the test holds the best of each to the budget. The first two rows are the first calls in a fresh test worker, before anything has warmed the code up, measured once per run: what the interface pays the first time Home opens. They are reported, not asserted, since one call says little on a busy machine.

The first catalogue is the invented one of the other tests at 5,000 titles (6.7 features a title, 1,061 different features in all). The users have 100 or 1,500 title signals (15 % favourites, 65 % finished, 8 % abandoned, 7 % hidden, 5 % in progress) and 12 follows. The second catalogue is made heavier than a real one is likely to be (12.1 features a title, 7,535 different features); its user has 200 favourites, 1,000 finished, 150 abandoned and 150 hidden titles and 12 follows. `test/timing.test.ts` checks these counts.

| 5,000 titles                                                          | best    | median  |
| --------------------------------------------------------------------- | ------- | ------- |
| first call: `createRecommender`                                       | 9.5 ms  |         |
| first call after it: `recommend`, 1,500 title signals, 20 results     | 5.5 ms  |         |
| `createRecommender`                                                   | 5.6 ms  | 5.7 ms  |
| `recommend`, new user (popularity only)                               | 0.1 ms  | 0.1 ms  |
| `recommend`, 100 title signals and 12 follows, 20 results             | 1.0 ms  | 1.0 ms  |
| `recommend`, 1,500 title signals and 12 follows, 20 results           | 2.0 ms  | 2.7 ms  |
| `recommend`, 1,500 title signals and 12 follows, 200 results          | 6.4 ms  | 6.8 ms  |
| `createRecommender` and `recommend` (100 title signals), from nothing | 6.8 ms  | 7.2 ms  |
| `similarTo`, 12 results                                               | 0.25 ms | 0.26 ms |
| `explain`, 1,500 title signals                                        | 0.6 ms  | 0.6 ms  |
| heavier catalogue: `createRecommender`                                | 11.6 ms | 12.0 ms |
| heavier catalogue: `recommend`, 1,500 title signals, 20 results       | 1.9 ms  | 2.1 ms  |
| heavier catalogue: both, from nothing                                 | 13.5 ms | 13.8 ms |
| heavier catalogue: `similarTo`, 12 results                            | 0.2 ms  | 0.2 ms  |
| heavier catalogue: `explain`, 1,500 title signals                     | 0.9 ms  | 0.9 ms  |

So the first list of a session costs about 15 ms from nothing (the engine compiles the code as it goes), and each list after it about 2 ms. Building the recommender once per catalogue and content kind and keeping it, as the API intends, leaves 2 ms per ranking.

Quality cannot be measured on real viewers: there is no viewing data. `test/quality.test.ts` invents viewers instead: each has a hidden taste (three performers, two series, three genres liked, one genre avoided), has saved or finished a few of the titles that fit, follows one of the performers and has abandoned or hidden five titles of the avoided genre. Counted: how many of the first ten recommendations are other titles that fit (precision at 10), mean of 200 viewers. "Popular" is the first ten of the popularity ranking instead; "chance" is the share of fitting titles among all that could be recommended. This shows that the machinery recovers a planted taste from few signals. It says nothing about real people.

| Titles | The viewer has acted on                | Recommended | Popular | Chance |
| ------ | -------------------------------------- | ----------- | ------- | ------ |
| 1,000  | 9 liked titles, 1 follow, 5 rejected   | 0.65        | 0.13    | 0.11   |
| 2,000  | the same                               | 0.69        | 0.06    | 0.06   |
| 5,000  | the same                               | 0.71        | 0.03    | 0.02   |
| 2,000  | 3 liked titles, 1 follow, 5 rejected   | 0.56        | 0.06    | 0.06   |
| 2,000  | 20 liked titles, 1 follow, 5 rejected  | 0.75        | 0.05    | 0.05   |
| 2,000  | 9 liked titles, the follow ignored     | 0.62        | 0.06    | 0.06   |
| 2,000  | 9 liked titles, the rejections ignored | 0.66        | 0.06    | 0.06   |

`JFOX_MEASURE=1 pnpm exec vitest run packages/recommend/test/timing.test.ts packages/recommend/test/quality.test.ts` prints both tables (add `--silent=false --reporter=verbose` where the runner hides the output of passing tests).

The tests were themselves tested, on 14 December 2026, by a one-off script kept outside the package: 75 single-line changes to the source (a comparison turned around, a rule or a guard removed, a tie-break dropped, a constant moved) were each run against every test but `timing.test.ts`. 66 make a test fail. The other 9 cannot change any result: a sign clamp that the profile makes redundant (a follow weighing 0 or less is dropped anyway), a cap check when both caps are unbounded, two additions of nothing, a source filter that a positive source always outvotes, a loop that only saves time, two tie-breaks by id that a stable sort of ids in order already settles, and a filter in `similarTo` that the reason check repeats. The count holds for the source of that day; a change to the source needs the exercise again.

## Limits

- Cosine rewards a title with little metadata that matches on all of it: a title known only by two genres of a favourite can rank above another title of the favourite's series.
- No time: a favourite from two years ago weighs as much as yesterday's. Signals carry no dates here.
- The profile is one vector. A user with two unrelated tastes gets both mixed by weight, not two lists.
- Names are identities. Two spellings of one performer are two performers.
- Hiding is per title. There is no "never show this performer": hiding a title pushes down what resembles it, and a favourite with the same performer can still bring that performer's other titles up.
- The numbers in `SIGNAL_WEIGHTS` and `FIELD_WEIGHTS` were set by judgement and checked on invented viewers only.

## Rules of the package

- Pure TypeScript with zero runtime dependencies. The compiler sees `ES2023` only (no DOM, no Node types): the clock is a parameter (`classifyHistory(entries, now)`), and nothing else is needed from the platform.
- The public surface is `src/index.ts`; tests live in `test/*.test.ts` (vitest, no snapshots), with `test/helpers.ts` (a seeded generator of catalogues, signals and viewers) and `test/fixture.ts` (the small catalogue of the examples).
- Fixtures and examples are fictional and safe for work (演员甲, JFX-204, 片商一).

```
pnpm --filter @jfox/recommend typecheck
pnpm exec vitest run packages/recommend
pnpm exec eslint packages/recommend
pnpm format packages/recommend
```
