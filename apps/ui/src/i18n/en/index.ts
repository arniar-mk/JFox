import { en as actresses } from '../../screens/actresses/messages';
import { en as find } from '../../screens/find/messages';
import { en as home } from '../../screens/home/messages';
import { en as library } from '../../screens/library/messages';
import { en as phone } from '../../screens/phone/messages';
import { en as player } from '../../screens/player/messages';
import { en as settings } from '../../screens/settings/messages';
import { en as sources } from '../../screens/sources/messages';
import { en as subtitles } from '../../screens/subtitles/messages';
import { en as title } from '../../screens/title/messages';
import { common } from './common';

export const enSources = { common, home, find, actresses, title, player, library, subtitles, sources, phone, settings } as const;

/** English. Complete for the shell, the primitives and Home; screens add theirs as they are translated. */
export const en: Readonly<Record<string, string>> = {
  ...common,
  ...home,
  ...find,
  ...actresses,
  ...title,
  ...player,
  ...library,
  ...subtitles,
  ...sources,
  ...phone,
  ...settings,
};
