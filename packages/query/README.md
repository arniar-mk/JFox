# @jfox/query

Reads what someone types into the search field (Simplified or Traditional Chinese, English, or Spanish) into filter tokens: release year, runtime, subtitles, how much is spoken, names from the catalogue, catalogue codes, "similar to", and the order of results. Every token says which characters of the request it came from. Words no rule understands come back as `keyword` tokens, so nothing typed is ever lost. A second interpreter, such as a model behind the backend, can be put after the rules with `chain`: it sees only what the rules could not read, and its answer is checked before it is used.

```ts
import { createRuleInterpreter, phraseOf, requestOf } from '@jfox/query';

const rules = createRuleInterpreter({
  people: ['演员甲', { name: '演员丁', aliases: ['小丁'] }],
  series: ['夜话系列'],
  genres: ['剧情'],
  codePrefixes: ['JFX'],
});

const reading = rules.read('我想看 2024 年以后的剧情片，有中文字幕，不要演员甲', { currentYear: 2026 });

reading.tokens.map((t) => phraseOf(t)); // ['2024 年以后', '剧情', '中文字幕', '不要演员甲']
reading.tokens.map((t) => reading.text.slice(...t.span)); // ['2024 年以后', '剧情片', '有中文字幕', '不要演员甲']
reading.ignored; // the spans of 我想看 and 的
requestOf(reading.tokens); // '2024 年以后、剧情、中文字幕、不要演员甲'
```

(This example is a test: `test/index.test.ts`.)

## API

Everything is exported from `src/index.ts`. Pure TypeScript, no dependencies, no clock: the current year comes in as a parameter.

