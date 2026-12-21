import type { ComponentType } from 'react';
import { PREVIEWS_ENABLED } from './lib/preview';
import type { RouteName } from './lib/routes';
import ActressesScreen from './screens/actresses/ActressesScreen';
import FindScreen from './screens/find/FindScreen';
import HomeScreen from './screens/home/HomeScreen';
import KitScreen from './screens/kit/KitScreen';
import LibraryScreen from './screens/library/LibraryScreen';
import PhoneScreen from './screens/phone/PhoneScreen';
import PlayerScreen from './screens/player/PlayerScreen';
import SettingsScreen from './screens/settings/SettingsScreen';
import SourcesScreen from './screens/sources/SourcesScreen';
import SubtitlesScreen from './screens/subtitles/SubtitlesScreen';
import TitleScreen from './screens/title/TitleScreen';
import { NotFound } from './shell/NotFound';

export interface ScreenEntry {
  readonly Screen: ComponentType;
  /** The screen owns the whole viewport: no sidebar, top bar or tab bar. */
  readonly immersive?: boolean;
}

/** Which component renders each route. Screens are replaced in place; this table does not change. */
export const SCREENS: Readonly<Record<RouteName, ScreenEntry>> = {
  home: { Screen: HomeScreen },
  find: { Screen: FindScreen },
  actresses: { Screen: ActressesScreen },
  title: { Screen: TitleScreen },
  play: { Screen: PlayerScreen, immersive: true },
  // The player renders both; `useRoute().name` tells it which.
  playLocal: { Screen: PlayerScreen, immersive: true },
  library: { Screen: LibraryScreen },
  subtitles: { Screen: SubtitlesScreen },
  sources: { Screen: SourcesScreen },
  phone: { Screen: PhoneScreen },
  settings: { Screen: SettingsScreen },
  // The gallery is for development: a release build has none (and no design notes inside the app).
  kit: { Screen: PREVIEWS_ENABLED ? KitScreen : NotFound },
};
