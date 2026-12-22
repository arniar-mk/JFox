import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Cover, coverRatioFor, ratioValue } from '../../components/Cover';
import { IconButton } from '../../components/IconButton';
import { MetaLine } from '../../components/MetaLine';
import { Skeleton } from '../../components/Skeleton';
import { useToast } from '../../components/Toast';
import { encodeTokens } from '../../data/filters';
import type { FilterToken, FollowKind, TitleDetail, TitleSummary } from '../../data/types';
import { t, tKind } from '../../i18n';
import { genreLabel, localizeContentText } from '../../i18n/content';
import { formatDate, formatEpisode, formatRuntime, titleDisplayLang, titleName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useCompact } from '../../lib/hooks';
import { Link, goBack } from '../../lib/navigation';
import { TITLE_HEAD_ATTRIBUTE } from '../../lib/openTitle';
import { href } from '../../lib/routes';
import { useUserState, useUserStore } from '../../state/UserStoreContext';
import { isFavourite, isFollowing } from '../../state/userStore';
import { hasCredits, hasFacts, inPhrase, nameLength, type PlayTarget } from './model';
import styles from './TitleHeader.module.css';

export interface TitleHeaderProps {
  title: TitleDetail;
  /** The unit the primary action plays. */
  target: PlayTarget;
  /** The stream chosen further down the page; `null` while the streams load or when there is none. */
  streamId: string | null;
  /** False once it is known that nothing can play the title. */
  playable: boolean;
}

/**
 * The head of the title page: the poster, one shelf column wide like Home's
 * lead, and beside it what the work is called, who made it and what to do
 * with it: play it, keep it. On a phone the poster takes the whole width and
 * the rest stands under it, the button that plays first. Whatever a title
 * lacks is left out, so a work with a name and nothing else still stands.
 */
export function TitleHeader({ title, target, streamId, playable }: TitleHeaderProps) {
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  const compact = useCompact();
  const favourite = isFavourite(state, title.id);
  const { kind } = title;

  const episode = target.episode ? formatEpisode(target.episode) : null;
  const resuming = target.resumeMs !== null;
  const playLabel = episode
    ? t(resuming ? 'title.resume.episode' : 'title.play.episode', { episode: inPhrase(episode, 'end') })
    : t(resuming ? 'action.resume' : 'action.play');

  return (
    <div className={styles.top}>
      <BackButton />

      <div className={cx(styles.head, isPortrait(title) && styles.portrait)} {...HEAD}>
        <Identity title={title} />

        {(compact ? hasCredits(title) : hasFacts(title)) && (
          <div className={styles.facts}>
            <dl className={styles.factRow}>
              {title.cast.length > 0 && (
                <Fact label={tKind('meta.cast', kind)} wide={title.cast.length > 1}>
                  {title.cast.map((person) => (
                    <Followable key={person} kind="person" name={person} label={localizeContentText(person)} title={title} />
                  ))}
                </Fact>
              )}
              {title.series && (
                <Fact label={t('meta.series')}>
                  <Followable kind="series" name={title.series} label={localizeContentText(title.series)} title={title} />
                </Fact>
              )}
              {title.studio && (
                <Fact label={tKind('meta.studio', kind)}>
                  <Followable kind="studio" name={title.studio} label={localizeContentText(title.studio)} title={title} />
                </Fact>
              )}
              {title.director && (
                <Fact label={tKind('meta.director', kind)}>
                  <Followable kind="director" name={title.director} label={localizeContentText(title.director)} title={title} />
                </Fact>
              )}
            </dl>
            <dl className={styles.factRow}>
              {/* In the compact layout both stand under the name (Identity). */}
              {!compact && title.releaseDate && (
                <Fact label={tKind('meta.released', kind)} numeric>
                  {formatDate(title.releaseDate)}
                </Fact>
              )}
              {!compact && title.runtimeMinutes !== null && (
                <Fact label={t('meta.runtime')} numeric>
                  {formatRuntime(title.runtimeMinutes)}
                </Fact>
              )}
              {title.genres.length > 0 && (
                <Fact label={t('title.genres')} wide={title.genres.length > 2}>
                  <span className={styles.genres}>
                    {title.genres.map((genre) => (
                      <Followable
                        key={genre}
                        kind="genre"
                        name={genre}
                        label={genreLabel(genre)}
                        title={title}
                        className={styles.genre}
                        // Up to twenty of them: on a phone the names alone, and Find offers to follow the one opened.
                        followable={!compact}
                      />
                    ))}
                  </span>
                </Fact>
              )}
            </dl>
          </div>
        )}

        <div className={styles.actions}>
          <Button
            variant="primary"
            size="lg"
            icon="play"
            className={styles.play}
            disabled={!playable}
            // No time in the link: the player goes on from the progress it keeps (继续播放), or starts (播放).
            href={href.play(title.id, { episode: target.ref.episodeId, stream: streamId })}
          >
            {playLabel}
          </Button>
          <IconButton
            size="lg"
            icon={favourite ? 'bookmarkFilled' : 'bookmark'}
            label={t(favourite ? 'action.unfavourite' : 'action.favourite')}
            pressed={favourite}
            pressedLook="glyph"
            onClick={() => toast(t(store.toggleFavourite(title) ? 'title.favourited' : 'title.unfavourited'))}
          />
        </div>
      </div>
    </div>
  );
}

/** Where the cover that opened the page lands (lib/openTitle.ts). */
const HEAD = { [TITLE_HEAD_ATTRIBUTE]: '' };

