# @jfox/codes

Catalogue codes as identity. The library reads the code a work is catalogued under (`JFX-204`) out of what a person typed, a file name with or without its folders, or a page title. It records how this file or stream differs from the plain release (subtitles, cut, 4K, VR, part, re-release) beside the code, never inside it. It groups files of the same work, keeps content IDs (`118jfx00204`) apart from codes until a lookup joins them, and looks up people by any of their names. Every reading says how sure it is, what it rests on and what it left out.

```ts
import { parseCode } from '@jfox/codes';

const parsed = parseCode('[字幕组] films.test@jfx-204-C 雨夜的车站 1080p.mkv');
parsed.key; // 'JFX-204'
parsed.code; // { key: 'JFX-204', label: 'JFX', number: 204, written: 'jfx-204' }
parsed.variant; // { subtitled: true, cut: 'standard', uhd: false, vr: false, part: null, reissue: false }
parsed.confidence; // 0.86
parsed.span; // { start: 17, end: 24 }: where 'jfx-204' stands in the input
parsed.evidence; // [{ flag: 'subtitled', text: 'C', start: 25, end: 26 }]
parsed.ignored; // 字幕组 (tag), films.test (site), 雨夜的车站 (text), 1080p (resolution), .mkv (extension)
parsed.notes; // ['ambiguous-c']: a lone trailing C may also be part 3 (see "The trailing C")
```

## API

Everything is exported from `src/index.ts`; nothing else is public. The readers never throw: `parseCode`, `extractCode`, `normalizeCode` and `extractCodes` answer `null` (or an empty list) for a value that is not a string or a text that holds no code.

### Reading

| Export                          | What it does                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseCode(input, options?)`    | The one code a text is about, or `null`. Of several code-shaped words the likeliest wins; variant markers are read from the whole name; folders, extensions and noise are listed in `ignored`.      |
| `extractCode(text, options?)`   | The first plausible code in running text, or `null`.                                                                                                                                                |
| `extractCodes(text, options?)`  | Every code in running text, in text order, never overlapping. Each carries only the variant written directly after it. The text is not treated as a file name: no extension or folder is set aside. |
| `normalizeCode(text, options?)` | The canonical key of what a person typed (`jfx204` → `JFX-204`), or `null` when it is not plainly one code: nothing, a content ID, two different codes, or a reading below `minConfidence`.         |
| `formatCode(code, { digits? })` | Writes `{ label, number }` the canonical way. `digits` (default 3, 1 to 12) pads wider for display; the key is unchanged.                                                                           |
| `contentIdKey(contentId)`       | `cid:` and the content ID in lower case: the key of a work known only by its content ID.                                                                                                            |
| `CONTENT_ID_KEY_PREFIX`         | `'cid:'`.                                                                                                                                                                                           |
| `normalizeText(input)`          | The folding every reading starts with (full width, dashes, brackets, spaces, invisible characters), with the offset of each unit in the input.                                                      |
| `STOP_LABELS`                   | Words that are never read as a label unless the caller names them (see "Words that are not labels").                                                                                                |

`options` (`ParseOptions`): `labels` (labels known to exist, any iterable, any case: trusted and worth +0.3), `onlyKnownLabels` (accept nothing else), `minConfidence` (default 0.5; pass 0 to see every reading). The label list is prepared once per collection object: pass the same one again, and a new one when the list changes.

### Variants

| Export                          | What it does                                                                                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLAIN_VARIANT`                 | The plain release: whole, standard cut, no subtitles of its own. Frozen.                                                                                                      |
| `makeVariant(fields?)`          | A valid variant from the fields that differ; anything invalid falls back to the plain value.                                                                                  |
| `variantFromEvidence(evidence)` | The variant a list of evidence makes. `leaked` wins over `uncut`; of several parts the first is kept. `parsed.variant` is always `variantFromEvidence(parsed.evidence)`.      |
| `variantKey(variant)`           | A stable name: the fields that are set, in a fixed order, joined by `+` (`leaked+sub+uhd+vr+re+cd2`); empty for the plain release. Equal exactly when the variants are equal. |
| `isPlainVariant(variant)`       | True when the key is empty.                                                                                                                                                   |
| `compareVariants(a, b)`         | The plain release first; then by cut, subtitles, 4K, VR, re-release; parts in order within each.                                                                              |

