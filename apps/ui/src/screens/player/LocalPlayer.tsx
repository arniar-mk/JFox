import { createLocalPackage, type LanguageCode } from '@jfox/subtitle-core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { DialogueBand } from '../../components/DialogueBand';
import { EmptyState } from '../../components/EmptyState';
import { IconButton } from '../../components/IconButton';
import { MetaLine } from '../../components/MetaLine';
import { Row } from '../../components/Row';
import { Select } from '../../components/Select';
import { StatusDot } from '../../components/StatusDot';
import { useToast } from '../../components/Toast';
import { Icon } from '../../design/icons';
import { t } from '../../i18n';
import { formatBytes, formatClock, formatCount, formatOffset, languageName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useAsync, useStable } from '../../lib/hooks';
import type { CoverPalette } from '../../data/types';
import { coverBackground } from '../../lib/cover';
import { href } from '../../lib/routes';
import { Backdrop } from '../../shell/Backdrop';
import {
  fileFingerprint,
  getLocalSession,
  localPackageId,
  setLocalSession,
  SUBTITLE_EXTENSIONS,
  useLocalSession,
  VIDEO_EXTENSIONS,
  type LocalSession,
} from '../../state/localPlayback';
import { usePreference, useUserState, useUserStore } from '../../state/UserStoreContext';
import { getLocalSubtitleOffset, type SubtitleMode } from '../../state/userStore';
import { VideoElementClock } from '../../state/videoClock';
import { PlayerFrame } from './Frame';
import { IDLE_CLOCK, useClockValue, usePictureInPicture, userHasActed } from './hooks';
import {
  addFiles,
  chooseLocalMode,
  chosenLocalMode,
  fileId,
  keepStaged,
  NOTHING_STAGED,
  positionOf,
  readTrack,
  rememberPosition,
  setTrackLanguage,
  stagedFiles,
  TRACK_LANGUAGES,
  trackLanguage,
  useTrackLanguages,
  type ReadTrack,
  type Staged,
} from './localFiles';
import styles from './LocalPlayer.module.css';
import { resolutionOf, useVideoPreview } from './localPreview';
import { arrangeTracks, fileTitle, manualOffsetFor, pairingIsPoor, resolveMode, subtitleModes } from './logic';
import { keepAudio } from './memory';
import { PlayerView } from './PlayerView';
import type { OffsetControl } from './types';
import videoStyles from './Video.module.css';

export interface LocalPlayerProps {
  search: string;
  onSearch: (query: string) => void;
}

const ACCEPTED = [...VIDEO_EXTENSIONS, ...SUBTITLE_EXTENSIONS];
const isAccepted = (name: string) => ACCEPTED.some((extension) => name.toLowerCase().endsWith(extension));
/** `.mp4` → `MP4`. */
const formatName = (extension: string) => extension.slice(1).toUpperCase();

const NO_LANGUAGES: readonly LanguageCode[] = [];

/*
 * Before there is a video: the light of a picture not there yet, drawn as a
 * title without art is (quietPalette), in a warm grey of its own.
 */
const QUIET: CoverPalette = ['hsl(32 7% 33%)', 'hsl(24 5% 25%)', 'hsl(210 6% 21%)', '#161618'];
const QUIET_SCREEN = coverBackground(QUIET, 'local', 16 / 9);

/** Sessions that have been played in this window: one of them still set when the screen mounts was left behind. */
const begun = new WeakSet<LocalSession>();

/**
 * A video file of the user's own (#/play/local): the files are chosen here,
 * or handed over by another screen, and played in a video element. Nothing
 * about them leaves the page.
 */
export function LocalPlayer({ search, onSearch }: LocalPlayerProps) {
  const session = useLocalSession();
  /*
   * Coming back to this address after having left it: the files are laid
   * out for choosing again instead of playing on by themselves. (Read once,
   * as the screen mounts; laying the files out twice is the same as once.)
   */
  const [returned] = useState(() => {
    const waiting = getLocalSession();
    if (!waiting || !begun.has(waiting)) return null;
    keepStaged({ video: waiting.video, subtitles: waiting.subtitles });
    return waiting;
  });
  useEffect(() => {
    if (returned && getLocalSession() === returned) setLocalSession(null);
  }, [returned]);
  if (!session || session === returned) return <LocalPicker />;
  // Another video is another playback; other subtitles for the same video are not.
  return <LocalPlayback key={fileId(session.video)} session={session} search={search} onSearch={onSearch} />;
}

