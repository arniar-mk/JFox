import { describe, expect, it } from 'vitest';
import { createPersonIndex, foldName, type Person } from '../src/index';

/*
 * Invented people. 見本 (mihon) means "sample", 架空 (kakū) "fictional",
 * 試作 (shisaku) "prototype": nobody is called that.
 */
const people: Person[] = [
  {
    id: 'p-jia',
    name: '演员甲',
    aliases: [
      { name: '演員甲', kind: 'spelling' },
      { name: 'Yanyuan Jia', kind: 'romanisation' },
    ],
  },
  {
    id: 'p-ryoko',
    name: '見本 涼子',
    aliases: [
      { name: 'みほん りょうこ', kind: 'reading' },
      { name: 'Mihon Ryōko', kind: 'romanisation' },
      { name: '見本 りょう', kind: 'former' },
    ],
  },
  {
    id: 'p-aoi',
    name: '架空 あおい',
    aliases: [
      { name: 'かくう あおい', kind: 'reading' },
      { name: 'Kakuu Aoi', kind: 'romanisation' },
      { name: 'そら', kind: 'former' },
    ],
  },
  {
    id: 'p-sora',
    name: '例野 そら',
    aliases: [
      { name: 'れいの そら', kind: 'reading' },
      { name: 'そら', kind: 'former' },
    ],
  },
  {
    id: 'p-ono',
    name: '試作 小野',
    aliases: [
      { name: 'しさく おの', kind: 'reading' },
      { name: 'Shisaku Ono', kind: 'romanisation' },
    ],
  },
  {
    id: 'p-ohno',
    name: '試作 大野',
    aliases: [
      { name: 'しさく おおの', kind: 'reading' },
      { name: 'Shisaku Ohno', kind: 'romanisation' },
    ],
  },
  {
    id: 'p-shun',
    name: '架空 俊一',
    aliases: [{ name: 'かくう しゅんいち', kind: 'reading' }],
  },
  { id: 'p-yi', name: '演员乙', aliases: [] },
];

const index = createPersonIndex(people);
const ids = (name: string): string[] => index.lookup(name).map((match) => match.person.id);

describe('foldName', () => {
  it('levels width, case, kana type and spacing', () => {
    expect(foldName('ミホン・リョウコ')).toBe(foldName('みほん りょうこ'));
    expect(foldName('ﾐﾎﾝ ﾘｮｳｺ')).toBe(foldName('みほんりょうこ'));
    expect(foldName('ＭＩＨＯＮ　Ｒｙōｋｏ')).toBe(foldName('mihon ryōko'));
    expect(foldName("Shun'ichi")).toBe(foldName('shun-ichi'));
    expect(foldName('  演员 甲  ')).toBe('演员甲');
  });

  it('keeps apart what is not the same name', () => {
    expect(foldName('Ryōko')).not.toBe(foldName('Ryoko'));
    expect(foldName('演员甲')).not.toBe(foldName('演員甲'));
    expect(foldName('おの')).not.toBe(foldName('おおの'));
  });

  it('is idempotent and empty for nothing', () => {
    for (const name of ['ミホン・リョウコ', 'Mihon Ryōko', '演员甲', ' a b '])
      expect(foldName(foldName(name))).toBe(foldName(name));
    expect(foldName('')).toBe('');
    expect(foldName(' ・-. ')).toBe('');
  });
});