### Identity

`CodeLike` is a text (read with `parseCode`) or a `ParsedCode`. `IdentityOptions`: `links` (which code each content ID belongs to) and `parse` (the `ParseOptions` texts are read with).

| Export                                | What it does                                                                                                                                                                                                                                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workKey(value, options?)`            | The key a reading is filed under: the code's key; for a content ID the key it is linked to, else `cid:<content id>`. `null` when there is no code.                                                                                                                                                               |
| `sameWork(a, b, options?)`            | Same key, whatever the variant. An equivalence over everything that has a code; never true when either side has none.                                                                                                                                                                                            |
| `sameVariant(a, b, options?)`         | Same work and the same `variantKey`.                                                                                                                                                                                                                                                                             |
| `relateCodes(a, b, options?)`         | `'same-variant'`, `'same-work'`, `'possibly-same'` (only a lookup can tell: a content ID or a digit-led label and the code its letters would make), or `'different'`.                                                                                                                                            |
| `compareCodes(a, b, options?)`        | Orders a list: by label, number, codes before content IDs, then variant. Texts without a code go last. Zero exactly for the same work in the same variant.                                                                                                                                                       |
| `groupByWork(items, read?, options?)` | Puts items of one work together, variants apart, in order of first appearance; `read` says where an item's code is. Returns `{ groups, unrecognised }`. A content ID joins its code through `options.links` or through a name in the same set that carries both. The trailing C is settled against the siblings. |
| `reconcileParts(readings, options?)`  | Settles the trailing C in a set (see "The trailing C"). Everything else comes back unchanged, in the same order.                                                                                                                                                                                                 |
| `collectLinks(readings)`              | The content-ID-to-code links that names state themselves (`JFX-204 (118jfx00204).mp4`). A content ID seen with two different codes is left out.                                                                                                                                                                  |
| `contentIdOfKey(key)`                 | `cid:118jfx00204` → `118jfx00204`; `null` for the key of a code.                                                                                                                                                                                                                                                 |

### People

| Export                      | What it does                                                                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createPersonIndex(people)` | An index over `Person[]` with `lookup(name)`, `resolve(name, { exactOnly? })`, `get(id)`, `namesOf(id)`, `conflicts()`, `size` and `issues` (see "People"). |
| `foldName(name)`            | The exact-comparison form of a name: width, case, katakana and hiragana, spaces and the marks inside a name levelled.                                       |

### Types

| Type                                                           | What it is                                                                                                                               |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `ParsedCode`                                                   | One reading: `key`, `code`, `contentId`, `guesses`, `variant`, `confidence`, `span`, `evidence`, `ignored`, `notes`.                     |
| `CatalogueCode`                                                | `key` (canonical), `label` (upper case), `number` (no padding), `written` (as in the text, folded to ASCII).                             |
| `ContentId`                                                    | `value` (lower case), `prefix` (`118`, `h_1234`), `label` (the letters, upper case), `number`.                                           |
| `ParseOptions`                                                 | `labels`, `onlyKnownLabels`, `minConfidence`.                                                                                            |
| `ParseNote`                                                    | Why a reading is less (or more) sure; listed with the confidence rules below.                                                            |
| `Span`                                                         | `{ start, end }`: a half-open range in UTF-16 units of the input as given.                                                               |
| `Variant`, `Cut`, `VariantFlag`                                | `{ subtitled, cut: 'standard' \| 'uncut' \| 'leaked', uhd, vr, part: number \| null, reissue }`.                                         |
| `VariantEvidence`                                              | A span of the input and the flag it set (`part` with its number).                                                                        |
| `IgnoredPart`, `IgnoredReason`                                 | A span of the input left out of the result, and why.                                                                                     |
| `ContentIdLinks`                                               | `ReadonlyMap<string, string>` or `(contentId) => string \| null \| undefined`.                                                           |
| `CodeLike`, `CodeRelation`, `IdentityOptions`                  | See "Identity".                                                                                                                          |
| `WorkGrouping`, `WorkGroup`, `WorkMember`                      | `{ groups, unrecognised }`; a group is `{ key, code, contentIds, members }`; a member is `{ item, parsed, variant }` (its `variantKey`). |
| `Person`, `PersonAlias`, `AliasKind`                           | `{ id, name, aliases: { name, kind }[] }`; `kind` is `'spelling'`, `'reading'`, `'romanisation'` or `'former'`.                          |
| `PersonIndex`, `PersonMatch`, `PersonIssue`, `PersonIssueCode` | See "People".                                                                                                                            |
| `NormalizedText`                                               | `{ text, start, end }`: the folded text and, for each unit, the range of the input it came from.                                         |

