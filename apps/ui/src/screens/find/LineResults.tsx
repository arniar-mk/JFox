import { useState } from 'react';
import { Button } from '../../components/Button';
import { Cover, coverRatioFor } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { LineList, LineRow } from '../../components/LineRow';
import { Skeleton } from '../../components/Skeleton';
import { TitleLink } from '../../components/TitleLink';
import type { SubtitleHit } from '../../data/types';
import { t } from '../../i18n';
import { formatCount, titleDisplayLang, titleName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import type { AsyncState } from '../../lib/hooks';
import { href } from '../../lib/routes';
import { usePreference } from '../../state/UserStoreContext';
import { lineLanguages, type LineGroup, type LineResults as Results } from './lines';
import styles from './LineResults.module.css';

/** Lines shown under a title before "show all". One more than this is shown as it is: a button for a single line is noise. */
const PREVIEW_LINES = 3;

export interface LineResultsProps {
  /** `data: null`: the request has no words to look for. `loading` also while the request is being read. */
  results: AsyncState<Results | null>;
  onRetry: () => void;
}

/** The 台词 tab: lines of dialogue that contain the words of the request, under the title they are from. */
export function LineResults({ results, onRetry }: LineResultsProps) {
  if (results.status === 'loading') return <LineSkeleton />;
  if (results.status === 'error') {
    return (
      <EmptyState
        icon="warning"
        title={t('state.error')}
        action={
          <Button variant="primary" onClick={onRetry}>
            {t('action.retry')}
          </Button>
        }
      />
    );
  }
  if (results.data === null) {
    return <EmptyState icon="subtitles" title={t('find.lines.idle')} />;
  }
  const { groups, shown, more } = results.data;
  if (groups.length === 0) return <EmptyState icon="subtitles" title={t('find.lines.none')} />;
  return (
    <div className={styles.panel}>
      <div className={styles.groups}>
        {groups.map((group) => (
          <Group key={group.title.id} group={group} />
        ))}
        {more && <p className={cx(styles.cutOff, 'num')}>{t('find.lines.cutOff', { n: formatCount(shown) })}</p>}
      </div>
    </div>
  );
}

/**
 * One title and its lines. The header's band shows where in the film the
 * lines are said (for an episodic title: in which episodes); every line
 * opens the player at that line.
 */
function Group({ group }: { group: LineGroup }) {
  const { title, hits } = group;
  const [mode] = usePreference('subtitleMode');
  const [open, setOpen] = useState(false);
  const folds = hits.length > PREVIEW_LINES + 1;
  const visible = folds && !open ? hits.slice(0, PREVIEW_LINES) : hits;
  const name = titleName(title);
  const lead = title.code ?? (title.episodeCount ? t('unit.episodes', { n: title.episodeCount }) : null);
  const headingId = `find-lines-${title.id}`;

  return (
    <div role="group" className={styles.group} aria-labelledby={headingId}>
      <TitleLink title={title} className={styles.head}>
        <Cover
          cover={title.cover}
          seed={title.id}
          ratio={coverRatioFor(title.kind)}
          radius="xs"
          className={styles.cover}
        />
        <span className={styles.main}>
          <span
            id={headingId}
            className={styles.name}
            lang={titleDisplayLang(title.name)}
          >
            {name}
          </span>
          {lead && <span className={cx(styles.code, 'num')}>{lead}</span>}
        </span>
        <span className={cx(styles.count, 'num')}>{t('find.lines.count', { n: formatCount(hits.length) })}</span>
      </TitleLink>
      <div className={styles.lines}>
        <LineList labelledBy={headingId}>
          {visible.map((hit, index) => (
            <LineRow
              key={`${hit.episodeId ?? ''}:${hit.cueIndex}`}
              startMs={hit.startMs}
              text={hit.text}
              languages={lineLanguages(mode, hit)}
              ranges={hit.ranges}
              // Said once, over the first line of each episode.
              context={hit.episodeId !== visible[index - 1]?.episodeId ? episodeOf(hit) : undefined}
              href={href.play(title.id, { lineMs: hit.startMs, episode: hit.episodeId })}
            />
          ))}
        </LineList>
        {folds && (
          <Button
            className={styles.fold}
            trailingIcon={open ? 'chevronUp' : 'chevronDown'}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? t('find.lines.fewer') : t('find.lines.all', { n: formatCount(hits.length) })}
          </Button>
        )}
      </div>
    </div>
  );
}

/** For a line from an episodic title: which episode it is in. */
function episodeOf(hit: SubtitleHit): string | undefined {
  if (hit.episodeId === null) return undefined;
  return hit.episodeNumber !== null ? t('unit.episode', { n: hit.episodeNumber }) : t('unit.special');
}

function LineSkeleton() {
  return (
    <div className={styles.panel} role="status" aria-label={t('state.loading')}>
      <div className={styles.groups}>
        {Array.from({ length: 3 }, (_, group) => (
          <div key={group} className={styles.group}>
            <div className={styles.head}>
              <Skeleton ratio={coverRatioFor('live-action')} radius="xs" className={styles.cover} />
              <span className={styles.main}>
                <Skeleton width={132} height={14} />
                <Skeleton width={64} height={12} className={styles.skeletonCode} />
              </span>
            </div>
            <div className={styles.lines}>
              {Array.from({ length: PREVIEW_LINES }, (_, line) => (
                <div key={line} className={styles.skeletonLine}>
                  <Skeleton width={54} height={12} />
                  <Skeleton width={line === 1 ? 148 : 212} height={14} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