describe('createPersonIndex: exact lookup', () => {
  it('finds a person by the primary name', () => {
    const [match, ...rest] = index.lookup('演员甲');
    expect(rest).toEqual([]);
    expect(match).toEqual({ person: people[0], matched: '演员甲', via: 'name', exact: true });
  });

  it('finds a person by each kind of alias and says which', () => {
    expect(index.lookup('演員甲')[0]).toMatchObject({ matched: '演員甲', via: 'spelling', exact: true });
    expect(index.lookup('yanyuan jia')[0]).toMatchObject({ matched: 'Yanyuan Jia', via: 'romanisation', exact: true });
    expect(index.lookup('みほん りょうこ')[0]).toMatchObject({
      matched: 'みほん りょうこ',
      via: 'reading',
      exact: true,
    });
    expect(index.lookup('見本りょう')[0]).toMatchObject({ matched: '見本 りょう', via: 'former', exact: true });
    expect(index.lookup('見本りょう')[0]!.person.id).toBe('p-ryoko');
  });

  it('does not mind spacing, width, case or which kana', () => {
    for (const name of [
      '見本涼子',
      '見本　涼子',
      ' 見本 涼子 ',
      'ミホン リョウコ',
      'ﾐﾎﾝ･ﾘｮｳｺ',
      'MIHON RYŌKO',
      'Ｍｉｈｏｎ　Ｒｙōｋｏ',
      'mihon-ryōko',
    ]) {
      expect(ids(name), name).toEqual(['p-ryoko']);
      expect(index.lookup(name)[0]!.exact, name).toBe(true);
    }
  });

  it('finds nobody for a name nobody has', () => {
    for (const name of ['', '   ', '演员丙', 'Mihon', '見本', 'りょうこ', '见本凉子'])
      expect(ids(name), name).toEqual([]);
  });

  it('returns everyone who answers to a shared alias, in list order', () => {
    expect(ids('そら')).toEqual(['p-aoi', 'p-sora']);
    expect(index.lookup('ソラ').every((match) => match.via === 'former' && match.exact)).toBe(true);
  });
});

describe('createPersonIndex: loose lookup', () => {
  it('matches a romanisation without its long-vowel marks, marked as loose', () => {
    for (const name of ['Mihon Ryoko', 'mihon ryouko', 'Mihon Ryohko', 'Mihon Ryôko', 'MIHON RYOOKO']) {
      const matches = index.lookup(name);
      expect(
        matches.map((m) => m.person.id),
        name,
      ).toEqual(['p-ryoko']);
      expect(matches[0]!.exact, name).toBe(false);
    }
  });

  it('matches either name order', () => {
    expect(ids('Ryōko Mihon')).toEqual(['p-ryoko']);
    expect(ids('Ryoko Mihon')).toEqual(['p-ryoko']);
    expect(ids('Aoi Kakuu')).toEqual(['p-aoi']);
    expect(ids('あおい かくう')).toEqual(['p-aoi']);
    expect(ids('Jia Yanyuan')).toEqual(['p-jia']);
  });

  it('matches a romanisation against a reading in kana, in either system', () => {
    expect(ids('Kakuu Shunichi')).toEqual(['p-shun']);
    expect(ids("Kakū Shun'ichi")).toEqual(['p-shun']);
    expect(ids('Kakû Syun-iti')).toEqual(['p-shun']);
    expect(ids('SHUNICHI KAKU')).toEqual(['p-shun']);
    expect(ids('カクー シュンイチ')).toEqual(['p-shun']);
    expect(index.lookup('Kakuu Shunichi')[0]).toMatchObject({
      matched: 'かくう しゅんいち',
      via: 'reading',
      exact: false,
    });
  });

  it('matches a reading written without a space', () => {
    expect(ids('かくうあおい')).toEqual(['p-aoi']);
    expect(ids('Kakuuaoi')).toEqual(['p-aoi']);
    expect(ids('aoikakuu')).toEqual(['p-aoi']);
  });

  it('puts exact matches before loose ones', () => {
    const matches = index.lookup('Shisaku Ono');
    expect(matches.map((m) => [m.person.id, m.exact])).toEqual([
      ['p-ono', true],
      ['p-ohno', false],
    ]);
    expect(index.lookup('Shisaku Ohno').map((m) => [m.person.id, m.exact])).toEqual([
      ['p-ohno', true],
      ['p-ono', false],
    ]);
  });

  it('lists a person once, by the best match', () => {
    const matches = index.lookup('みほん りょうこ');
    expect(matches).toHaveLength(1);
    expect(matches[0]!.exact).toBe(true);
  });

  it('does not read Chinese characters by rule', () => {
    expect(ids('Mihon Ryo')).toEqual([]);
    expect(ids('Yanyuan Yi')).toEqual([]);
    expect(ids('演員乙')).toEqual([]);
  });

  it('does not match on a part of a name', () => {
    for (const name of ['Mihon', 'Ryoko', 'Kakuu', 'Shisaku', 'mihon ryo']) expect(ids(name), name).toEqual([]);
  });
});

