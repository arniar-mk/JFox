import { createCueIndex, type LanguageCode, type SubtitlePackage } from '@jfox/subtitle-core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Spinner } from '../../components/Progress';
import { useToast } from '../../components/Toast';
import { useApi } from '../../data/ApiContext';
import { playableKey, type Episode, type PlayableRef, type Stream, type TitleDetail } from '../../data/types';
import { t } from '../../i18n';
import { editionLabel, qualityLabel } from '../../i18n/content';
import { formatEpisode, formatOffset, localized, titleName } from '../../i18n/format';
import { needsVerification } from '../../lib/apiErrors';
import { connection, watchReturn } from '../../lib/connection';
import { useAsync, useStable } from '../../lib/hooks';
import { navigate } from '../../lib/navigation';
import { config } from '../../lib/platform';
import { buildHref, href, parseHash } from '../../lib/routes';
import { Backdrop } from '../../shell/Backdrop';
import { attachStream, loadHls } from '../../state/hlsEngine';
import { SimulatedClock, type MediaClock, type MediaErrorCode } from '../../state/mediaClock';
import { VideoElementClock } from '../../state/videoClock';
import { usePreference, useUserState, useUserStore } from '../../state/UserStoreContext';
import { getSubtitleOffset, rekeyState, type UserState } from '../../state/userStore';
import { useTitle } from '../../state/useTitle';
import { PlayerFrame } from './Frame';
import { TitleNotFound } from '../title/TitleNotFound';
import styles from './Frame.module.css';
import { IDLE_CLOCK, useClockValue, useLingering, usePictureInPicture, userHasActed } from './hooks';
import {
  asksForTime,
  chooseUnit,
  chosenStream,
  episodeAfter,
  lineStart,
  manualOffsetFor,
  manualOffsetOf,
  playbackDuration,
  resolveMode,
  siblingOffset,
  startPosition,
  streamsInUse,
  subtitleModes,
  type StartRequest,
  type Trouble,
} from './logic';
import { keepAudio } from './memory';
import { askPlayAddress } from './playAddress';
import { PlayerView } from './PlayerView';
import { Recovery, whatNext } from './recovery';
import { Still } from './Still';
import type { OffsetControl, StreamChoice } from './types';
import videoStyles from './Video.module.css';

export interface CataloguePlayerProps {
  titleId: string;
  /** The episode the address names; `null` for a film, or when it names none. */
  episodeId: string | null;
  /** Where the address says to start: a time of the video (`t`), a line (`line`), or the beginning (`from=start`). */
  request: StartRequest;
  /** The stream the address asks for, if any. */
  streamId: string | null;
  search: string;
  onSearch: (query: string) => void;
}

/** Progress is written this often while playing, real ms, and whenever playback stops. */
const SAVE_EVERY_MS = 5000;

const NO_LANGUAGES: readonly LanguageCode[] = [];

/**
 * A title of the catalogue: finds what to play (the film, or an episode),
 * then its streams and its subtitles, and plays it. Mount it with the title
 * as key. The title is read once; another episode loads only its own streams
 * and subtitles.
 */
