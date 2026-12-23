import { BrandMark } from '../components/BrandMark';
import { StatusDot } from '../components/StatusDot';
import { useApiMode, useWatched } from '../data/ApiContext';
import { encodeTokens } from '../data/filters';
import type { ContentKind, FollowTarget } from '../data/types';
import { Icon } from '../design/icons';
import { t, tKind } from '../i18n';
import { followLabel } from '../i18n/content';
import { cx } from '../lib/cx';
import { Link } from '../lib/navigation';
import { PREVIEWS_ENABLED } from '../lib/preview';
import { href, type RouteName } from '../lib/routes';
import { useUserState } from '../state/UserStoreContext';
import { followKey, selectFollows } from '../state/userStore';
import { offeredDestinations } from './capabilities';
import { useCapabilities, useContentKind, useIsComputer } from './CatalogContext';
import { PRIMARY_DESTINATIONS, UTILITY_DESTINATIONS, type Destination } from './destinations';
import styles from './Sidebar.module.css';

function NavLink({ destination, current, mark }: { destination: Destination; current: boolean; mark?: string }) {
  return (
    <Link to={destination.to} className={styles.item} aria-current={current ? 'page' : undefined}>
      <Icon name={destination.icon} size={17} />
      <span className={styles.itemLabel}>{t(destination.label)}</span>
      {mark && <span className={styles.mark} role="img" aria-label={mark} />}
    </Link>
  );
}

/** A device scanned the pairing code and waits to be allowed: said on the sidebar, wherever the user is. */
function PhoneWaiting({ current }: { current: boolean }) {
  const access = useWatched('phone-access', (api) => api.getPhoneAccess(), []);
  const waiting =
    access.status === 'ready' && access.data.canManage && access.data.devices.some((d) => d.state === 'pending');
  const destination = UTILITY_DESTINATIONS.find((d) => d.route === 'phone')!;
  return <NavLink destination={destination} current={current} mark={waiting ? t('nav.phoneWaiting') : undefined} />;
}

/** A newer version of the app is out: a mark on 设置, where it is offered. */
function UpdateReady({ current }: { current: boolean }) {
  const update = useWatched('update', async (api) => (api.getUpdate ? api.getUpdate() : null), []);
  const destination = UTILITY_DESTINATIONS.find((d) => d.route === 'settings')!;
  const ready = update.status === 'ready' && Boolean(update.data?.latest);
  return <NavLink destination={destination} current={current} mark={ready ? t('nav.updateReady') : undefined} />;
}

function followRole(follow: FollowTarget, kind: ContentKind): string {
  const within = follow.contentKind ?? kind;
  switch (follow.kind) {
    case 'person':
      return tKind('meta.cast', within);
    case 'series':
      return t('meta.series');
    case 'director':
      return tKind('meta.director', within);
    case 'studio':
      return tKind('meta.studio', within);
    case 'genre':
      return t('meta.genre');
  }
}

/** The floating translucent sidebar: four destinations, the follow list, the utilities this build offers. */
export function Sidebar({ current }: { current: RouteName | null }) {
  const state = useUserState();
  const { kind } = useContentKind();
  // The list shows who is followed within the content kind in view.
  const follows = selectFollows(state, kind);
  const { preferences } = state;
  const computer = useIsComputer();
  const utilities = offeredDestinations(UTILITY_DESTINATIONS, useCapabilities());
  const mode = useApiMode();
  // Only a development build runs the demo: a release build has no marker for it.
  const demo = PREVIEWS_ENABLED && mode === 'demo';
  return (
    <aside className={styles.sidebar}>
      {/* Desktop shell: the window's corner, with its buttons, is the handle the window is dragged by. */}
      <div className={cx(styles.handle, 'window-drag')} aria-hidden="true" />
      <div className={cx(styles.brand, 'window-drag')}>
        <Link to={href.home()} className={styles.wordmark}>
          <BrandMark size={20} className={styles.brandMark} />
          <span>{t('app.name')}</span>
        </Link>
        {preferences.incognito && (
          <span className={styles.incognito} role="img" aria-label={t('incognito.on')}>
            <Icon name="incognito" size={15} />
          </span>
        )}
      </div>
      {/* The app's window shows the demo data (development builds): said once, quietly, where it is always seen. */}
      {demo && <StatusDot tone="idle" label={t('nav.demo')} className={cx(styles.demo, 'window-drag')} />}

      <nav aria-label={t('nav.primary')} className={styles.group}>
        {PRIMARY_DESTINATIONS.map((destination) => (
          <NavLink key={destination.route} destination={destination} current={current === destination.route} />
        ))}
      </nav>

      <div className={styles.follows}>
        {follows.length > 0 && (
          <>
            <h2 className={styles.groupLabel} id="sidebar-follows">
              {t('nav.follows')}
            </h2>
            <ul className={cx(styles.group, styles.scroll)} aria-labelledby="sidebar-follows">
              {follows.map((follow) => (
                <li key={followKey(follow)}>
                  {/* A follow opens Find filtered by it: the follow kinds are filter token types. */}
                  <Link
                    to={href.find(undefined, encodeTokens([{ type: follow.kind, value: follow.name }]))}
                    className={styles.item}
                  >
                    <span className={styles.itemLabel} title={followLabel(follow.kind, follow.name)}>
                      {followLabel(follow.kind, follow.name)}
                    </span>
                    <span className={styles.followRole}>{followRole(follow, kind)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <nav aria-label={t('nav.more')} className={styles.group}>
        {utilities.map((destination) =>
          destination.route === 'phone' && computer ? (
            <PhoneWaiting key={destination.route} current={current === destination.route} />
          ) : destination.route === 'settings' && computer ? (
            <UpdateReady key={destination.route} current={current === destination.route} />
          ) : (
            <NavLink key={destination.route} destination={destination} current={current === destination.route} />
          ),
        )}
      </nav>
    </aside>
  );
}
