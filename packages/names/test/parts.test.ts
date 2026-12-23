import { describe, expect, it } from 'vitest';
import { foldName, isNobody, nameParts } from '../src';

describe('nameParts', () => {
  it('finds other names of a person in brackets, each once', () => {
    expect(nameParts('person', '山田花子 (山田はな)')).toEqual(['山田花子', '山田はな']);
    expect(nameParts('person', '山田花子（はな）（ハナ）')).toEqual(['山田花子', 'はな', 'ハナ']);
    expect(nameParts('person', '山田花子 (はな) (はな) (山田花子)')).toEqual(['山田花子', 'はな']);
    expect(nameParts('person', '山田花子<山田はな>')).toEqual(['山田花子', '山田はな']);
    expect(nameParts('director', '导演甲 (Director A)')).toEqual(['导演甲', 'Director A']);
    expect(nameParts('person', '花子 (山田) (はな(山田はな))')).toEqual(['花子', '山田', 'はな', '山田はな']);
    expect(nameParts('person', 'Hanako(Hana)Yamada')).toEqual(['Hanako Yamada', 'Hana']);
    expect(nameParts('person', '山田花子) (はな')).toEqual(['山田花子', 'はな']);
    expect(nameParts('person', ' ')).toEqual([]);
  });

  it('takes a comma and a slash between two names, no middle dot', () => {
    for (const mark of ['、', ',', '，', '/', ';'])
      expect(nameParts('person', `山田花子 (山田はな${mark} 花)`)).toEqual(['山田花子', '山田はな', '花']);
    expect(nameParts('person', '山田花子 (マリア・テスト)')).toEqual(['山田花子', 'マリア・テスト']);
  });

  it('leaves out what is no name', () => {
    for (const remark of [
      ...[
        '24歳',
        '24',
        'B90',
        'T160 B90',
        '2025',
        '2025/01',
        '2025-01-02',
        '2024年',
        '★',
        '?',
        '…',
        'G',
        'Gカップ',
        'N/A',
      ],
      ...[
        '新人',
        '仮',
        '仮名',
        '素人',
        '女優',
        '女优',
        'AV女優',
        'AV女优',
        '男優',
        '引退',
        '演员',
        '匿名',
        '不明',
        '旧姓佐藤',
      ],
      ...['Amateur', 'rookie', 'DEBUT', 'Retired', 'unknown'],
    ])
      expect(nameParts('person', `山田花子 (${remark})`), remark).toEqual(['山田花子']);
    expect(nameParts('person', '山田花子（24歳、新人、山田はな）')).toEqual(['山田花子', '山田はな']);
    expect(nameParts('person', '(新人) 山田花子')).toEqual(['山田花子']);
  });

  it('leaves out what introduces a name', () => {
    for (const before of [
      '旧名:',
      '旧名：',
      '旧名 ',
      '旧芸名：',
      '別名',
      '别名：',
      '別名義:',
      '本名 ',
      '曾用名：',
      '旧：',
      '現:',
    ])
      expect(nameParts('person', `山田花子 (${before}山田はな)`), before).toEqual(['山田花子', '山田はな']);
    for (const before of ['aka', 'AKA:', 'a.k.a.', 'also known as', 'formerly', 'Formerly known as'])
      expect(nameParts('person', `Hanako Yamada (${before} Hana)`), before).toEqual(['Hanako Yamada', 'Hana']);
    for (const name of ['Akari', '現花', '名花'])
      expect(nameParts('person', `山田花子 (${name})`)).toEqual(['山田花子', name]);
  });

  it('never touches the main name', () => {
    for (const label of ['Unknown', '素人', '新人', 'S', '24', '(2025)', '(新人)'])
      expect(nameParts('person', label)).toEqual([label]);
    expect(nameParts('person', '素人 (24歳)')).toEqual(['素人']);
  });

  it('leaves the brackets of everything else in the name', () => {
    expect(nameParts('series', '系列一 (特別編)')).toEqual(['系列一 (特別編)']);
    expect(nameParts('series', '系列一<前編>')).toEqual(['系列一<前編>']);
    expect(nameParts('studio', '片商一 (东京)')).toEqual(['片商一 (东京)']);
    expect(nameParts('genre', '草帽 (Straw Hats)')).toEqual(['草帽 (Straw Hats)']);
  });
});

describe('isNobody', () => {
  it('knows the words that stand where a name is missing', () => {
    for (const kind of ['person', 'director', 'series', 'studio', 'genre'] as const) {
      for (const word of [
        'Unknown',
        'UNKNOWN',
        'N/A',
        'n / a',
        'Other',
        'Various',
        '未知',
        '不明',
        '其他',
        'その他',
        '---',
        '???',
        '',
      ])
        for (const name of [word, foldName(kind, word)]) expect(isNobody(kind, name), `${kind} ${name}`).toBe(true);
      for (const name of ['山田花子', 'Hanako Yamada', '片商一', 'Studio One', '1000'])
        expect(isNobody(kind, name), `${kind} ${name}`).toBe(false);
    }
  });

  it('knows what is said of people instead of a name', () => {
    for (const word of [
      'Amateur',
      'amateur',
      '素人',
      '匿名',
      '佚名',
      '無名',
      '无名',
      '名前不明',
      '新人',
      'Anonymous',
    ]) {
      expect(isNobody('person', word), word).toBe(true);
      // A series, a studio or a genre may be called that.
      for (const kind of ['series', 'studio', 'genre'] as const)
        expect(isNobody(kind, word), `${kind} ${word}`).toBe(false);
    }
    expect(isNobody('person', 'Na')).toBe(false);
  });
});
