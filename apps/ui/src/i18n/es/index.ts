import { es as actresses } from '../../screens/actresses/messages';
import { es as find } from '../../screens/find/messages';
import { es as home } from '../../screens/home/messages';
import { es as library } from '../../screens/library/messages';
import { es as phone } from '../../screens/phone/messages';
import { es as player } from '../../screens/player/messages';
import { es as settings } from '../../screens/settings/messages';
import { es as sources } from '../../screens/sources/messages';
import { es as subtitles } from '../../screens/subtitles/messages';
import { es as title } from '../../screens/title/messages';
import { common } from './common';

export const esSources = { common, home, find, actresses, title, player, library, subtitles, sources, phone, settings } as const;

export const es: Readonly<Record<string, string>> = {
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