describe('the romanisation fold', () => {
  const one = (reading: string): ReturnType<typeof createPersonIndex> =>
    createPersonIndex([{ id: 'x', name: '演员丁', aliases: [{ name: reading, kind: 'reading' }] }]);

  it('brings Hepburn, Kunrei and their variants onto the same reading', () => {
    const cases: Array<[reading: string, spellings: string[]]> = [
      ['ふじつち', ['Fujitsuchi', 'Huzituti', 'fuzituchi']],
      ['しゃちょう', ['Shachou', 'Syatyo', 'shachō', 'Shacho', 'shachoh']],
      ['じゅんじ', ['Junji', 'Zyunzi', 'Jyunji']],
      ['いっせい', ['Issei']],
      ['まっちゃ', ['Matcha', 'Maccha', 'mattya']],
      ['いっち', ['Itchi', 'Icchi', 'itti']],
      ['しんば', ['Shimba', 'Shinba', 'sinba']],
      ['おおはら', ['Ohara', 'Oohara', 'Ōhara']],
      ['きょうこ', ['Kyoko', 'Kyouko', 'Kyōko', 'Kyohko']],
      ['ゆう', ['Yu', 'Yuu', 'Yū']],
      ['づき', ['Zuki', 'Dzuki']],
      ['りょーこ', ['Ryoko', 'ryouko']],
    ];
    for (const [reading, spellings] of cases) {
      const single = one(reading);
      for (const spelling of spellings) {
        expect(single.resolve(spelling)?.id, `${reading} ← ${spelling}`).toBe('x');
      }
    }
  });

  it('keeps different readings apart', () => {
    const single = one('みほん');
    for (const name of ['Mihan', 'Mihonn a', 'Nihon', 'Mihom', 'Mi', 'Mihon Mihon']) {
      expect(single.resolve(name), name).toBeNull();
    }
  });
});

describe('resolve', () => {
  it('returns the one person a name means', () => {
    expect(index.resolve('演員甲')?.id).toBe('p-jia');
    expect(index.resolve('Mihon Ryoko')?.id).toBe('p-ryoko');
    expect(index.resolve('演员乙')?.id).toBe('p-yi');
  });

  it('prefers an exact match to loose ones', () => {
    expect(index.resolve('Shisaku Ono')?.id).toBe('p-ono');
    expect(index.resolve('Shisaku Ohno')?.id).toBe('p-ohno');
    expect(index.resolve('しさく おおの')?.id).toBe('p-ohno');
  });

  it('answers null when a name cannot be told apart', () => {
    expect(index.resolve('そら')).toBeNull();
    expect(index.resolve('Shisaku Oono')).toBeNull();
    expect(index.resolve('Shisaku Ōno')).toBeNull();
  });

  it('can be told to accept exact matches only', () => {
    expect(index.resolve('Mihon Ryoko', { exactOnly: true })).toBeNull();
    expect(index.resolve('Mihon Ryōko', { exactOnly: true })?.id).toBe('p-ryoko');
    expect(index.resolve('Shisaku Ono', { exactOnly: true })?.id).toBe('p-ono');
  });

  it('answers null for nobody', () => {
    expect(index.resolve('演员丙')).toBeNull();
    expect(index.resolve('')).toBeNull();
  });

  it('prefers the person whose primary name it is to those who have it as an alias', () => {
    const withPrimary = createPersonIndex([...people, { id: 'p-sora-2', name: 'そら', aliases: [] }]);
    expect(withPrimary.lookup('そら').map((m) => m.person.id)).toEqual(['p-sora-2', 'p-aoi', 'p-sora']);
    expect(withPrimary.resolve('そら')?.id).toBe('p-sora-2');
    expect(withPrimary.resolve('SORA')?.id).toBe('p-sora-2');
  });
});