export function CataloguePlayer({ titleId, episodeId, request, streamId, search, onSearch }: CataloguePlayerProps) {
  const store = useUserStore();
  // What the viewer had done when the player opened: decides the episode, the stream and where to resume.
  const [before] = useState<UserState>(() => store.getState());

  const loaded = useTitle(titleId);
  const title = loaded.status === 'ready' ? loaded.data : null;
  // Asked by a code as typed or an id since superseded: the profile has followed the title's own id, and so does what it said.
  const answered = title?.id ?? null;
  const known = useMemo(
    () => (answered !== null && answered !== titleId ? rekeyState(before, titleId, answered) : before),
    [before, titleId, answered],
  );
  const unit = useMemo(() => (title ? chooseUnit(title, episodeId, known) : null), [title, episodeId, known]);
  const chosen = unit?.kind === 'episode' ? unit.episode.id : null;

  /*
   * The address follows what plays, rewritten in place (no new history
   * entry), the rest of it kept: the episode an episodic title opened on,
   * the stream chosen in the player, and `from=start` once it has been
   * honoured (a reload later resumes instead of starting over).
   */
  const rewrite = useCallback(
    (change: Readonly<Record<string, string | null>>) => {
      // Read from the address itself: two rewrites in a row must not undo each other.
      const now = parseHash(window.location.hash);
      if (now.name !== 'play' || now.params.id !== titleId) return;
      navigate(buildHref('play', { id: titleId }, { ...now.query, ...change }), { replace: true });
    },
    [titleId],
  );
  useEffect(() => {
    if (chosen !== null && episodeId === null) rewrite({ ep: chosen });
  }, [chosen, episodeId, rewrite]);

  const back = href.title(titleId);
  if (loaded.status === 'error' && needsVerification(loaded.error)) return <NeedsVerification back={back} />;
  if (loaded.status === 'error') return <Failed back={back} retry={loaded.reload} />;
  if (loaded.status === 'loading') return <Loading back={back} />;
  if (!title) {
    // As the title page says it: the same words, the code as asked for, and the same way on.
    return (
      <PlayerFrame backFallback={href.home()}>
        <TitleNotFound id={titleId} />
      </PlayerFrame>
    );
  }
  if (!unit || unit.kind === 'missing') {
    return (
      <PlayerFrame backFallback={back} backdrop={<Backdrop cover={title.cover} />}>
        <EmptyState
          icon="find"
          title={t('player.notFound.episode')}
          detail={<WhatPlays title={title} episode={null} />}
          action={
            <Button variant="primary" href={back}>
              {t('action.details')}
            </Button>
          }
        />
      </PlayerFrame>
    );
  }
  const episode = unit.kind === 'episode' ? unit.episode : null;
  return (
    <Unit
      // Another episode is another playback: its own streams, subtitles and clock.
      key={episode?.id ?? 'film'}
      title={title}
      episode={episode}
      before={known}
      request={request}
      wantedStream={streamId}
      onAddress={rewrite}
      search={search}
      onSearch={onSearch}
    />
  );
}

/** What a dead end is about, under its title: the name, the code, the episode. */
function WhatPlays({ title, episode }: { title: TitleDetail; episode: Episode | null }) {
  const facts = [titleName(title), title.code, episode && formatEpisode(episode)].filter(Boolean);
  return <span className="num selectable">{facts.join(' · ')}</span>;
}

function Loading({ back }: { back: string }) {
  const slow = useLingering(true, 500);
  return <PlayerFrame backFallback={back}>{slow && <Spinner size={24} label={t('state.loading')} />}</PlayerFrame>;
}

function Failed({ back, retry }: { back: string; retry: () => void }) {
  return (
    <PlayerFrame backFallback={back}>
      <EmptyState
        icon="warning"
        title={t('state.error')}
        action={
          <Button variant="primary" icon="refresh" onClick={retry}>
            {t('action.retry')}
          </Button>
        }
      />
    </PlayerFrame>
  );
}

/** The sources that could tell or play it want their human check: seen to on Sources. A file of one's own still plays. */
function NeedsVerification({ back, backdrop, detail }: { back: string; backdrop?: ReactNode; detail?: ReactNode }) {
  return (
    <PlayerFrame backFallback={back} backdrop={backdrop}>
      <EmptyState
        icon="sources"
        title={t('player.verify')}
        detail={detail}
        action={
          <div className={styles.actions}>
            <Button variant="primary" icon="sources" href={href.sources()}>
              {t('player.noStreams.action')}
            </Button>
            <Button icon="file" href={href.playLocal()}>
              {t('player.local.title')}
            </Button>
          </div>
        }
      />
    </PlayerFrame>
  );
}

interface UnitProps {
  title: TitleDetail;
  episode: Episode | null;
  before: UserState;
  request: StartRequest;
  wantedStream: string | null;
  /** Rewrites part of the address in place: `null` drops a parameter. */
  onAddress: (change: Readonly<Record<string, string | null>>) => void;
  search: string;
  onSearch: (query: string) => void;
}

