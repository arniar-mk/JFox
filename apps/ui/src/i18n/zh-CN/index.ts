import { zhCN as actresses } from '../../screens/actresses/messages';
import { zhCN as find } from '../../screens/find/messages';
import { zhCN as home } from '../../screens/home/messages';
import { zhCN as library } from '../../screens/library/messages';
import { zhCN as phone } from '../../screens/phone/messages';
import { zhCN as player } from '../../screens/player/messages';
import { zhCN as settings } from '../../screens/settings/messages';
import { zhCN as sources } from '../../screens/sources/messages';
import { zhCN as subtitles } from '../../screens/subtitles/messages';
import { zhCN as title } from '../../screens/title/messages';
import { common } from './common';

/** The source files of the catalogue, by owner. Checked for duplicate keys in messages.test.ts. */
export const zhCNSources = { common, home, find, actresses, title, player, library, subtitles, sources, phone, settings } as const;

/**
 * The zh-CN catalogue: one flat, typed object. Shared strings come from
 * common.ts; each screen keeps its own in screens/<name>/messages.ts, so
 * screens are built without touching a shared file.
 */
export const zhCN = {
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
} as const;