describe('the index as a whole', () => {
  it('gets a person by id and lists the names', () => {
    expect(index.size).toBe(people.length);
    expect(index.get('p-jia')).toBe(people[0]);
    expect(index.get('nobody')).toBeNull();
    expect(index.namesOf('p-jia')).toEqual(['演员甲', '演員甲', 'Yanyuan Jia']);
    expect(index.namesOf('p-yi')).toEqual(['演员乙']);
    expect(index.namesOf('nobody')).toEqual([]);
    expect(index.issues).toEqual([]);
  });

  it('reports names that more than one person answers to', () => {
    expect(index.conflicts()).toEqual([{ name: 'そら', people: [people[2], people[3]] }]);
    expect(createPersonIndex(people.slice(0, 2)).conflicts()).toEqual([]);
  });

  it('reports what is wrong with the list and works regardless', () => {
    const broken = createPersonIndex([
      { id: 'a', name: '演员甲', aliases: [{ name: '', kind: 'spelling' }] },
      { id: 'a', name: '演员乙', aliases: [] },
      { id: 'b', name: '  ', aliases: [{ name: 'Yanyuan Bing', kind: 'romanisation' }] },
      { id: 'c', name: '演员丁', aliases: [{ name: '演员丁', kind: 'spelling' }] },
    ]);
    expect(broken.issues.map((issue) => [issue.code, issue.personId])).toEqual([
      ['empty-alias', 'a'],
      ['duplicate-id', 'a'],
      ['empty-name', 'b'],
    ]);
    expect(broken.size).toBe(3);
    expect(broken.get('a')?.name).toBe('演员甲');
    expect(broken.resolve('演员乙')).toBeNull();
    expect(broken.resolve('yanyuan bing')?.id).toBe('b');
    expect(broken.namesOf('b')).toEqual(['Yanyuan Bing']);
    expect(broken.namesOf('c')).toEqual(['演员丁']);
    expect(broken.lookup('演员丁')).toEqual([expect.objectContaining({ via: 'name', exact: true })]);
    expect(broken.conflicts()).toEqual([]);
  });

  it('is empty for an empty list', () => {
    const empty = createPersonIndex([]);
    expect(empty.size).toBe(0);
    expect(empty.lookup('演员甲')).toEqual([]);
    expect(empty.resolve('演员甲')).toBeNull();
    expect(empty.conflicts()).toEqual([]);
  });

  it('does not change the list it is given', () => {
    const frozen = Object.freeze(
      people.map((person) => Object.freeze({ ...person, aliases: Object.freeze([...person.aliases]) })),
    );
    const again = createPersonIndex(frozen);
    expect(again.resolve('Mihon Ryoko')?.id).toBe('p-ryoko');
  });

  it('holds many people and still answers at once', () => {
    const syllables = [
      'か',
      'き',
      'く',
      'け',
      'こ',
      'さ',
      'し',
      'す',
      'せ',
      'そ',
      'た',
      'ち',
      'つ',
      'て',
      'と',
      'な',
      'に',
      'ぬ',
      'ね',
      'の',
    ];
    const many: Person[] = Array.from({ length: 8000 }, (_, i) => {
      const reading = `みほん ${syllables[i % 20]}${syllables[Math.floor(i / 20) % 20]}${syllables[Math.floor(i / 400) % 20]}`;
      return { id: `m${i}`, name: `演员${i}`, aliases: [{ name: reading, kind: 'reading' as const }] };
    });
    const big = createPersonIndex(many);
    expect(big.size).toBe(8000);
    expect(big.resolve('演员7999')?.id).toBe('m7999');
    expect(big.resolve('Mihon Kakaka')?.id).toBe('m0');
    expect(big.resolve('mihon tsuchika')?.id).toBe(`m${12 + 11 * 20 + 0 * 400}`);
    expect(big.conflicts()).toEqual([]);
  });
});
