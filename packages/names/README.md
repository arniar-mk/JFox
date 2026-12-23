# @jfox/names

Which spellings are one name. The sources write the same person as 山田花子, as
Hanako Yamada and as 山田はな; the interface and the backend both ask this
library, so a name is the same one in the window, in the catalogue and in what
somebody follows. Pure functions, no dependencies outside the repository.

```ts
import { createNameIndex, foldName, genreConcept, genreLabel, isNobody, nameParts, shownName } from '@jfox/names';

foldName('person', '瀨戶 花子') === foldName('person', '瀬戸花子'); // one spelling
nameParts('person', '山田花子 (山田はな、24歳)'); // ['山田花子', '山田はな']
isNobody('person', '素人'); // true
shownName('person', ['山田花子', 'Hanako Yamada'], 'en'); // 'Hanako Yamada'
genreConcept('水着') === genreConcept('Swimsuit'); // one genre
genreLabel('水着', 'zh-CN'); // '泳装'

const index = createNameIndex([{ kind: 'person', names: ['山田花子', 'Hanako Yamada'] }]);
index.key('person', 'hanako yamada') === index.key('person', '山田花子');
index.shown('person', 'Hanako Yamada', 'zh-CN'); // '山田花子'
```

- **Spelling** (`foldName`): width, case, kana, spaces, and characters with
  several forms (`src/variants.ts`). A studio is compared by its letters and
  digits, a genre by its words. For people some of these characters stay apart:
  Simplified Chinese writes 怜 for 憐 too, but in Japan 山田怜 and 山田憐 are two.
  Whoever types one of them is shown both (`foldTyped`).
- **Different names of one person** cannot be told from the names. The backend
  learns them from the sources (`desktop/app/src/jfox/entities.ts`): two names
  on one page of one source are one person. It hands them on as groups, and
  `createNameIndex` answers from those. A label with other names in brackets is
  of the one before them; remarks there (an age, 新人) are left out
  (`nameParts`).
- **Words instead of a name** (`isNobody`): `Unknown`, `N/A`, 素人. They stand on
  the pages of many, so whoever joins names by what they have in common has to
  leave them out.
- **Which name is shown** (`shownName`): one in Chinese characters to a reader of
  Chinese, one in Latin letters to everybody else. A person is shown to a reader
  of Chinese by the first name that is not in Latin letters, kana or not: it is
  the one they are known by. So a group begins with the most usual name.
- **Genres** have a table in Chinese, English and Spanish (`src/genres.ts`),
  because sources translate them. A genre is shown by one word in each language,
  whichever a source has for it, and no word stands for two genres. What the
  table does not know is linked by page like everything else.
- **Two people with one spelling** stay one: nothing here can tell them apart.

The character pairs come from OpenCC (Apache-2.0) by way of opencc-js.