/** The film, or one episode: its streams and subtitles, then playback. */
function Unit({ title, episode, before, request, wantedStream, onAddress, search, onSearch }: UnitProps) {
  const api = useApi();
  const episodeId = episode?.id ?? null;
  const ref = useMemo<PlayableRef>(() => ({ titleId: title.id, episodeId }), [title.id, episodeId]);
  const loaded = useAsync(async () => {
    const [streams, pack] = await Promise.all([api.getStreams(ref), api.getSubtitlePackage(ref)]);
    return { streams, pack };
  }, [api, ref]);

  const back = href.title(title.id);
  if (loaded.status === 'error' && needsVerification(loaded.error)) {
    return (
      <NeedsVerification
        back={back}
        backdrop={<Backdrop cover={title.cover} />}
        detail={<WhatPlays title={title} episode={episode} />}
      />
    );
  }
  if (loaded.status === 'error') return <Failed back={back} retry={loaded.reload} />;
  if (loaded.status === 'loading') return <Loading back={back} />;
  if (loaded.data.streams.length === 0) {
    return (
      <PlayerFrame backFallback={back} backdrop={<Backdrop cover={title.cover} />}>
        <EmptyState
          icon="sources"
          title={t('player.noStreams')}
          detail={<WhatPlays title={title} episode={episode} />}
          action={
            <div className={styles.actions}>
              <Button variant="primary" icon="sources" href={href.sources()}>
                {t('player.noStreams.action')}
              </Button>
              <Button icon="file" href={href.playLocal()}>
                {t('player.local.title')}
              </Button>
            </div>
          }
        />
      </PlayerFrame>
    );
  }
  return (
    <Playback
      title={title}
      episode={episode}
      playable={ref}
      streams={loaded.data.streams}
      pack={loaded.data.pack}
      before={before}
      request={request}
      wantedStream={wantedStream}
      onAddress={onAddress}
      search={search}
      onSearch={onSearch}
    />
  );
}

interface PlaybackProps {
  title: TitleDetail;
  episode: Episode | null;
  playable: PlayableRef;
  /** At least one. */
  streams: readonly Stream[];
  pack: SubtitlePackage | null;
  before: UserState;
  request: StartRequest;
  wantedStream: string | null;
  onAddress: (change: Readonly<Record<string, string | null>>) => void;
  search: string;
  onSearch: (query: string) => void;
}

/** How a stream is named: `来源 A 1080p · 中字`. */
const streamName = (stream: Stream) => {
  const quality = [qualityLabel(stream.quality), stream.edition ? editionLabel(stream.edition) : null]
    .filter(Boolean)
    .join(' · ');
  return t('player.stream.name', { source: stream.sourceName, quality });
};

/**
 * How the subtitles meet a stream, in the title page's words: 已对齐,
 * 自动偏移 +2.4 秒, 手动偏移 +3.0 秒, 未对齐. `manualMs` is the viewer's own
 * offset for that stream, if any.
 */
function alignmentOf(stream: Stream, manualMs: number | null): string {
  if (manualMs !== null) return t('player.align.manual', { offset: formatOffset(manualMs) });
  switch (stream.alignment.state) {
    case 'reference':
      return t('player.align.reference');
    case 'estimated':
      return t('player.align.estimated', { offset: formatOffset(stream.alignment.offsetMs) });
    default:
      return t('player.align.unknown');
  }
}

const TROUBLES = {
  unsupported: 'player.error.unsupported',
  decode: 'player.error.decode',
  network: 'player.error.other',
  verify: 'player.verify',
} as const satisfies Record<Trouble, string>;

/** What is said in place of the picture when a stream does not play. */
function NoPicture({ trouble, retry }: { trouble: Trouble; retry: () => void }) {
  const verify = trouble === 'verify';
  return (
    <EmptyState
      size="inline"
      icon={verify ? 'sources' : 'warning'}
      title={t(TROUBLES[trouble])}
      action={
        <div className={styles.actions}>
          {verify && (
            <Button icon="sources" href={href.sources()}>
              {t('player.noStreams.action')}
            </Button>
          )}
          <Button icon="refresh" onClick={retry}>
            {t('action.retry')}
          </Button>
        </div>
      }
    />
  );
}

/** What is open in the player, and what is wrong with it. */
interface Opening {
  /** The stream the player has put in place of the viewer's own. */
  readonly standIn: string | null;
  /** Another count opens the stream anew. */
  readonly attempt: number;
  /** The stream has failed for good: what next is being found out. */
  readonly failed: MediaErrorCode | null;
  /** What the viewer is told, until they act or a stream shows something again. */
  readonly trouble: Trouble | null;
}