| Export                                  | What it does                                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createRuleInterpreter(vocabulary?)`    | The rules. Compiles the vocabulary once; `read(text, { currentYear })` is synchronous, `interpret` is the same reading in a promise, `vocabulary` is what it was given. Never throws, also not for values that are not strings. |
| `chain(first, second, options?)`        | Two interpreters in a row (below).                                                                                                                                                                                              |
| `phraseOf(token, locale?)`              | The canonical phrase for a token, in `zh-CN` (default) or `en`: `2024 年以后`, `120 分钟以内`, `没有字幕`, `不要演员甲`, `和夜话系列类似`, `最新`, `导演：张三`.                                                                |
| `requestOf(tokens, locale?)`            | The tokens as one request (`、` between phrases). The rules read it back as the same tokens.                                                                                                                                    |
| `toFilter(value)`                       | A filter rebuilt from a value of unknown origin (a URL, a model's answer), or `null` if it is not a valid one.                                                                                                                  |
| `findConflicts(tokens)`                 | Pairs of tokens that cannot both hold (below). At most `MAX_CONFLICTS` (32).                                                                                                                                                    |
| `filterKey(filter)`, `sameFilter(a, b)` | Equality of filters, whatever else a token carries.                                                                                                                                                                             |
| `ABOUT_MINUTES`                         | 15: how far a length said without a bound is widened either way.                                                                                                                                                                |
| `RULES`                                 | `'rules'`, the `source` of every token the rules produce.                                                                                                                                                                       |

A reading (`Interpretation`) has:

- `tokens`, in the order of the request. A token is a filter (`type` and its fields) plus `negated`, `span` (UTF-16 offsets into the request as typed, including a 不要 or 以外 that belongs to it), `source`, and optionally `alternatives` (other readings of the same words when the catalogue lists a name under several headings) and `assumed` (below). Two tokens read from one phrase (中英字幕) share a span; otherwise spans never overlap.
- `ignored`: spans of scaffolding (我想看, 的片子, 和, 但, "i want", "películas de") and of a condition said a second time. Nothing else is ever put here.
- `remainder`: the parts of keyword tokens that nobody understood. Quoted text (“雨夜”) is a keyword but not a remainder: it was meant literally.
- `conflicts`.

Filters: `keyword`, `code`, `person`, `series`, `director`, `studio`, `genre`, `kind`, `released` (`from`, `to`: years, inclusive, one end may be `null`), `runtime` (`min`, `max`: minutes, inclusive), `hasSubtitles`, `subtitleLanguage` (`zh`, `en`, `ja`, `ko`, `es`), `dialogue` (`high`, `low`), `similarTo` (`value`, `ref`: what the value was recognised as), `sort` (`by`: `date`, `dialogue`, `runtime`; `order`: `asc`, `desc`).

## Nothing is dropped

Every letter and digit of the request ends up inside a token or inside an `ignored` span, and an ignored span is only ever scaffolding (a fixed list of words, `isScaffolding` in `src/rules/words.ts`) or a condition already among the tokens. A word that means something and that no rule reads is a keyword: with an empty vocabulary, `2024 年以后的剧情片` is a year and the keyword 剧情片, and `演员甲 2023 年以前 剧情` is the keyword 演员甲, a year and the keyword 剧情.

This is checked on the readings of the 401 labelled requests, of 6,837 generated requests whose reading is known, of 5,500 strings of random grammar words, names, punctuation, invisible characters and broken surrogates, and of 600 chained readings with a second interpreter that answers at random. Before release the property and chain tests were also run under 32 other seeds, without a failure.

## What the rules read

| Condition    | Examples (each is in the labelled corpus, `test/corpus.ts`)                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release year | 2024 年以后, 2023年之前, 早于 2020 年, 2023, 二〇二四年, 去年, 近两年, 十年前, 2020 到 2023 年, 从 2021 年到现在, 90 年代, after 2024, since 2024, the 90s, last 3 years, a partir de 2024, 2024 o posterior, los últimos 3 años, los 90 |
| Runtime      | 两小时以内, 90 分钟以上, 一个半小时以内, 不到两小时, 片长不超过两小时, 1小时30分以上, 90 到 120 分钟, 两小时左右, under 2 hours, 90 min or less, menos de 2 horas, menos de hora y media                                                 |
| Subtitles    | 有中文字幕, 中字, 中英双语字幕, 字幕是中文的, 有字幕, 没有字幕, 生肉, 没有英文字幕, English subtitles, no subtitles, con subtítulos en español, sin subtítulos                                                                           |
| Dialogue     | 对白多一点, 台词比较多, 对白占比高, 话痨, 对白少, 几乎没有对白, more dialogue, talky, mucho diálogo                                                                                                                                      |
| Names        | the vocabulary's names and aliases, with a role word that picks the heading: 演员甲主演, 导演张三, 张三执导, 片商一出品, 剧情片, 剧情向                                                                                                  |
| Codes        | JFX-204, jfx204, jfx 204, 番号 JFX-204, abc-123                                                                                                                                                                                          |
| Similar to   | 和夜话系列类似, 跟演员甲差不多, 像夜话系列那样的, 类似夜话系列, 和《雨夜的访客》类似, like night visitor, parecidas a 夜话系列                                                                                                           |
| Order        | 最新, 最早, 最长, 最短, 对白最多, 按时间排序, 从新到旧, newest, shortest, más recientes, nuevas, más largas primero                                                                                                                      |
| Content kind | 动画, 动漫, 真人, only when the vocabulary offers more than one kind (`reading.test.ts`). Version 1 offers one, so 动漫 stays a keyword.                                                                                                 |

Spelling does not matter: full-width forms, case, accents (`mas dialogo`), runs of white space, invisible characters, and the traditional forms of the characters the grammar and everyday names use (`fold.ts`) are all read alike. Names are compared after the same folding on both sides.

Not guessed, and kept as keywords: a four-digit number that is no plausible year (2046 in 2026), spans without a count (近几年, 最近半年), lengths without a bound or a number (短一点), a language without the word for subtitles (中文), and a year said with two digits (24年: it could be a year or a count of years).

### Negation

- Before what it excludes: 不要, 不看, 排除, 除了, 没有, 不是, 非 (directly before a condition), `-剧情`, not, without, sin, que no sean, excepto. One negation carries over 和 and 或 (不要演员甲和演员乙 excludes both, 不要雨夜和演员甲 too), y, e and ni, and stops at a comma or a 但.
- After it: 演员甲以外的, 演员甲除外, and 不要 or 不看 closing a clause (剧情片不要, 雨夜的片子不要, 演员甲的不看). 以外 after words no rule read is not an exclusion: 意料之外的故事 is one keyword.
- 不要没有字幕 is 有字幕. An order cannot be excluded: 不要最新 and 不要 最新 each stay one keyword, as typed.
- A negation with nothing to exclude stays a word: 不要 alone is the keyword 不要.

### And, but, or

Conditions are all wanted together. 和, 但, 但是, 不过, 可是, 一起, but, y, pero are scaffolding (but unlike 和, a 但 does not carry a 不要 over).

The search has no "or". Two years or two lengths joined by 或, 或者, 还是 or "or" become one range: 去年或今年 is 2025–2026, 2023 or 2024 is 2023–2024. When the range lets in values between them (2020 年或 2022 年 is 2020–2022, 2021 included), the token is marked `assumed: 'range'`. Between anything else (演员甲或演员乙, 演员甲 还是 演员乙) the word stays a keyword: reading it as "and" would silently ask for something else, and a keyword shows the interface that part of the request was not understood. 还是 opening a clause (还是要有字幕) is scaffolding.

### What the rules fill in

A token is marked `assumed` when the request did not say it exactly:

- `order`: a key without a direction. 按时间排序 is newest first, 按时长排序 longest first, 按对白排序 most dialogue first, "by date" and "por fecha" newest first.
- `range`: a length without a bound is that length ± `ABOUT_MINUTES` (45分钟左右 is 30–60 分钟, 90 分钟 is 75–105 分钟), and two ranges joined by 或 with a gap between them.

### Conflicts

The tokens stay; `conflicts` lists pairs that cannot both hold, by index, lower first, each pair once: `opposite` (演员甲、不要演员甲; 有字幕、没有字幕), `range` (2024 年以后、2020 年以前; a range inside an excluded one, 不要 2020 年以后、2024 年), `exclusive` (对白多、对白少; two codes; 没有字幕、中文字幕), `sort` (two different orders). Only what two tokens show by themselves is found: 有字幕、没有中文字幕、没有英文字幕 leaves no language the catalogue has, but no two of the three contradict each other.

## Chain

`chain(first, second, { name?, onError?, vocabulary? })` reads with `first`, then shows `second` only the stretches of `first`'s remainder, one per line. A model never sees the year, the names or the code the rules already understood. Its spans are mapped back into the request, and its tokens keep `source` = its name.

`second` is not trusted:

- A person, series, director, studio or genre must be in the vocabulary (the `vocabulary` option, by default the vocabulary of `first` when it is a rule interpreter), and an alias becomes the catalogue's name. With no vocabulary at all, no name from `second` is taken.
- A code must have been typed. A `similarTo` text must be in the words it covers. A content kind must be on offer (never animation in version 1). A keyword is the words as typed.
- Of two readings that overlap, a condition beats a keyword, then the longer beats the shorter.
- `ignored` is accepted only for scaffolding.
- Whatever `second` leaves uncovered or gets wrong stays a keyword. If `second` throws or rejects, the first reading is returned and `onError` is called.

## Limits

- A name of one or two characters is read only where it stands on its own (夜晚 in 夜晚的, not in 夜晚电车). Latin names need word boundaries.
- A name listed under several headings (张三 acts and directs) is read under the first one, in the order person, series, director, studio, genre, unless a role word says otherwise; the others are in `alternatives`. `phraseOf` writes the heading (导演：张三) only when the token carries `alternatives`; a bare filter is written as the bare name.
- 和 … 类似 pairs words at most 24 pieces apart.
- Without a whole `currentYear` between 1900 and 2098, relative years (今年, 近两年, 十年前) stay keywords.
- Traditional characters are folded by a table of the common ones, not by a converter.

## Measured

On an Apple M4, Node 25.6.1, Vitest 4.1.12, on 2026-12-14, with `pnpm exec vitest bench packages/query/test/read.bench.ts --run` (name the file: the exFAT `._` sidecars break a folder-wide bench run). Mean time per run, lowest and highest of three runs:

| Work                                                                    | Time                    |
| ----------------------------------------------------------------------- | ----------------------- |
| One typical request (24 requests, 12.6 characters on average), 32 names | 10–12 µs (p99 19–52 µs) |
| The same, with a catalogue-sized vocabulary of 9,936 names and aliases  | 12–19 µs (p99 25–95 µs) |
| Compiling the 32-name vocabulary                                        | 14–15 µs                |
| Compiling the 9,936-name vocabulary                                     | 6.7–7.1 ms              |
| A request of 1,000 characters                                           | 0.57–0.59 ms            |
| 30,000 characters of 和…类似                                            | 37–38 ms                |
| 200,000 letters                                                         | 11.3–11.8 ms            |

Reading time grows in proportion to the length of the input. Before 类似 looked only at openers within 24 pieces, the 30,000 characters of 和…类似 took over a second; `test/property.test.ts` now checks that eight times such input takes less than eighteen times as long.

## Tests

`pnpm exec vitest run packages/query`: 517 tests in six files, about 5 seconds.

- `corpus.test.ts`: 401 labelled requests (`test/corpus.ts`), each with its complete reading: the filters, the characters each came from, what was ignored. 38 of them are the wrong readings found by the review of 2026-12-13, by probing, and by the property tests, kept as they should be read. The Spanish ones are also read without their accents.
- `languages.test.ts`: the same wish in Chinese, English and Spanish is the same request.
- `property.test.ts`: generated requests read exactly as they were put together, with scaffolding around them, in full-width and in traditional characters, without accents and with accents typed as marks of their own; every token's span read alone gives that token; canonical phrases read back in both languages; any string read soundly, with or without a current year; values that are not strings; linear time.
- `reading.test.ts`: 或, `assumed`, an empty vocabulary, combining marks, names under several headings, canonical phrases word for word, `toFilter`, `remainder`, conflicts, Latin names, content kinds.
- `chain.test.ts`: the combinator, with a second interpreter that invents names, codes, kinds, texts and spans, renames keywords, ignores content, overlaps itself, returns garbage, throws, or answers at random.
- `index.test.ts`: the public surface and the example above.

## Rules

- Pure TypeScript with zero runtime dependencies: no npm packages.
- The compiler sees `ES2023` only (no DOM, no Node types), so the library runs in a browser, in the Electron main process and in tests alike. Take platform services (fetch, storage, a clock, randomness) as parameters.
- The public surface is `src/index.ts`; tests live in `test/*.test.ts` (vitest, no snapshots).
- Fixtures and examples are fictional and safe for work (演员甲, JFX-204, 片商一).

## Check your work

```
pnpm --filter @jfox/query typecheck
pnpm exec vitest run packages/query
pnpm exec eslint packages/query
pnpm format packages/query
```
