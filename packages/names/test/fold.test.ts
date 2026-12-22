import { describe, expect, it } from 'vitest';
import { cleanName, foldName, nameParts } from '../src';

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
    ])
      expect(new Set(forms.map(person)).size, forms.join(' ')).toBe(1);
  });

  it('does not join two characters over a form of Japan', () => {
    expect(person('沪')).not.toBe(person('滤'));
    expect(person('连')).not.toBe(person('联'));
  });

  it('takes no notice of width, case, kana, spaces and middle dots', () => {
    expect(person('ﾔﾏﾀﾞ ﾊﾅｺ')).toBe(person('やまだはなこ'));
    expect(person('Ｈａｎａｋｏ　Yamada')).toBe(person('hanako yamada'));
    expect(person('マリア・テスト')).toBe(person('マリアテスト'));
  });

  it('keeps different names apart', () => {
    expect(person('山田花子')).not.toBe(person('山田花代'));
    expect(person('Hanako Yamada')).not.toBe(person('Yamada Hanako'));
    expect(person('続き (特別編)')).not.toBe(person('続き'));
  });

  it('compares a studio by its letters and digits, a genre by its words', () => {
    expect(foldName('studio', 'Na-Me!')).toBe(foldName('studio', 'NAME'));
    expect(foldName('studio', '片商・一')).toBe(foldName('studio', '片商一'));
    expect(foldName('studio', 'Étoile')).toBe('étoile');
    expect(foldName('person', 'Na-Me')).not.toBe(foldName('person', 'NaMe'));
    expect(foldName('genre', 'big-hats')).toBe(foldName('genre', 'Big Hats'));
    expect(foldName('genre', 'Hats & Coats')).toBe(foldName('genre', 'hats coats'));
  });

  it('changes nothing when it is folded again', () => {
    for (const kind of ['person', 'studio', 'genre'] as const) {
      for (const name of ['佐々木　櫻', '瀧澤・Ａ', '敘述', '甚麼', 'Kawaii*', 'ヴァイオレット', '藝術', 'ﾊﾞﾙﾀﾝ']) {
        const once = foldName(kind, name);
        expect(foldName(kind, once)).toBe(once);
      }
    }
  });
});

describe('cleanName', () => {
  it('drops a reading in angle brackets, odd widths and double spaces', () => {
    expect(cleanName('Baltan<ﾊﾞﾙﾀﾝ>')).toBe('Baltan');
    expect(cleanName('  片商　 一 ')).toBe('片商 一');
    expect(cleanName('<一>')).toBe('<一>');
  });
});

describe('nameParts', () => {
  it('finds another name of a person in brackets, and no number', () => {
    expect(nameParts('person', '山田花子 (山田はな)')).toEqual(['山田花子', '山田はな']);
    expect(nameParts('person', '山田花子（はな）（ハナ）')).toEqual(['山田花子', 'はな', 'ハナ']);
    expect(nameParts('director', '导演甲 (Director A)')).toEqual(['导演甲', 'Director A']);
    expect(nameParts('person', '山田花子 (2025)')).toEqual(['山田花子']);
    expect(nameParts('person', '山田花子 (山田はな、花)')).toEqual(['山田花子', '山田はな', '花']);
    expect(nameParts('person', '花子 (山田) (はな(山田はな))')).toEqual(['花子', '山田', 'はな', '山田はな']);
    expect(nameParts('person', ' ')).toEqual([]);
  });

  it('leaves the brackets of everything else in the name', () => {
    expect(nameParts('series', '系列一 (特別編)')).toEqual(['系列一 (特別編)']);
    expect(nameParts('studio', '片商一 (东京)')).toEqual(['片商一 (东京)']);
  });
});