function Playback({
  title,
  episode,
  playable: ref,
  streams,
  pack,
  before,
  request,
  wantedStream,
  onAddress,
  search,
  onSearch,
}: PlaybackProps) {
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  const episodeId = episode?.id ?? null;
  const earlier = before.progress[playableKey(ref)] ?? null;
  const { incognito, rememberPosition, playbackRate, autoplayNext } = state.preferences;

  const [chosen, setChosen] = useState(() => chosenStream(streams, wantedStream, earlier?.streamId ?? null));
  const [{ standIn, attempt, failed, trouble }, setOpening] = useState<Opening>({
    standIn: null,
    attempt: 0,
    failed: null,
    trouble: null,
  });
  const { own, stream, kept } = streamsInUse(streams, chosen, standIn);
  const durationMs = playbackDuration(
    stream,
    pack?.durationMs,
    episode ? episode.runtimeMinutes : title.runtimeMinutes,
  );

  /*
   * The offset in effect is the viewer's own when there is one (set for this
   * stream, or for another quality of it), else the one worked out for this
   * stream. While incognito the store keeps none: what the viewer sets lasts
   * as long as this playback.
   */
  const [sessionOffsets, setSessionOffsets] = useState<Readonly<Record<string, number | null>>>({});
  const automaticMs = pack ? stream.alignment.offsetMs : 0;
  const setFor = (id: string) =>
    incognito && id in sessionOffsets ? (sessionOffsets[id] ?? null) : getSubtitleOffset(state, ref, id);
  const manualFor = (candidate: Stream) => (pack ? manualOffsetOf(candidate, streams, setFor) : null);
  const manualMs = manualFor(stream);
  const totalMs = manualMs ?? automaticMs;
  // What the stream plays with as long as nothing is kept for itself.
  const givenMs = siblingOffset(stream, streams, setFor) ?? automaticMs;
  const offset = useMemo<OffsetControl>(() => {
    const keep = (next: number) => {
      const ms = manualOffsetFor(next, givenMs);
      if (incognito) setSessionOffsets((current) => ({ ...current, [stream.id]: ms }));
      else store.setSubtitleOffset(ref, stream.id, ms);
    };
    return {
      totalMs,
      manual: manualMs !== null,
      resetLabel: t('player.offset.reset'),
      disabled: !pack,
      onChange: keep,
      onReset: () => keep(automaticMs),
    };
  }, [totalMs, manualMs, automaticMs, givenMs, pack, store, ref, stream.id, incognito]);

  /*
   * The clock. A stream with media plays in a video element (MP4 by the
   * element, HLS through hls.js); one without (the demo's) runs on a
   * simulated clock at the demo speed over a still. Another stream is
   * another clock: it takes over where the last one was. A link to a time
   * or a line opens there, paused: the viewer came to see that moment.
   * 从头播放 (`from=start`) plays from 0; any other opening resumes where the
   * viewer stopped, playing. A stream that fails while it plays is opened
   * again from the same address, where it was and as it was (the backend
   * resolves it anew: its address at the site may have expired), within its
   * budget; after that the sources are asked what is the matter (both
   * recovery.ts). A phone that was put away has lost the computer, not the
   * stream: it goes on once the line is back (lib/connection.ts), which
   * costs the stream nothing.
   */
  const media = stream.playback;
  const [element, setElement] = useState<HTMLVideoElement | null>(null);
  const [clock, setClock] = useState<MediaClock | null>(null);
  const [recovery] = useState(() => new Recovery());
  const carry = useRef<{ positionMs: number; playing: boolean; rate: number } | null>(null);
  carry.current ??= {
    positionMs: startPosition(
      {
        ...request,
        lineMs: request.lineMs !== null && pack ? lineStart(createCueIndex(pack.cues), request.lineMs) : request.lineMs,
      },
      totalMs,
      earlier,
      rememberPosition,
    ),
    playing: !asksForTime(request) && userHasActed(),
    rate: playbackRate,
  };
  const mediaUrl = media?.url ?? null;
  const mediaType = media?.mimeType ?? null;
  useEffect(() => {
    const from = carry.current!;
    const { volume, muted } = store.getState().preferences;
    let next: MediaClock & { dispose(): void };
    let release = () => {};
    // Whether playback was wanted before anything failed: a retry goes on as it was.
    let wanted = from.playing;
    if (mediaUrl !== null && mediaType !== null) {
      if (!element) return;
      const video = new VideoElementClock(element, {
        startMs: from.positionMs,
        rate: from.rate,
        volume,
        muted,
      });
      // Nothing here plays this kind of stream: said at once, never retried.
      let unplayable = false;
      const detach = attachStream(
        element,
        { url: mediaUrl, mimeType: mediaType },
        {
          loadHls,
          // Asked for once the element has the stream (hls.js loads first): a play before that would go nowhere.
          onAttached: () => {
            if (from.playing) video.play();
          },
          onFatal: (code) => video.fail(code),
          onUnsupported: () => {
            unplayable = true;
            video.fail('unsupported');
          },
        },
      );
      const again = () => setOpening((now) => ({ ...now, attempt: now.attempt + 1 }));
      let shown = false;
      let over = false;
      let stopWaiting = () => {};
      const unsubscribe = video.subscribe(() => {
        const snapshot = video.getSnapshot();
        recovery.observe(stream.id, snapshot, Date.now());
        if (!shown && snapshot.duration > 0) {
          shown = true;
          setOpening((now) => ({ ...now, trouble: null }));
        }
        if (!snapshot.error) {
          wanted = !snapshot.paused;
        } else if (!over) {
          over = true;
          const { code } = snapshot.error;
          if (unplayable) setOpening((now) => ({ ...now, trouble: 'unsupported' }));
          else if (connection.unsettled) stopWaiting = connection.whenSettled(again);
          else if (recovery.retry(stream.id, Date.now())) again();
          else setOpening((now) => ({ ...now, failed: code }));
        }
      });
      next = video;
      release = () => {
        unsubscribe();
        stopWaiting();
        element.pause();
        detach();
      };
    } else {
      const simulated = new SimulatedClock({
        durationMs,
        startMs: Math.min(from.positionMs, durationMs),
        speed: config.demoClockSpeed,
        rate: from.rate,
      });
      simulated.setVolume(volume);
      simulated.setMuted(muted);
      if (from.playing) simulated.play();
      next = simulated;
    }
    setClock(next);
    const stopKeepingAudio = keepAudio(next, store);
    return () => {
      const playing = next.status === 'error' ? wanted : !next.paused;
      carry.current = { positionMs: next.currentTime, playing, rate: next.rate };
      stopKeepingAudio();
      // Pausing first lets whoever still listens hear where playback stopped.
      next.pause();
      next.dispose();
      release();
      setClock(null);
    };
  }, [durationMs, stream.id, mediaUrl, mediaType, element, attempt, recovery, store]);
  const pictureInPicture = usePictureInPicture(mediaUrl !== null ? element : null);

  /* What next, once a stream has failed for good: another one, the same one when it is back, or the viewer's turn. */
  useEffect(() => {
    if (failed === null) return;
    const leaving = new AbortController();
    void whatNext(
      { code: failed, stream, own, streams, recovery },
      (asked) => askPlayAddress(asked.playback!.url, leaving.signal),
      (found) => setOpening((now) => ({ ...now, trouble: found })),
      leaving.signal,
    ).then((next) => {
      if (!next || leaving.signal.aborted) return;
      setOpening((now) => ({ ...now, standIn: next.id, attempt: now.attempt + 1, failed: null }));
      if (next !== stream) toast(t('player.stream.failover', { from: stream.sourceName, to: streamName(next) }));
    });
    return () => leaving.abort();
  }, [failed, stream, own, streams, recovery, toast]);

  /** Opens the viewer's own stream as if nothing had been tried: they ask for it, or the line that was gone is back. */
  const startOver = useCallback(() => {
    recovery.startOver();
    setOpening((now) => ({ standIn: null, attempt: now.attempt + 1, failed: null, trouble: null }));
  }, [recovery]);
  useEffect(() => {
    if (!trouble || trouble === 'unsupported') return;
    const stops = [connection.onOpen(startOver), watchReturn(startOver)];
    return () => stops.forEach((stop) => stop());
  }, [trouble, startOver]);

  /* Progress: now and then while playing, when playback stops, and on the way out. */
  useEffect(() => {
    if (!clock) return;
    let played = !clock.paused;
    let wasPaused = clock.paused;
    let savedAt = 0;
    let savedPosition = -1;
    const save = () => {
      savedAt = Date.now();
      savedPosition = clock.currentTime;
      store.recordProgress({
        kind: title.kind,
        titleId: ref.titleId,
        episodeId: ref.episodeId,
        positionMs: clock.currentTime,
        durationMs: clock.duration,
        streamId: kept,
      });
    };
    const unsubscribe = clock.subscribe(() => {
      const pausedNow = clock.paused;
      if (!pausedNow) played = true;
      if (played && ((pausedNow && !wasPaused) || Date.now() - savedAt >= SAVE_EVERY_MS)) save();
      wasPaused = pausedNow;
    });
    const saveLast = () => {
      if (played && clock.currentTime !== savedPosition) save();
    };
    window.addEventListener('pagehide', saveLast);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', saveLast);
      saveLast();
    };
  }, [clock, store, title.kind, ref, kept]);

  /* An episode that has run out is followed by the next one, when the viewer wants that. */
  const ended = useClockValue(clock ?? IDLE_CLOCK, (snapshot) => snapshot.status === 'ended');
  const following = episodeAfter(title, episodeId)?.id ?? null;
  useEffect(() => {
    if (ended && autoplayNext && following !== null) {
      navigate(href.play(title.id, { episode: following }), { replace: true });
    }
  }, [ended, autoplayNext, following, title.id]);

  /* Subtitles: the mode is the viewer's preference, as far as this package serves it. */
  const [preferred, setPreferred] = usePreference('subtitleMode');
  const languages = pack?.languages ?? NO_LANGUAGES;
  const modes = useMemo(() => subtitleModes(languages, true), [languages]);
  const mode = useStable(resolveMode(preferred, languages));

  // Each stream with how the subtitles meet it. The choice goes into the address too, so that a reload keeps it.
  const hasLines = pack !== null && pack.cues.length > 0;
  const streamChoice: StreamChoice | null =
    streams.length < 2
      ? null
      : {
          items: streams.map((candidate) => ({
            value: candidate.id,
            label: streamName(candidate),
            detail: hasLines ? alignmentOf(candidate, manualFor(candidate)) : undefined,
            checked: candidate.id === stream.id,
          })),
          onSelect: (id) => {
            setChosen(id);
            onAddress({ stream: id });
            if (id !== stream.id || trouble) startOver();
          },
        };

  // `from=start` has been honoured: from here on a reload resumes where the viewer is.
  const fromStart = request.fromStart === true;
  useEffect(() => {
    if (fromStart) onAddress({ from: null });
  }, [fromStart, onAddress]);

  // Under the list: the stream playing, and how the lines meet it.
  const note: ReactNode = (
    <p className="num">
      {hasLines
        ? t('player.stream.status', { stream: streamName(stream), alignment: alignmentOf(stream, manualMs) })
        : streamName(stream)}
    </p>
  );

  return (
    <PlayerView
      clock={clock ?? IDLE_CLOCK}
      timeScale={media ? 1 : config.demoClockSpeed}
      picture={
        media ? (
          <video ref={setElement} className={videoStyles.video} playsInline preload="metadata" />
        ) : (
          <Still cover={title.cover} seed={title.id} />
        )
      }
      element={media ? element : null}
      pictureInPicture={pictureInPicture}
      failure={trouble && <NoPicture trouble={trouble} retry={startOver} />}
      heading={{
        title: titleName(title),
        // The stream is named under the list of lines, with how the subtitles meet it.
        facts: [
          { text: title.code, numeric: true },
          episode && { text: formatEpisode(episode), numeric: true },
          episode && localized(episode.name),
        ],
      }}
      backFallback={href.title(title.id)}
      pack={pack}
      linesExpected={pack !== null && pack.cues.length > 0}
      wording={
        episode
          ? {
              search: t('player.lines.search.episode'),
              noMatch: t('player.lines.empty.episode'),
              noLines: t('player.lines.none.episode'),
            }
          : {
              search: t('player.lines.search.film'),
              noMatch: t('player.lines.empty.film'),
              noLines: t('player.lines.none.film'),
            }
      }
      modes={modes}
      mode={mode}
      onMode={setPreferred}
      offset={offset}
      note={note}
      streams={streamChoice}
      search={search}
      onSearch={onSearch}
    />
  );
}
