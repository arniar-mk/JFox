import { describe, expect, it } from 'vitest';
import { cleanName, foldName, foldTyped } from '../src';

const KINDS = ['person', 'director', 'series', 'studio', 'genre'] as const;
const person = (name: string) => foldName('person', name);

describe('foldName', () => {
  it('reads Traditional, Simplified and Japanese characters as one', () => {
    expect(person('瀨戶花子')).toBe(person('瀬戸花子'));
    expect(person('濑户花子')).toBe(person('瀬戸花子'));
    expect(person('佐々木櫻')).toBe(person('佐佐木桜'));
    expect(person('渡邉')).toBe(person('渡边'));
    expect(person('髙嶋')).toBe(person('高島'));
    expect(person('鄉田')).toBe(person('郷田'));
    expect(person('篠田')).toBe(person('筱田'));
    for (const forms of [
      ['姫路', '姬路'],
      ['渋谷', '澀谷', '涩谷'],
      ['聡明', '聰明', '聪明'],
      ['氷山', '冰山'],
      ['蘇菲婭', '苏菲娅'],
      ['沢', '澤', '泽'],
      ['浜', '濱', '滨'],
      ['脇', '胁'],
      ['苺', '莓'],
      ['菫', '堇'],
      ['剱', '剣', '劍', '剑'],
    ])
      expect(new Set(forms.map(person)).size, forms.join(' ')).toBe(1);
  });

  it('does not join two characters over a form of Japan, a sound or a stroke', () => {
    for (const pair of ['沪滤', '连联', '弁瓣', '弁辩', '坂阪', '太大'])
      expect(person(pair[0]!), pair).not.toBe(person(pair[1]!));
  });

  it('keeps people apart whose names differ in a character that Chinese writes for both', () => {
    for (const pair of [
      ...['怜憐', '幸倖', '准準', '昇升', '昇陞', '修脩', '乾幹', '乾干', '弦絃', '岩巌', '庄荘', '筑築', '里裏'],
      ...['栖棲', '机機', '郁鬱', '周週', '采採', '志誌', '征徴', '折摺', '斗闘', '致緻', '着著', '谷穀', '赞讃'],
    ]) {
      const [a, b] = [...pair].map((character) => '山田' + character);
      for (const kind of KINDS)
        expect(foldName(kind, a!) === foldName(kind, b!), `${kind} ${pair}`).toBe(
          kind !== 'person' && kind !== 'director',
        );
    }
  });

  it('is found by what somebody types on a Chinese keyboard all the same', () => {
    for (const kind of KINDS) expect(foldTyped(kind, '山田憐'), kind).toContain(foldTyped(kind, '田怜'));
    expect(foldTyped('studio', 'Name!')).toBe(foldName('studio', 'Name!'));
    expect(foldTyped('genre', 'big-hats')).toBe(foldName('genre', 'Big Hats'));
    expect(foldTyped('director', '山田 花子')).toBe(foldName('director', '山田花子'));
  });

  it('reads the surnames of a Chinese page as those of Japan', () => {
    for (const pair of ['叶葉', '云雲', '后後', '岛嶋', '龙竜', '边邉', '边邊'])
      expect(person(pair[0] + '山'), pair).toBe(person(pair[1] + '山'));
  });

  it('takes no notice of width, case, kana, spaces and middle dots', () => {
    expect(person('ﾔﾏﾀﾞ ﾊﾅｺ')).toBe(person('やまだはなこ'));
    expect(person('Ｈａｎａｋｏ　Yamada')).toBe(person('hanako yamada'));
    expect(person('マリア・テスト')).toBe(person('マリアテスト'));
  });

  it('writes a repeat mark out as the character before it', () => {
    for (const name of ['佐 々木桜', '佐・々木桜', '佐〻木桜', '佐佐木桜'])
      expect(person(name)).toBe(person('佐々木桜'));
    expect(person('佐木桜')).not.toBe(person('佐々木桜'));
    expect(person('みすゞ')).toBe(person('みすず'));
    expect(person('みすゝ')).toBe(person('みすす'));
    expect(person('ミスヾ')).toBe(person('ミスズ'));
    // Nothing stands before it.
    expect(person('々木')).toBe('々木');
  });

  it('reads the dashes of Windows and of a Mac as one', () => {
    for (const [a, b] of ['～〜', '―—', '－−'])
      expect(foldName('series', `系列一${a}前編${a}`), a! + b!).toBe(foldName('series', `系列一${b}前編${b}`));
  });

  it('keeps different names apart', () => {
    expect(person('山田花子')).not.toBe(person('山田花代'));
    expect(person('Hanako Yamada')).not.toBe(person('Yamada Hanako'));
    expect(person('続き (特別編)')).not.toBe(person('続き'));
    expect(foldName('series', '系列一＜前編＞')).not.toBe(foldName('series', '系列一＜後編＞'));
  });

  it('compares a studio by its letters and digits, a genre by its words', () => {
    expect(foldName('studio', 'Na-Me!')).toBe(foldName('studio', 'NAME'));
    expect(foldName('studio', 'Na & Me+')).toBe(foldName('studio', 'NAME'));
    expect(foldName('studio', '片商・一')).toBe(foldName('studio', '片商一'));
    expect(foldName('studio', 'Étoile')).toBe('étoile');
    expect(foldName('studio', 'Studio 1')).not.toBe(foldName('studio', 'Studio 2'));
    expect(foldName('person', 'Na-Me')).not.toBe(foldName('person', 'NaMe'));
    for (const label of ['big-hats', 'big_hats', 'big/hats', 'Big, Hats', 'Big & Hats'])
      expect(foldName('genre', label)).toBe(foldName('genre', 'Big Hats'));
  });

  it('changes nothing when it is folded again', () => {
    for (const kind of KINDS) {
      for (const name of [
        ...['佐々木　櫻', '瀧澤・Ａ', '敘述', '甚麼', 'Kawaii*', 'ヴァイオレット', '藝術', 'ﾊﾞﾙﾀﾝ'],
        ...['山田憐', '発展', '佐 々木', 'みすゞ', 'か ﾞ', 'す・゙', '一～二〜三'],
      ]) {
        const once = foldName(kind, name);
        expect(foldName(kind, once)).toBe(once);
      }
    }
  });
});

describe('cleanName', () => {
  it('drops a reading in angle brackets, odd widths and double spaces', () => {
    expect(cleanName('Baltan<ﾊﾞﾙﾀﾝ>')).toBe('Baltan');
    expect(cleanName('Baltan＜バル タン＞ One')).toBe('Baltan One');
    expect(cleanName('  片商　 一 ')).toBe('片商 一');
    expect(cleanName('<一>')).toBe('<一>');
  });

  it('keeps angle brackets that say more than how a name is read', () => {
    expect(cleanName('系列一＜前編＞')).toBe('系列一<前編>');
    expect(cleanName('Studio <One>')).toBe('Studio <One>');
  });
});