/** Reads every subtitle file of a list, keeping each result with its file. */
function useTracks(files: readonly File[]) {
  const read = useAsync(
    () => Promise.all(files.map(async (file) => ({ file, track: await readTrack(file) }))),
    [files],
  );
  // While a changed list is being read, the last answer is for other files: ask per file.
  const find = (file: File): ReadTrack | null | undefined =>
    read.status === 'ready' ? read.data.find((entry) => entry.file === file)?.track : undefined;
  return { read, find };
}

/** Whether files are being dragged over the window, and what a drop anywhere in it does. */
function useWindowDrop(onFiles: (files: File[]) => void): boolean {
  const latest = useRef(onFiles);
  latest.current = onFiles;
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth++;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    // A file dropped anywhere in the window counts, and never opens in place of the app.
    const overWindow = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      depth = 0;
      setOver(false);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) latest.current(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overWindow);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overWindow);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return over;
}

/* ------------------------------------------------------------ choosing files */

/**
 * Choosing the files: the screen the video will play on, and beside it what
 * was chosen. Before anything is chosen the screen takes a drop and the one
 * white button opens the system's picker; once there is a video the screen
 * shows a frame of it, the soft light behind the page is made from that
 * frame, and the white button plays.
 */
function LocalPicker() {
  const toast = useToast();
  const [staged, setStaged] = useState<Staged>(stagedFiles);
  const update = (next: Staged) => {
    keepStaged(next);
    setStaged(next);
  };
  const add = (files: readonly File[]) => {
    const result = addFiles(staged, files);
    update(result.staged);
    if (result.refused.length > 0) {
      toast(t(result.refused.some(isAccepted) ? 'player.local.tooMany' : 'file.rejected'));
    }
  };
  const over = useWindowDrop(add);
  const input = useRef<HTMLInputElement>(null);
  const choose = () => input.current?.click();

  const { video } = staged;
  const preview = useVideoPreview(video);
  const [coverBlur] = usePreference('coverBlur');
  const { read: tracks, find } = useTracks(staged.subtitles);
  useTrackLanguages();
  const languages = useStable(staged.subtitles.map((file) => trackLanguage(file, find(file) ?? null)));
  const anything = video !== null || staged.subtitles.length > 0;
  const failed = preview?.status === 'failed';

  // The lines as they will play, for the band: the files' own timeline, as long as the video.
  const [preferred] = usePreference('subtitleMode');
  const reading = (chosenLocalMode() ?? preferred).primary;
  const lengthMs = preview?.durationMs ?? null;
  const built = useMemo(() => {
    if (tracks.status !== 'ready') return null;
    const usable = staged.subtitles.flatMap((file, i) => {
      const track = tracks.data.find((entry) => entry.file === file)?.track;
      return track ? [{ language: languages[i] ?? 'zh', cues: track.cues }] : [];
    });
    const { primary, secondary } = arrangeTracks(usable, reading);
    if (!primary) return null;
    return createLocalPackage({ id: 'staged', durationMs: lengthMs, primary, secondary });
  }, [tracks.status, tracks.data, staged.subtitles, languages, reading, lengthMs]);

  const play = () => {
    if (!video || failed) return;
    // A file that turned out not to be subtitles stays behind.
    setLocalSession({ video, subtitles: staged.subtitles.filter((file) => find(file) !== null) });
  };
  const resolution = preview ? resolutionOf(preview.width, preview.height) : null;
  const poor = built !== null && pairingIsPoor(built.pairing);

  return (
    <PlayerFrame
      backFallback={href.home()}
      layout="stage"
      backdrop={
        <Backdrop
          cover={preview?.frame ? { palette: null, imageUrl: preview.frame } : { palette: QUIET, imageUrl: null }}
        />
      }
    >
      <div className={styles.picker}>
        {/* The screen is the pointer's way: the buttons beside it say the same to a keyboard. */}
        <div
          className={cx(styles.screen, over && styles.over)}
          style={video && preview?.frame ? undefined : { background: QUIET_SCREEN }}
          aria-hidden="true"
          onClick={video && !failed ? play : choose}
        >
          {over ? (
            <span className={styles.invite}>
              <span className={styles.glyph}>
                <Icon name="import" size={24} />
              </span>
              <span className={styles.inviteText}>{t('player.local.release')}</span>
            </span>
          ) : video && failed ? (
            <span className={styles.invite}>
              <span className={styles.glyph}>
                <Icon name="warning" size={24} />
              </span>
              <span className={styles.inviteText}>
                {t(preview.failure === 'decode' ? 'player.error.decode' : 'player.error.unsupported')}
              </span>
            </span>
          ) : video ? (
            <>
              {preview?.frame && (
                <img
                  className={cx(styles.frame, coverBlur && styles.blurred)}
                  src={preview.frame}
                  alt=""
                  draggable={false}
                />
              )}
              <span className={cx(styles.glyph, styles.playGlyph)}>
                <Icon name="play" size={26} />
              </span>
            </>
          ) : (
            <span className={styles.invite}>
              <span className={styles.glyph}>
                <Icon name="import" size={24} />
              </span>
              <span className={cx(styles.inviteText, styles.dropText)}>{t('file.drop')}</span>
            </span>
          )}
        </div>

        <div className={styles.side}>
          {video && <p className={styles.kicker}>{t('player.local.fact')}</p>}
          <h1 className={cx(styles.title, video && styles.fileTitle)}>
            {video ? fileTitle(video.name) : t('player.local.title')}
          </h1>
          {video ? (
            <MetaLine
              className={styles.meta}
              items={[
                preview?.durationMs != null && { text: formatClock(preview.durationMs), numeric: true },
                resolution !== null && { text: t('player.local.resolution', { n: resolution }), numeric: true },
                { text: formatBytes(video.size), numeric: true },
              ]}
            />
          ) : (
            <dl className={styles.formats}>
              <div>
                <dt>{t('player.local.video')}</dt>
                <dd>{VIDEO_EXTENSIONS.map(formatName).join(' · ')}</dd>
              </div>
              <div>
                <dt>{t('player.local.subtitles')}</dt>
                <dd>{SUBTITLE_EXTENSIONS.map(formatName).join(' · ')}</dd>
              </div>
            </dl>
          )}

          {built && (
            <div className={styles.lines}>
              <DialogueBand
                className={styles.band}
                size="md"
                band={built.pack.band}
                durationMs={built.pack.durationMs}
                label={t('band.label')}
              />
              <p className={cx(styles.count, 'num')}>
                {poor && built.pairing ? (
                  <>
                    <StatusDot tone="attention" className={styles.dot} />
                    {t('player.pairing.poor', {
                      paired: formatCount(built.pairing.paired),
                      total: formatCount(built.pairing.paired + built.pairing.primaryOnly),
                    })}
                  </>
                ) : (
                  t('player.local.cues', { n: formatCount(built.pack.cues.length) })
                )}
              </p>
            </div>
          )}

          {staged.subtitles.length > 0 && (
            <div className={styles.files}>
              {staged.subtitles.map((file, i) => {
                const track = find(file);
                const repeats = track != null && languages.indexOf(languages[i]!) < i;
                return (
                  <Row
                    key={fileId(file)}
                    flush
                    leading={<Icon name="subtitles" size={18} />}
                    title={file.name}
                    detail={
                      track === undefined
                        ? t('player.local.reading')
                        : track === null
                          ? t('player.local.unreadable')
                          : repeats
                            ? t('player.local.sameLanguage')
                            : t('player.local.cues', { n: formatCount(track.cues.length) })
                    }
                    trailing={
                      track && (
                        <Select
                          label={t('player.local.language', { name: file.name })}
                          value={languages[i]!}
                          options={TRACK_LANGUAGES.map((code) => ({ value: code, label: languageName(code) }))}
                          onChange={(code) => setTrackLanguage(file, code)}
                        />
                      )
                    }
                    actions={
                      <IconButton
                        variant="plain"
                        size="sm"
                        icon="close"
                        label={t('player.local.remove', { name: file.name })}
                        tooltip={false}
                        onClick={() =>
                          update({ ...staged, subtitles: staged.subtitles.filter((kept) => kept !== file) })
                        }
                      />
                    }
                  />
                );
              })}
            </div>
          )}

          <div className={styles.actions}>
            {video ? (
              <Button variant="primary" size="lg" icon="play" disabled={failed} onClick={play} data-local-play="">
                {t('action.play')}
              </Button>
            ) : (
              <Button variant="primary" size="lg" icon="import" onClick={choose}>
                {t('file.choose')}
              </Button>
            )}
            {video && <IconButton size="lg" icon="import" label={t('player.local.add')} onClick={choose} />}
            {anything && (
              <IconButton
                size="lg"
                icon="close"
                label={t('player.local.clear')}
                onClick={() => update(NOTHING_STAGED)}
              />
            )}
          </div>
        </div>

        <input
          ref={input}
          type="file"
          hidden
          tabIndex={-1}
          multiple
          accept={ACCEPTED.join(',')}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (files.length > 0) add(files);
          }}
        />
      </div>
    </PlayerFrame>
  );
}

