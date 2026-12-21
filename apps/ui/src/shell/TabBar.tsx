import { useEffect, useState } from 'react';
import { Sheet } from '../components/Dialog';
import { Row } from '../components/Row';
import { Icon } from '../design/icons';
import { t } from '../i18n';
import { Link } from '../lib/navigation';
import type { RouteName } from '../lib/routes';
import { offeredDestinations } from './capabilities';
import { useCapabilities } from './CatalogContext';
import { PRIMARY_DESTINATIONS, UTILITY_DESTINATIONS } from './destinations';
import styles from './TabBar.module.css';

/**
 * Compact layout: the sidebar becomes a floating tab bar. The four primary
 * destinations get a tab each; the utilities this build offers share "More".
 */
export function TabBar({ current }: { current: RouteName | null }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const utilities = offeredDestinations(UTILITY_DESTINATIONS, useCapabilities());
  const inMore = UTILITY_DESTINATIONS.some((d) => d.route === current);

  useEffect(() => setMoreOpen(false), [current]);

  return (
    <>
      <nav className={styles.bar} aria-label={t('nav.primary')}>
        {PRIMARY_DESTINATIONS.map((destination) => (
          <Link
            key={destination.route}
            to={destination.to}
            className={styles.tab}
            aria-current={current === destination.route ? 'page' : undefined}
          >
            <Icon name={destination.icon} size={22} />
            <span className={styles.label}>{t(destination.label)}</span>
          </Link>
        ))}
        <button
          type="button"
          className={styles.tab}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          data-current={inMore ? '' : undefined}
          onClick={() => setMoreOpen(true)}
        >
          <Icon name="more" size={22} />
          <span className={styles.label}>{t('nav.more')}</span>
        </button>
      </nav>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t('nav.more')}>
        <div className={styles.more}>
          {utilities.map((destination) => (
            <Row
              key={destination.route}
              href={destination.to}
              selected={current === destination.route}
              leading={<Icon name={destination.icon} size={20} />}
              title={t(destination.label)}
              trailing={<Icon name="chevronRight" size={16} />}
            />
          ))}
        </div>
      </Sheet>
    </>
  );
}