### More answers

```ts
parseCode('118jfx00204.mp4');
// key 'cid:118jfx00204', code null,
// contentId { value: '118jfx00204', prefix: '118', label: 'JFX', number: 204 },
// guesses ['JFX-204', '118JFX-204']

extractCodes('本周新到：JFX-204-C、ktr101 4K，另见 118jfx00204。');
// JFX-204 (sub), KTR-101 (uhd), cid:118jfx00204 (plain)

groupByWork(['JFX-204A.mp4', 'JFX-204B.mp4', 'jfx204 4K.mkv', 'KTR-101-C.mp4', '118jfx00204.mp4', 'notes.txt']);
// groups: JFX-204 [cd1, cd2, uhd], KTR-101 [sub], cid:118jfx00204 [plain]; unrecognised: ['notes.txt']

sameWork('JFX-204-C', 'jfx204 4K'); // true
sameVariant('JFX-204-C', 'JFX-204 中文字幕'); // true
relateCodes('118jfx00204', 'JFX-204'); // 'possibly-same'
workKey('118jfx00204', { links: new Map([['118jfx00204', 'JFX-204']]) }); // 'JFX-204'
normalizeCode('jfx204'); // 'JFX-204'

const people = createPersonIndex([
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
people.resolve('演員甲')?.id; // 'p2'
people.resolve('ミホン・リョウコ')?.id; // 'p1': the reading, exactly (katakana and the dot are folded)
people.lookup('Ryoko Mihon'); // [{ person: p1, matched: 'みほん りょうこ', via: 'reading', exact: false }]
```

## The canonical key

A code is a label and a number. Its key is the label in upper case, one hyphen, and the number without the zeros in front, padded to at least three digits: `jfx00204`, `JFX_204`, `ＪＦＸ－２０４` and `jfx 204` are all `JFX-204`; `JFX-83` is `JFX-083`; `KTR-10240` stays `KTR-10240`. Two readings with the same key are the same work; a variant never changes the key.

- **Folding first.** Full-width forms become ASCII (NFKC); every dash and the minus sign become a hyphen, and so does the katakana long-vowel mark between a letter or digit and another (`JFXー204`); CJK brackets become `[` `]`; every kind of space becomes one space; zero-width characters and the soft hyphen are dropped. Offsets in the result are always in the input as given.
- **Label.** 2 to 8 ASCII letters. With a hyphen or an underscore after it, the label may also start with 1 to 4 digits (`300JFX-204`, a digit-led label) or hold 1 or 2 digits inside (`J2X-012`). A label the caller names in `labels` may be anything from 1 to 16 letters and digits with at least one letter (`Q`, `T28`).
- **Separator.** A hyphen or an underscore (one or two, up to two spaces around them), one or two spaces, a dot, or nothing. Three of them in a row, three spaces, or any of `/ : , + = | ~ *` and brackets keep the two apart (a line break counts as a space). A dot or a space alone is a weak separator: such a reading reaches 0.5 only when the code is all there is (`jfx 204`), when the label is known, or, for the dot, in a name written with dots for spaces (`JFX.204.1080p.x264-GROUP.mkv`).
- **Number.** 2 to 7 digits, not followed by another digit. Two digits are padded (`short-number`). Six or seven significant digits are taken only after a hyphen (`ABC-123456`, never `abc123456`). Five or more digits glued in front of the letters are a date or a counter and not part of the code (`20261213JFX-204` is `JFX-204`). One to four make a digit-led label when a hyphen or an underscore follows the letters (`0001JFX-204`), and a content ID when nothing does (`300jfx204`).
- **Round trip.** `parseCode(key).key` and `formatCode(parseCode(key).code)` are `key` again (for a label only `labels` makes acceptable, with the same `labels`).