/* ------------------------------------------------------------------ playing */

function LocalPlayback({ session, search, onSearch }: { session: LocalSession } & LocalPlayerProps) {
  const store = useUserStore();
  const state = useUserState();
  const toast = useToast();
  const { video } = session;
  const { incognito, playbackRate } = state.preferences;
  useEffect(() => {
    begun.add(session);
  }, [session]);

  /* The element and its clock. The clock listens before the source is set, so a file the engine refuses is heard. */
  const [element, setElement] = useState<HTMLVideoElement | null>(null);
  const [clock, setClock] = useState<VideoElementClock | null>(null);
  const startRate = useRef(playbackRate);
  useEffect(() => {
    if (!element) return;
    const url = URL.createObjectURL(video);
    const { volume, muted } = store.getState().preferences;
    const next = new VideoElementClock(element, {
      startMs: positionOf(video),
      rate: startRate.current,
      volume,
      muted,
    });
    element.src = url;
    if (userHasActed()) next.play();
    setClock(next);
    const stopKeepingAudio = keepAudio(next, store);
    return () => {
      rememberPosition(video, next.currentTime);
      stopKeepingAudio();
      next.dispose();
      element.pause();
      element.removeAttribute('src');
      element.load();
      URL.revokeObjectURL(url);
      setClock(null);
    };
  }, [element, video, store]);
  const media = clock ?? IDLE_CLOCK;

  const pictureInPicture = usePictureInPicture(element);

  /*
   * The file is known by a fingerprint once the element has read it: the
   * offset is kept under it. Taken once, with the length the file states
   * then; a file that states none (some WebM) is known by its name and size.
   */
  const durationMs = useClockValue(media, (snapshot) => snapshot.duration);
  const status = useClockValue(media, (snapshot) => snapshot.status);
  const read = status !== 'idle' && status !== 'loading' && status !== 'error';
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  if (fingerprint === null && read) {
    setFingerprint(fileFingerprint({ name: video.name, size: video.size, durationMs }));
  }

  /* Subtitles: each file read once; the one in the language the viewer reads sets the timeline. */
  const { read: tracks, find } = useTracks(session.subtitles);
  // Re-renders when the user corrects a file's language.
  useTrackLanguages();
  const fileLanguages = useStable(session.subtitles.map((file) => trackLanguage(file, find(file) ?? null)));
  const [preferred] = usePreference('subtitleMode');
  // The mode for the user's own files is theirs alone: choosing one here leaves the viewer's preference as it is.
  const [chosen, setChosen] = useState<SubtitleMode | null>(chosenLocalMode);
  const wanted = chosen ?? preferred;
  const [reading] = useState<LanguageCode>(() => wanted.primary ?? 'zh');
  const built = useMemo(() => {
    if (tracks.status !== 'ready') return null;
    const usable = session.subtitles.flatMap((file, i) => {
      const track = tracks.data.find((entry) => entry.file === file)?.track;
      return track ? [{ language: fileLanguages[i] ?? 'zh', cues: track.cues }] : [];
    });
    const { primary, secondary } = arrangeTracks(usable, reading);
    if (!primary) return null;
    return createLocalPackage({
      id: localPackageId(fingerprint ?? 'unknown'),
      durationMs: durationMs > 0 ? durationMs : null,
      primary,
      secondary,
    });
  }, [session.subtitles, tracks.status, tracks.data, fileLanguages, reading, fingerprint, durationMs]);
  const pack = built?.pack ?? null;

  const skipped = tracks.status === 'ready' && tracks.data.some((entry) => entry.track === null);
  useEffect(() => {
    if (skipped) toast(t('player.local.skipped'));
  }, [skipped, toast]);

  const languages = pack?.languages ?? NO_LANGUAGES;
  const modes = useMemo(() => subtitleModes(languages, false), [languages]);
  const mode = useStable(resolveMode(wanted, languages));
  const onMode = (next: SubtitleMode) => {
    chooseLocalMode(next);
    setChosen(next);
  };

  /* The offset is kept for the file; while incognito only for as long as it plays. */
  const [sessionMs, setSessionMs] = useState<number | null | undefined>(undefined);
  const storedMs = fingerprint ? getLocalSubtitleOffset(state, fingerprint) : null;
  const totalMs = (incognito && sessionMs !== undefined ? sessionMs : storedMs) ?? 0;
  const offset = useMemo<OffsetControl>(() => {
    const keep = (ms: number | null) => {
      if (incognito) setSessionMs(ms);
      else if (fingerprint) store.setLocalSubtitleOffset(fingerprint, ms);
    };
    return {
      totalMs,
      manual: totalMs !== 0,
      resetLabel: t('player.offset.clear'),
      disabled: !pack || !fingerprint,
      onChange: (next) => keep(manualOffsetFor(next, 0)),
      onReset: () => keep(null),
    };
  }, [totalMs, pack, fingerprint, store, incognito]);

  /* Other files: back to the list with these laid out, or dropped straight onto the picture. */
  const change = (keepVideo: boolean) => {
    keepStaged({ video: keepVideo ? video : null, subtitles: session.subtitles });
    setLocalSession(null);
  };
  const onDropFiles = (files: File[]) => {
    const result = addFiles({ video, subtitles: session.subtitles }, files);
    setLocalSession({ video: result.staged.video ?? video, subtitles: result.staged.subtitles });
    if (result.refused.length > 0) {
      toast(t(result.refused.some(isAccepted) ? 'player.local.tooMany' : 'file.rejected'));
    }
  };

  const error = useClockValue(media, (snapshot) => snapshot.error?.code ?? null);
  const failure = error && (
    <EmptyState
      size="inline"
      icon="warning"
      title={t(
        error === 'unsupported'
          ? 'player.error.unsupported'
          : error === 'decode'
            ? 'player.error.decode'
            : 'player.error.other',
      )}
      action={
        <Button icon="file" onClick={() => change(false)}>
          {t('player.error.action')}
        </Button>
      }
    />
  );

  const poor = built !== null && pairingIsPoor(built.pairing);
  const note = (poor || totalMs !== 0) && (
    <>
      {poor && built.pairing && (
        <p className={cx(styles.warning, 'num')}>
          <StatusDot tone="attention" className={styles.dot} />
          <span>
            {t('player.pairing.poor', {
              paired: formatCount(built.pairing.paired),
              total: formatCount(built.pairing.paired + built.pairing.primaryOnly),
            })}
          </span>
        </p>
      )}
      {totalMs !== 0 && <p className="num">{t('player.align.manual', { offset: formatOffset(totalMs) })}</p>}
    </>
  );

  return (
    <PlayerView
      clock={media}
      picture={<video ref={setElement} className={videoStyles.video} playsInline preload="metadata" />}
      element={element}
      heading={{
        title: fileTitle(video.name),
        facts: [t('player.local.fact'), ...languages.map((code) => languageName(code))],
      }}
      backFallback={href.home()}
      pack={pack}
      loadingLines={tracks.status === 'loading'}
      linesExpected={session.subtitles.length > 0}
      wording={{
        search: t('player.lines.search.local'),
        noMatch: t('player.lines.empty.local'),
        noLines: t('player.lines.none.local'),
      }}
      modes={modes}
      mode={mode}
      onMode={onMode}
      offset={offset}
      note={note}
      pictureInPicture={pictureInPicture}
      topActions={<IconButton icon="file" label={t('player.local.change')} onClick={() => change(true)} />}
      failure={failure}
      search={search}
      onSearch={onSearch}
      onDropFiles={onDropFiles}
    />
  );
}
