import { useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Cover } from '../../components/Cover';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { SectionHeader } from '../../components/SectionHeader';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { useApi } from '../../data/ApiContext';
import { namesOf } from '../../data/names';
import type { ContentKind, FollowKind, FollowTarget } from '../../data/types';
import { t, tKind } from '../../i18n';
import { followLabel } from '../../i18n/content';
import { formatTitleCount } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useAsync, useMediaQuery, useStable } from '../../lib/hooks';
import { Link } from '../../lib/navigation';
import { href } from '../../lib/routes';
import { useUserStore } from '../../state/UserStoreContext';
import { followKey } from '../../state/userStore';
import { useControlSize } from './controlSize';
import { keepFocusNear } from './focus';
import { followHref, followPlaces, loadFollowFacts, type FollowFacts } from './libraryData';
import styles from './LibraryScreen.module.css';

/** Show two rows of four or three rows of two before "全部". */
const SHOWN = { wide: 8, compact: 6 } as const;
const KIND_ORDER: readonly FollowKind[] = ['person', 'series', 'director', 'studio', 'genre'];

/** What a follow is, in the words of its content kind: 演员 or 声优, 系列, 导演 or 监督, 片商 or 制作, 题材. */
function roleOf(follow: FollowTarget, kind: ContentKind): string {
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

function kindLabel(followKind: FollowKind, kind: ContentKind): string {
  return roleOf({ kind: followKind, name: '' }, kind);
}

export interface FollowsProps {
  follows: readonly FollowTarget[];
  kind: ContentKind;
  id: string;
}

/**
 * 关注: the people and series the user follows. Each opens Find with that
 * filter; the control at its end unfollows, and the toast takes that back.
 */
export function Follows({ follows, kind, id }: FollowsProps) {
  const api = useApi();
  const store = useUserStore();
  const toast = useToast();
  const compact = useMediaQuery('(max-width: 680px)');
  const size = useControlSize();
  const [all, setAll] = useState(false);
  const [selectedKind, setSelectedKind] = useState<FollowKind | 'all'>('all');
  const headingId = `${id}-title`;

  // Read again only when the list itself changes, or the names known for somebody in it.
  const counted = useStable(follows.map((follow) => ({ ...follow, names: namesOf(follow.kind, follow.name) })));
  const facts = useAsync(() => loadFollowFacts(api, counted, kind), [api, counted, kind]);
  const factsOf = new Map(facts.data?.map((entry) => [followKey(entry.follow), entry]));

  const countsByKind = new Map<FollowKind, number>();
  for (const follow of follows) {
    countsByKind.set(follow.kind, (countsByKind.get(follow.kind) ?? 0) + 1);
  }
  const presentKinds = KIND_ORDER.filter((k) => countsByKind.has(k));
  const activeKind = selectedKind !== 'all' && countsByKind.has(selectedKind) ? selectedKind : 'all';
  const filtered = activeKind === 'all' ? follows : follows.filter((follow) => follow.kind === activeKind);

  const limit = compact ? SHOWN.compact : SHOWN.wide;
  const shown = all ? filtered : filtered.slice(0, limit);

  const unfollow = (follow: FollowTarget, item: Element | null) => {
    // The places among all the follows (of every kind), so that "undo" puts every name back there.
    const places = followPlaces(store.getState().follows, follow);
    if (places.length === 0) return;
    keepFocusNear(item, () => document.getElementById(id)?.querySelector<HTMLElement>('a[href], button'));
    store.setFollowing(follow, false);
    toast({
      message: t('library.follows.removed', { name: followLabel(follow.kind, follow.name) }),
      action: {
        label: t('action.undo'),
        onAction: () => places.forEach((place) => store.restoreFollow(place.follow, place.index)),
      },
    });
  };

  return (
    <section id={id} className={styles.section} aria-labelledby={headingId}>
      <SectionHeader
        id={headingId}
        title={t('library.follows')}
        className={cx(filtered.length > limit && styles.headerWithAction)}
        action={
          filtered.length > limit && (
            <Button aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? t('library.follows.fewer') : t('library.follows.all', { n: filtered.length })}
            </Button>
          )
        }
      />
      {presentKinds.length >= 2 && (
        <div className={styles.followFilters} role="group" aria-label={t('library.follows.filter')}>
          <button
            type="button"
            className={cx(styles.followFilterPill, activeKind === 'all' && styles.followFilterPillActive)}
            aria-pressed={activeKind === 'all'}
            onClick={() => setSelectedKind('all')}
          >
            {t('library.follows.filterAll')} <span className="num">{follows.length}</span>
          </button>
          {presentKinds.map((followKind) => (
            <button
              key={followKind}
              type="button"
              className={cx(styles.followFilterPill, activeKind === followKind && styles.followFilterPillActive)}
              aria-pressed={activeKind === followKind}
              onClick={() => setSelectedKind(followKind)}
            >
              {kindLabel(followKind, kind)} <span className="num">{countsByKind.get(followKind)}</span>
            </button>
          ))}
        </div>
      )}
      {follows.length === 0 ? (
        <EmptyState
          size="section"
          icon="person"
          title={t('library.empty.follows')}
          action={<Button href={href.find()}>{t('library.empty.action')}</Button>}
        />
      ) : (
        <ul className={cx(styles.followList, size === 'md' && styles.followListTouch)} aria-labelledby={headingId}>
          {shown.map((follow) => {
            const known = factsOf.get(followKey(follow));
            const count = known?.count;
            const label = followLabel(follow.kind, follow.name);
            return (
              <li key={followKey(follow)} className={styles.follow}>
                <Link to={followHref(follow)} className={styles.followLink}>
                  <FollowFace follow={follow} facts={known} loading={facts.status === 'loading'} />
                  <span className={styles.followText}>
                    <span className={styles.followName}>{label}</span>
                    <span className={styles.followDetail}>
                      {roleOf(follow, kind)}
                      {count !== undefined && (
                        <>
                          <span className={styles.dot} aria-hidden="true">
                            ·
                          </span>
                          <span className="num">{formatTitleCount(count)}</span>
                        </>
                      )}
                    </span>
                  </span>
                </Link>
                <span className={styles.followActions}>
                  <IconButton
                    variant="plain"
                    size={size}
                    icon="close"
                    label={t('library.unfollow', { name: label })}
                    onClick={(event) => unfollow(follow, event.currentTarget.closest('li'))}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** px: the side of a follow's face. */
const FACE = 40;

/**
 * The face of a follow: the cover of its newest title, cropped square, round
 * for a person. A follow none of whose titles has a cover gets its monogram;
 * one still being read, the shape alone.
 */
function FollowFace({
  follow,
  facts,
  loading,
}: {
  follow: FollowTarget;
  facts: FollowFacts | undefined;
  loading: boolean;
}) {
  const round = follow.kind === 'person' || follow.kind === 'director';
  if (facts?.face) {
    return (
      <Cover
        cover={facts.face.cover}
        seed={facts.face.id}
        ratio="1 / 1"
        radius="sm"
        className={cx(styles.face, round && styles.faceRound)}
      />
    );
  }
  if (loading) return <Skeleton width={FACE} height={FACE} radius={round ? 'full' : 'sm'} className={styles.face} />;
  return (
    <Avatar
      name={followLabel(follow.kind, follow.name)}
      size={FACE}
      shape={round ? 'round' : 'square'}
      className={cx(styles.face, !round && styles.faceSquare)}
    />
  );
}