/** A poster taller than it is wide keeps the name beside it on a phone too. */
function isPortrait({ kind }: Pick<TitleSummary, 'kind'>): boolean {
  return ratioValue(coverRatioFor(kind)) < 1;
}

/**
 * What the card that opened the page already said: the cover, the name, the
 * code. The longer the name the smaller its type, and one that is longer than
 * a few lines opens in full with the button after it.
 */
function Identity({ title }: { title: TitleSummary }) {
  const compact = useCompact();
  const name = titleName(title);
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = heading.current;
    if (!element || open) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 4);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [name, open]);

  const meta = (
    <MetaLine
      size="sm"
      separator={compact ? 'dot' : 'space'}
      className={styles.kicker}
      items={[
        title.code && { text: <span className="selectable">{title.code}</span>, numeric: true },
        title.episodeCount !== null && { text: t('unit.episodes', { n: title.episodeCount }), numeric: true },
        compact && title.releaseDate && { text: formatDate(title.releaseDate), numeric: true },
        compact && title.runtimeMinutes !== null && { text: formatRuntime(title.runtimeMinutes), numeric: true },
      ]}
    />
  );
  return (
    <>
      <Cover cover={title.cover} seed={title.id} ratio={coverRatioFor(title.kind)} eager className={styles.poster} />
      <div className={styles.names}>
        {!compact && meta}
        <h1
          ref={heading}
          id="title-name"
          className={styles.name}
          lang={titleDisplayLang(title.name)}
          data-length={nameLength(name)}
          data-open={open ? '' : undefined}
        >
          {name}
        </h1>
        {(compact || cut) && (
          <div className={styles.under}>
            {compact && meta}
            {cut && (
              <IconButton
                variant="plain"
                size="sm"
                icon="chevronDown"
                className={cx(styles.unfold, open && styles.unfolded)}
                label={t(open ? 'title.name.less' : 'title.name.more')}
                aria-expanded={open}
                aria-controls="title-name"
                onClick={() => setOpen(!open)}
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** Back to where the viewer came from; Home when the app opened on this page. The compact layout has it in the top bar. */
export function BackButton() {
  if (useCompact()) return null;
  return (
    <div className={styles.back}>
      <IconButton icon="chevronLeft" label={t('action.back')} tooltip="right" onClick={() => goBack(href.home())} />
    </div>
  );
}

/** The head while the title loads: the same grid, with what is `known` of it and placeholders for the rest. */
export function TitleHeaderSkeleton({ known }: { known: TitleSummary | null }) {
  const compact = useCompact();
  return (
    <div className={styles.top}>
      <BackButton />
      <div className={cx(styles.head, known && isPortrait(known) && styles.portrait)} {...HEAD}>
        {known ? (
          <Identity title={known} />
        ) : (
          <>
            <Skeleton ratio={coverRatioFor('live-action')} radius="lg" className={styles.poster} />
            <div className={styles.names}>
              {!compact && <Skeleton width={64} height={13} />}
              <Skeleton width="min(100%, 260px)" height={44} radius="md" className={styles.skeletonName} />
              <Skeleton width={compact ? 'min(100%, 200px)' : 'min(100%, 150px)'} height={15} />
            </div>
          </>
        )}
        {!compact && (
          <div className={styles.facts}>
            <Skeleton width="min(100%, 440px)" height={14} className={styles.skeletonLine} />
            <Skeleton width="min(100%, 320px)" height={14} className={styles.skeletonLine} />
          </div>
        )}
        <div className={styles.actions}>
          <div className={cx(styles.play, styles.skeletonPlay)}>
            <Skeleton height={42} radius="full" />
          </div>
          <Skeleton width={42} height={42} radius="full" />
        </div>
      </div>
    </div>
  );
}

function Fact({
  label,
  numeric,
  wide,
  children,
}: {
  label: string;
  numeric?: boolean;
  /** More than one value: on a phone, where facts stand two to a line, this one takes the line. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx(styles.fact, wide && styles.wide)}>
      <dt className={styles.factLabel}>{label}</dt>
      <dd className={cx(styles.factValue, numeric && 'num')}>{children}</dd>
    </div>
  );
}

/** A name that leads to everything else filed under it. */
function FindLink({ token, children }: { token: FilterToken; children: ReactNode }) {
  return (
    <Link to={href.find(undefined, encodeTokens([token]))} className={styles.link}>
      {children}
    </Link>
  );
}

/** Any followable metadata entry: the name leads to Find, the round button beside it toggles follow. */
function Followable({
  kind,
  name,
  label,
  title,
  className,
  followable = true,
}: {
  kind: FollowKind;
  name: string;
  label?: string;
  title: TitleDetail;
  className?: string;
  /** False: the name alone. */
  followable?: boolean;
}) {
  const displayName = label ?? name;
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  // Beside a name on a phone, a small round button is too easy to miss with a finger.
  const compact = useCompact();
  const following = isFollowing(state, { kind, name });
  return (
    <span className={cx(styles.followable, className)}>
      <FindLink token={{ type: kind, value: name }}>{displayName}</FindLink>
      {followable && (
        <IconButton
          variant="plain"
          size={compact ? 'md' : 'sm'}
          className={cx(styles.followBtn, following && styles.followBtnActive)}
          icon={following ? 'check' : 'plus'}
          label={t(following ? 'title.unfollow' : 'title.follow', { name: displayName })}
          pressed={following}
          pressedLook="glyph"
          onClick={() => {
            store.setFollowing({ kind, name, contentKind: title.kind }, !following);
            toast(t(following ? 'title.unfollowed' : 'title.followed', { name: displayName }));
          }}
        />
      )}
    </span>
  );
}
