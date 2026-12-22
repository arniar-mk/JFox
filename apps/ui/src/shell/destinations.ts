import type { IconName } from '../design/icons';
import type { PlainMessageKey } from '../i18n';
import { href, type RouteName } from '../lib/routes';

export interface Destination {
  readonly route: RouteName;
  readonly label: PlainMessageKey;
  readonly icon: IconName;
  readonly to: string;
  /** Under "More" on a phone, whose tab bar has room for four places. The sidebar shows them all. */
  readonly inMore?: boolean;
}

/** The places people go to watch something. */
export const PRIMARY_DESTINATIONS: readonly Destination[] = [
  { route: 'home', label: 'nav.home', icon: 'home', to: href.home() },
  { route: 'find', label: 'nav.find', icon: 'find', to: href.find() },
  { route: 'actresses', label: 'nav.actresses', icon: 'actresses', to: href.actresses() },
  { route: 'library', label: 'nav.library', icon: 'library', to: href.library() },
  { route: 'subtitles', label: 'nav.subtitles', icon: 'subtitles', to: href.subtitles(), inMore: true },
];

/** The places that set the app up. Phone only where the build has phone access (`offeredDestinations`). */
export const UTILITY_DESTINATIONS: readonly Destination[] = [
  { route: 'sources', label: 'nav.sources', icon: 'sources', to: href.sources() },
  { route: 'phone', label: 'nav.phone', icon: 'phone', to: href.phone() },
  { route: 'settings', label: 'nav.settings', icon: 'settings', to: href.settings() },
];
