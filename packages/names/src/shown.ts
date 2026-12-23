import { genreLabel, type GenreLanguage } from './genres';
import { isPerson, type NameKind } from './types';

const HAN = /[\u3400-\u9fff]/;
const KANA = /[\u3040-\u30ff]/;
const EAST_ASIAN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** How far a name is from what somebody reads in a language: 0 is best. */
function distance(kind: NameKind, name: string, language: string): number {
  const eastAsian = EAST_ASIAN.test(name);
  if (!language.startsWith('zh')) return eastAsian ? 1 : 0;
  // People are known by the name they use, often in kana; one in characters may be a former one.
  if (isPerson(kind)) return eastAsian ? 0 : 1;
  // Chinese characters, then the name as written in Japan; a brand is better known by its Latin letters than in kana.
  if (HAN.test(name) && !KANA.test(name)) return 0;
  if (kind === 'studio') return eastAsian ? 2 : 1;
  return eastAsian ? 1 : 2;
}

/**
 * Which of several names of one thing to show in an interface language
 * (`zh-CN`, `en`, `es`): characters to a reader of Chinese, for people kana as
 * well, Latin letters to everybody else, as far as such a name is known.
 * Between two that read equally well, the one given first. A genre has a label
 * of its own.
 */
export function shownName(kind: NameKind, names: readonly string[], language: string): string {
  if (kind === 'genre') {
    const key: GenreLanguage = language.startsWith('zh') ? 'zh-CN' : language.startsWith('es') ? 'es' : 'en';
    for (const name of names) {
      const label = genreLabel(name, key);
      if (label !== null) return label;
    }
  }
  let best = names[0] ?? '';
  let far = distance(kind, best, language);
  for (const name of names) {
    const now = distance(kind, name, language);
    if (now < far) [best, far] = [name, now];
  }
  return best;
}