## Variants

A variant is how a file or stream differs from the plain release of its work. It is read from the text, kept beside the key, and each flag points at the text it rests on (`evidence`).

| Flag (`variantKey`)        | Written directly after the number                                                                                                                   | Anywhere in the name (any case)                                                                                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subtitled` (`sub`)        | `C`, `CH`; `UC` and `CU` (with `uncut`)                                                                                                             | `sub`, `subs`, `subbed`, `hardsub`, `chs`, `cht`; 中文字幕(版), 中字(版), 字幕版, 内嵌字幕, 內嵌字幕, 双语字幕, 雙語字幕, 简中, 簡中, 繁中, 字幕                                                                                                  |
| `cut: 'uncut'` (`uncut`)   | `U`; `UC`, `CU`                                                                                                                                     | `uncut`, `uncensored`, `uncen`; 無修正, 无修正, 無碼, 无码, 破解版, 破解                                                                                                                                                                          |
| `cut: 'leaked'` (`leaked`) |                                                                                                                                                     | `leak`, `leaked`; 流出. Wins over `uncut`.                                                                                                                                                                                                        |
| `uhd`                      |                                                                                                                                                     | `4K`, `8K` (also `4K60fps`), `UHD`, `2160p`, `4320p`; `4KVR`, `8K VR`, `VR4K` (with `vr`)                                                                                                                                                         |
| `vr`                       |                                                                                                                                                     | `VR`, `VR180`, `VR360`, `SBS`, `HSBS`, `3DH`, `3DV`, `fisheye`; a label of four characters or more ending in `VR` (`JFXVR-012`, note `vr-from-label`)                                                                                             |
| `part` (`cd1` …)           | `A` `B` `D` `E` `F` `G` `H` (parts 1, 2, 4 to 8; `C` only through `reconcileParts`); `-1` to `-20` or `_1` to `_20`; 上 or 下 standing alone (1, 2) | `cd1`, `CD-2`, `disc 2`, `disk2`, `part2`, `Part.3`, `pt1` (1 to 99); 前編, 前篇, 前编, 上集, 上部, 上篇 (1); 後編, 後篇, 后篇, 后编, 下集, 下部, 下篇 (2)                                                                                        |
| `reissue` (`re`)           |                                                                                                                                                     | `re-release`, `rerelease`, `reissue`, `remaster`, `remastered`, `2nd edition`, `3rd edition`, `second edition`, `third edition`; リマスター, 再販, 再発売, 再发行, 再發行, 复刻(版), 復刻(版), 重制版, 重製版, 再版, 第二版, 第三版, 第2版, 第3版 |

- **Directly after** means glued to the number or after one `-`, `_` or `.`: `JFX-204C`, `JFX-204-UC`, `jfx_204_c`, `JFX-204-A-C`. After one space a suffix letter counts only when nothing else follows but separators and things set aside: `JFX-204 B.mp4` is part 2, `JFX-204 A Quiet Street` is a title. A part number needs a hyphen or an underscore: `JFX-204 2`, `JFX-204.2`, `JFX-204-0` and `JFX-204-21` are not parts, and `(2)` or `①` is a download counter (`copy`).
- **What does not count.** 无, 無, 没, 沒 or 不 in front of a subtitle phrase turns it into its opposite (`无字幕版`, `無中字`). 字幕 in front of 组, 組, 社, 库 or 庫 names a subtitle group, not subtitles (`[字幕组] JFX-204` is plain). A marker inside a longer word is not a marker (`subway`, `4Kids`, `vrooom`, `leaky`).
- **Where markers are read.** `parseCode` reads them from the whole name, from the highest folder that carries the code down to the extension, never from folders above it (`/films/4K/JFX-204.mp4` is plain). `extractCodes` gives each code only what is written directly after it: elsewhere in running text a marker belongs to no code in particular.
- **When a name says two parts**, the one directly after the code is kept, then the first in text order, and the note `conflicting-parts` says so. `evidence` lists what is directly after the code first, then the rest in text order.

### The trailing C

On its own, a C after the number (`JFX-204C`, `JFX-204-C`) reads as "subtitled", the common meaning, with the note `ambiguous-c`: a series split into A, B, C uses the same letter for its third part. `reconcileParts` (and so `groupByWork`) settles it against the set: when the same work also comes as letter parts A and B, or as part D, the C is read as part 3, its evidence turns into `{ flag: 'part', part: 3 }` and the note becomes `c-read-as-part`. Numbered parts (`cd1`, `cd2`) do not count. A C that is not alone in saying "subtitled" (`JFX-204C 中文字幕`) and the pairs `UC` and `CU` are never ambiguous. Applied twice, `reconcileParts` changes nothing more.

## Content IDs

A content ID is one lower-case word of digits, letters and a zero-padded number: `118jfx00204`, `h_1234jfx00204` (optionally one letter and an underscore, then 1 to 4 digits, 2 to 8 letters, 3 to 7 digits). Some catalogues file a work under one. It is an identifier of its own: which code it belongs to is known by looking it up, not by taking it apart.

- **Kept, never converted.** A text with only a content ID reads as `key: 'cid:118jfx00204'`, `code: null`, the note `content-id-only`. A name with both (`JFX-204 (118jfx00204).mp4`, in either order) reads as the code, with the content ID kept in `contentId`. A content ID whose letters and number are not the code's is another code (`other-code`).
- **Guesses are for lookups only.** `guesses` lists the keys the work may also be filed under: for `118jfx00204` the code its letters and number make (`JFX-204`) and the one with the digits kept (`118JFX-204`); for a digit-led label (`300JFX-204`) the code without the digits (`JFX-204`). No equality uses them: `sameWork('118jfx00204', 'JFX-204')` is false and `relateCodes` says `'possibly-same'`.
- **Joined by a link.** `workKey`, `sameWork`, `sameVariant`, `relateCodes` and `groupByWork` follow `options.links`, a map or a function from the content ID to the code's key. A key with a hyphen may be written loosely (`jfx-0204` is read as `JFX-204`); an empty answer means "not known". `groupByWork` also uses the links its own names state (`collectLinks`) and names a group known through a link only by that code.
- **A known digit-led label.** When `labels` holds `300JFX`, a glued `300jfx204` is the code `300JFX-204` rather than a content ID.

## Confidence

Every reading has a confidence from 0.01 to 0.99 in steps of 0.01: how sure the parser is that this is a catalogue code and that it was read correctly.

| Band          | Meaning                                           | What to do                                            |
| ------------- | ------------------------------------------------- | ----------------------------------------------------- |
| 0.8 and above | Read the usual way                                | Act on it: file it, open the title                    |
| 0.5 to 0.79   | Plausible, written loosely or in an unusual shape | Offer it: show it as a suggestion the person confirms |
| below 0.5     | More likely wrong than right                      | Not returned unless `minConfidence` asks for it       |

How each way of writing is scored, alone and in a title (`雨夜 … 车站`). "Why" says what moved the score; a note in backticks is one the reading carries. A test reads this table and checks every number and every note.

| Written       | Alone | In a title | Why                                                                            |
| ------------- | ----- | ---------- | ------------------------------------------------------------------------------ |
| `JFX-204`     | 0.99  | 0.92       | The usual form                                                                 |
| `jfx-204`     | 0.99  | 0.86       | Lower case                                                                     |
| `Jfx-204`     | 0.99  | 0.8        | Mixed case                                                                     |
| `JFX204`      | 0.99  | 0.8        | No separator (`compact`)                                                       |
| `jfx204`      | 0.95  | 0.7        |                                                                                |
| `Jfx204`      | 0.67  | 0.42       | Mixed case without a separator is mostly a word                                |
| `JFX_204`     | 0.99  | 0.78       | Underscore                                                                     |
| `jfx_204`     | 0.91  | 0.66       |                                                                                |
| `JFX 204`     | 0.65  | 0.45       | A space only (`weak-separator`)                                                |
| `jfx 204`     | 0.58  | 0.38       |                                                                                |
| `JFX.204`     | 0.65  | 0.45       | A dot only, in a name not written with dots throughout                         |
| `JF-204`      | 0.99  | 0.82       | Two letters: −0.1                                                              |
| `JFXABC-204`  | 0.99  | 0.89       | Six letters: −0.03                                                             |
| `300JFX-204`  | 0.99  | 0.82       | Digits in front of the label: −0.1 (`digit-led-label`)                         |
| `J2X-012`     | 0.97  | 0.72       | A digit inside the label, and two letters                                      |
| `JFX-83`      | 0.77  | 0.52       | Two digits: −0.4 (`short-number`)                                              |
| `KTR-1024`    | 0.99  | 0.88       | Four digits or more as written, zeros included: −0.04                          |
| `JFX-00204`   | 0.99  | 0.88       | (`padded`)                                                                     |
| `JFX-204R`    | 0.77  | 0.77       | One unknown letter after the number: −0.15 (`unknown-suffix`)                  |
| `JFX-204xyz`  | 0.57  | 0.57       | Several unknown letters: −0.35                                                 |
| `XYZ-2024`    | 0.7   | 0.7        | Four digits from 1950 to 2099 read as a year: 0.7 at most (`year-like-number`) |
| `KTR-1234567` | 0.7   | 0.7        | More than five digits: 0.7 at most (`long-number`)                             |
| `ABCDEFG-001` | 0.7   | 0.7        | More than six letters: 0.7 at most (`long-label`)                              |
| `jfx 2024`    | 0.34  | 0.14       | A word and a year: a weak separator, not upper case, 1900 to 2099: −0.2        |
| `118jfx00204` | 0.99  | 0.9        | A zero-padded content ID                                                       |
| `118jfx204`   | 0.7   | 0.6        | A content ID without the padding                                               |
| `118JFX00204` | 0.9   | 0.8        | A content ID not in lower case: −0.1                                           |

- **Alone** means nothing in the name but the code, its suffixes and what is set aside (site, tag, resolution, extension…): +0.25 (+0.2 with a weak separator). `JFX-204 [1080p].mp4` is as sure as `JFX-204`.
- **A known label** (`options.labels`) adds 0.3, lifts the three caps above and is accepted even where the general rule refuses (one letter, a stop label, digits at the end). `雨夜 jfx 204 车站` goes from 0.38 to 0.68.
- **Another code about as likely** in the same name (within 0.25) multiplies the confidence by 0.85 and adds `competing-code`: `JFX-204 KTR-101.mp4` is 0.78, and `normalizeCode` answers `null`. The same code written twice is not a competitor.
- **Folders and leading groups.** A code found in a folder scores 0.05 less for each folder between it and the file name (`/films/jfx_204 雨夜/video.mp4` is 0.61); a code inside the bracketed group a name starts with scores 0.15 less when another code follows the group (`[ABC-123] JFX-204` is `JFX-204`). Of equally likely readings the first in the text wins.

## Words that are not labels

`STOP_LABELS` holds the words that stand in front of a number without being a label: media and formats (`CD`, `DVD`, `HD`, `FHD`, `MP`, `HEVC`, `WEB`, `MKV`…), standards and machines (`ISO`, `UTF`, `SHA`, `RFC`, `HTTP`, `USB`, `GB`…), counters (`EP`, `SEASON`, `PART`, `VOL`, `NO`, `TOP`, `PAGE`…), camera prefixes and generic file names (`IMG`, `DSC`, `VID`, `PXL`, `GOPR`, `FILE`, `SAMPLE`, `VIDEO`, `BACKUP`…) and a few more (`PG`, `NC`, `TV`, `COVID`). `IMG_1234.jpg`, `Top 100`, `COVID-19`, `ISO-9001` and `S01E02.mkv` hold no code. A caller who knows a label of the same spelling names it in `labels` (`parseCode('TOP-100', { labels: ['TOP'] })` is `TOP-100`). Codecs, resolutions, frame rates, sizes and dates are set aside before any code is looked for (`H.264`, `x265`, `1080p`, `60fps`, `1.5GB`, `2026-12-13`).

## What is set aside

`ignored` lists every piece of the text that took no part in the result, in text order, with offsets into the input, and why:

| Reason                                | What                                                                                                                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`                                | Folders above the one the code was found in. The code is looked for in the file name and up to three folders above it.                                                                   |
| `extension`                           | A known extension at the end: video, subtitles, pictures, descriptions, archives (`.mp4`, `.srt`, `.jpg`, `.nfo`, `.zip`…), with what a download in progress adds (`.mp4.part`, `.!qB`). |
| `site`                                | A host name (`films.test`, `www.films.test`, `https://films.test/…`) or an uploader in front of `@` (`uploader@JFX-204`, also several in a row).                                         |
| `tag`                                 | A bracketed group at the start of a name that names no code (`[字幕组]`).                                                                                                                |
| `resolution`, `codec`, `size`, `date` | Technical details (`1080p`, `FHD`, `10bit`, `60fps`, `1920x1080`, `高清`; `x264`, `HEVC`, `AAC`, `WEB-DL`; `1.5GB`, `6000kbps`; `2026-12-13`).                                           |
| `copy`                                | `(1)` or `①`, as a second download adds.                                                                                                                                                 |
| `suffix`                              | Letters glued to the number that mean nothing known (`JFX-204R`).                                                                                                                        |
| `other-code`                          | Another code, or the same code a second time.                                                                                                                                            |
| `text`                                | Anything else, usually the title; cut at brackets.                                                                                                                                       |

