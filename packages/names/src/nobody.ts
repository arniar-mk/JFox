import { foldName } from './fold';
import { isPerson, type NameKind } from './types';

const words = (list: string) => new Set(list.split(', ').map((word) => foldName('studio', word)));

/** What sites write where a name is missing. */
const MISSING = words(
  'Unknown, N/A, None, Null, Other, Others, Various, Misc, Unspecified, TBA, ' +
    '不明, 不詳, 未知, 未詳, 未定, 待定, 未公開, 非公開, 其他, 其它, その他, なし, 無し, 暫無',
);

/** What they write of people instead of a name, or in brackets behind one. Nobody can be called any of these. */
const REMARKS = words(
  'Amateur, Anonymous, No Name, Uncredited, Actress, AV Actress, Actor, Director, Model, Idol, Rookie, Newcomer, Debut, Retired, Guest, ' +
    '素人, 匿名, 佚名, 無名, 名無し, 名前不明, 女優不明, 新人, 仮, 仮名, 女優, AV女優, 男優, AV男優, 演員, 監督, 導演, 出演者, 特別出演, ' +
    '客串, 多人, 群星, 現役, 引退, 已引退, 復帰, デビュー, モデル, アイドル, ゲスト, 他, ほか, 等',
);

/**
 * Whether a name, as written or folded, says nobody in particular, or no
 * certain series, studio or genre: `Unknown`, `N/A`, `---`, and for people
 * also 素人 or `Anonymous`. Such a word stands on the pages of many, so it
 * never shows that two names are of one.
 */
export function isNobody(kind: NameKind, name: string): boolean {
  const said = foldName('studio', name);
  if (!isPerson(kind)) return !said || MISSING.has(said);
  // `N/A` is nobody, but `Na` may be somebody.
  return !said || REMARKS.has(said) || (MISSING.has(said) && !/^na$/i.test(name.trim()));
}