## People

A `Person` is `{ id, name, aliases }`: one primary name as the catalogue prints it, a stable `id` (the catalogue's own, never a name) and the other ways the same person is written, each with its kind: `spelling` (other characters: traditional or old forms, another script), `reading` (in kana), `romanisation` (in Latin letters), `former` (a name used before or elsewhere).

- **Exact match.** Names are compared after `foldName`: NFKC, lower case, katakana as hiragana, spaces and `·` `・` `•` `.` `,` `'` `-` `=` removed. `ミホン・リョウコ`, `ﾐﾎﾝ ﾘｮｳｺ` and `みほん りょうこ` are one name. Marks are kept (`Ryōko` is not `Ryoko`), and so are simplified and traditional characters (`演员甲` is not `演員甲`: list the other as a `spelling`).
- **Loose match.** A name written in kana or Latin letters (up to four parts) is also compared loosely: kana are romanised, Hepburn and Kunrei spellings are brought together (`shi`/`si`, `chi`/`ti`, `tsu`/`tu`, `fu`/`hu`, `ji`/`zi`, `jyu`/`zyu`, `tch`/`cch`/`tt`, `m`/`n` before `b`, `m`, `p`), long vowels are shortened (`ō`, `ou`, `oo`, `oh`, `ー`), and with up to three parts either name order matches. `Kakū Shun'ichi`, `SHUNICHI KAKU` and `カクー シュンイチ` all find `かくう しゅんいち`. A loose match has `exact: false`. Names in Chinese characters are never read by rule: they match exactly or through an alias.
- **`lookup(name)`** lists everyone a name may mean, once each: exact matches before loose ones, primary names before aliases, then in the order of the list. `matched` is the name that matched and `via` is `'name'` or the alias's kind.
- **`resolve(name)`** returns the one person a name means: a single exact match; else, of several exact matches, the single one whose primary name it is; else, with no exact match, a single loose match (or, of several, the single one on a primary name). Anything else is `null`: a name two people answer to is not guessed. `{ exactOnly: true }` never accepts a loose match.
- **`conflicts()`** lists names more than one person answers to exactly; **`issues`** reports a repeated `id` (the first is kept), an empty name and an empty alias, and the index works regardless. **`namesOf(id)`** gives every name of a person, the primary first. The list is neither copied nor changed: build a new index when it changes.

## Measured

Measured on 14 December 2026 on an Apple M4 with Node 25.6.1. Accuracy is exact (the corpus is seeded); times vary by a few per cent from run to run. Print them again with `pnpm exec vitest run packages/codes/test/corpus.test.ts --disable-console-intercept` (and `test/adversarial.test.ts` for the last line). The corpus is generated (`test/support/corpus.ts`): invented labels, titles, sites and groups, written in the 13 ways people write codes, with variant markers and technical noise in random order, wrapped in what download tools and sites put around a name. It measures whether the rules agree with themselves over many combinations, not how often they are right on names found in the wild.

| What                 | Measured                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names with a code    | 20,000: key right 100.00%; key, variant and content ID all right 100.00%, 87.22% of them at 0.8 or more                                                                                                                    |
| Names without a code | 20,000 camera files, screenshots, episodes, dates and plain titles: 0.00% read as a code by `parseCode` and by `extractCodes`                                                                                              |
| A word and a number  | 5,000 (`room 204`, `meeting-012`): 89.74% read as a code, 46.88% at 0.8 or more; with the 8,289 labels of the corpus and `onlyKnownLabels` 0.00%, and the names with a code still 100.00% right                            |
| `parseCode`          | 9.2 µs a name (31 characters on average)                                                                                                                                                                                   |
| `extractCodes`       | 114 ms for 633,964 characters holding 20,970 codes                                                                                                                                                                         |
| `groupByWork`        | 204 ms for 20,000 names in 18,867 groups                                                                                                                                                                                   |
| `createPersonIndex`  | 50 ms for 10,000 people with two aliases each; a lookup 1.7 µs                                                                                                                                                             |
| Adversarial input    | 34 kinds of about 200,000 characters each (one letter repeated, unclosed brackets, a chain of suffixes, lone surrogates…): 52 ms for the slowest (repeated full-width codes); the work is linear in the length of the text |

## Known limits

- **A word and a number look like a code.** Without `labels`, `room 204` cannot be told from a label and its number: in the corpus 89.74% of such names are read as a code, 46.88% at 0.8 or more. Pass the catalogue's labels with `onlyKnownLabels` wherever a false reading costs something.
- **The trailing C** stays ambiguous outside a set that shows letter parts A and B (or D).
- **Content IDs** are never converted by rule; a `cid:` key joins its code only through a link.
- **Year-like and long shapes** (`XYZ-2024`, `KTR-1234567`, `ABCDEFG-001`) are read at 0.7 at most unless the label is known: offered, never acted on.
- **Other scripts.** Look-alike letters (Cyrillic, Greek), digits of other scripts and numbers in Chinese characters (`ＪＦＸ－二〇四`) are not read as a code.
- **Paths.** A text is a path when it starts like one (`/`, `C:\`, `\\`, `~/`, `./`, `file://`) or has a slash and ends in a known extension; a slash in a title is text. Only the file name and the three folders above it are searched.
- **Markers outside the tables** (`director's cut`, `special edition`, `4K60`, `.zh.srt`) are read as text.

## Rules

- Pure TypeScript with zero runtime dependencies: no npm packages.
- The compiler sees `ES2023` only (no DOM, no Node types), so the library runs in a browser, in the Electron main process and in tests alike. Platform services (fetch, storage, a clock, randomness) come in as parameters; this library needs none.
- The public surface is `src/index.ts`; tests live in `test/*.test.ts` (vitest, no snapshots). `test/index.test.ts` checks that this README names every export of `src/index.ts` and nothing else, the examples above, and every number in the confidence table.
- Work only inside `packages/codes/`. The package is already part of `pnpm typecheck`, `pnpm test` and `pnpm lint`, and `@jfox/codes` already resolves from `apps/ui`: no root file needs to change.
- Fixtures and examples are fictional and safe for work (演员甲, JFX-204, 片商一, films.test).

## Check your work

```
pnpm --filter @jfox/codes typecheck
pnpm exec vitest run packages/codes
pnpm exec eslint packages/codes
pnpm format packages/codes
```
