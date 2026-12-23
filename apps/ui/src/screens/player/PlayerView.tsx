import { createCueIndex, type LanguageCode, type SubtitlePackage } from '@jfox/subtitle-core';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { IconButton } from '../../components/IconButton';
import { MetaLine, type MetaItem } from '../../components/MetaLine';
import { Spinner } from '../../components/Progress';
import { t } from '../../i18n';
import { formatOffset } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useAutoHide } from '../../lib/hooks';
import { goBack } from '../../lib/navigation';
import type { MediaClock } from '../../state/mediaClock';
import { usePreference } from '../../state/UserStoreContext';
import { SUBTITLE_SCALE, type SubtitleMode } from '../../state/userStore';
import { Controls, Transport } from './Controls';
import {
  useAspect,
  useBriefNote,
  useClockValue,
  useDebouncedEffect,
  useElementHeight,
  useFullscreen,
  useLingering,
  usePlayerLayout,
} from './hooks';
import { LinePanel } from './LinePanel';
import { listLanguages, SEEK_STEP_MS, shortcutFor, stepOffset, VOLUME_STEP, type ModeOption } from './logic';
import { panelMemory } from './memory';
import styles from './PlayerView.module.css';
import { Subtitles } from './Subtitles';
import { useSystemSubtitles } from './systemSubtitles';
import type { LineWording, OffsetControl, PictureInPicture, StreamChoice } from './types';

export interface PlayerViewProps {
  clock: MediaClock;
  /** Media seconds per real second: 1 for a video, more for the demo clock. Default 1. */
  timeScale?: number;
  /** What is watched: a video element, or a still standing in for one. Beside the open list it is smaller. */
  picture: ReactNode;
  /** The video element in it, once there is one: its shape, and full screen on an iPhone. */
  element?: HTMLVideoElement | null;
  heading: { readonly title: string; readonly facts: readonly MetaItem[] };
  /** Where the way back leads when the player was opened directly. */
  backFallback: string;
  /** The subtitles; `null` when there are none (or not yet). */
  pack: SubtitlePackage | null;
  /** The subtitles are still being read. */
  loadingLines?: boolean;
  /** There are, or will be, lines: over the picture, only then does the bar offer the list. */
  linesExpected: boolean;
  /** How the list of lines words itself for what is watched. */
  wording: LineWording;
  modes: readonly ModeOption[];
  mode: SubtitleMode;
  onMode: (mode: SubtitleMode) => void;
  offset: OffsetControl;
  /** Quiet lines under the list: how the subtitles were aligned. */
  note?: ReactNode;
  streams?: StreamChoice | null;
  pictureInPicture?: PictureInPicture | null;
  /** Round buttons at the top right of the picture. */
  topActions?: ReactNode;
  /** Shown over the picture instead of it: the video cannot be played. */
  failure?: ReactNode;
  /** The search of the list as the address had it. */
  search: string;
  /** Told, a moment after typing stops, what the search is now. */
  onSearch: (query: string) => void;
  /** Files dropped on the player (a video of the user's own is playing). */
  onDropFiles?: (files: File[]) => void;
}

const NO_LANGUAGES: readonly LanguageCode[] = [];

/** Two taps on one side of the picture, this close together, skip instead of bringing up the controls. */
const DOUBLE_TAP_MS = 280;

/**
 * The player itself, whatever plays: the picture with the subtitles in it,
 * the way back and the title at the top left, and the controls, which go away
 * while watching. In a window the list of lines opens beside the picture from
 * the bar. A phone has no such list: the whole screen is for the picture,
 * upright in its middle, sideways filling it.
 */
export function PlayerView({
  clock,
  timeScale = 1,
  picture,
  element = null,
  heading,
  backFallback,
  pack,
  loadingLines = false,
  linesExpected,
  wording,
  modes,
  mode,
  onMode,
  offset,
  note,
  streams = null,
  pictureInPicture = null,
  topActions,
  failure,
  search,
  onSearch,
  onDropFiles,
}: PlayerViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const layout = usePlayerLayout();
  const phone = layout !== 'window';
  const aspect = useAspect(element);
  const fullscreen = useFullscreen(element, aspect);
  const [corner, setCorner] = useState<HTMLElement | null>(null);

  const paused = useClockValue(clock, (snapshot) => snapshot.paused);
  const status = useClockValue(clock, (snapshot) => snapshot.status);
  // An error without a message is being seen to: tried again, or asked about.
  const busy = status === 'loading' || status === 'buffering' || status === 'error';
  const waiting = useLingering(busy && !failure, 400);
  const chrome = useAutoHide(!paused && status !== 'error' && !failure);
  const [said, say] = useBriefNote();
  const [skipped, saySkipped] = useBriefNote(700);
  const [subtitleSize] = usePreference('subtitleSize');

  const index = useMemo(() => createCueIndex(pack?.cues ?? []), [pack]);
  const languages = pack?.languages ?? NO_LANGUAGES;
  useSystemSubtitles(element, index.cues, mode, offset.totalMs);

  /*
   * The list of lines, in a window only. It opens beside the picture on
   * request, when the address already searches it, or when it was left open
   * on this visit.
   */
  const [wantsPanel, setWantsPanel] = useState(() => panelMemory.open || search !== '');
  const beside = !phone && linesExpected && wantsPanel;
  const setPanel = useCallback((open: boolean) => {
    panelMemory.open = open;
    setWantsPanel(open);
  }, []);
  const collapsePanel = useCallback(() => {
    setPanel(false);
    // The list goes and takes the focus with it: back to the button that brings it up again.
    root.current?.querySelector<HTMLElement>('[data-player-panel]')?.focus({ preventScroll: true });
  }, [setPanel]);
  const [query, setQuery] = useState(search);
  useDebouncedEffect(query, 400, onSearch);
  const rowLanguages = useMemo(() => listLanguages(mode, languages), [mode, languages]);

  /* What keeps the chrome up although nothing moves: the pointer resting on it, the keyboard in it, a menu open. */
  const holds = useRef({ pointer: false, focus: false, menu: false });
  const latestChrome = useRef(chrome);
  latestChrome.current = chrome;
  const setHold = useCallback((key: 'pointer' | 'focus' | 'menu', on: boolean) => {
    if (holds.current[key] === on) return;
    holds.current[key] = on;
    latestChrome.current.hold(holds.current.pointer || holds.current.focus || holds.current.menu);
  }, []);
  const holdPointer = useCallback((inside: boolean) => setHold('pointer', inside), [setHold]);
  const holdMenu = useCallback((open: boolean) => setHold('menu', open), [setHold]);
  const focusProps = {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.target.matches(':focus-visible')) setHold('focus', true);
    },
    onBlur: () => setHold('focus', false),
  };

  /* Keys. Read through a ref so that the listener is installed once. */
  const latest = useRef({ clock, offset, fullscreen, say, backFallback, hasLines: index.length > 0 });
  latest.current = { clock, offset, fullscreen, say, backFallback, hasLines: index.length > 0 };
  useEffect(() => {
    /*
     * Whether the viewer is getting about with the keyboard (Tab) or with
     * the pointer. A control reached with Tab keeps its own keys; one that
     * merely has the focus because it was clicked (the seek bar after a
     * drag, a button) does not hold on to them.
     */
    let tabbing = false;
    const onPointer = () => {
      tabbing = false;
    };
    const onKey = (event: KeyboardEvent) => {
      const now = latest.current;
      latestChrome.current.wake();
      if (event.isComposing) return;
      if (event.key === 'Tab') tabbing = true;
      const shortcut = shortcutFor(event);
      if (!shortcut) return;
      const target = event.target instanceof HTMLElement ? event.target : null;

      // Typing: only Escape is ours, and only once the field is empty (the field clears itself first).
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
        if (shortcut === 'escape' && !(target instanceof HTMLInputElement && target.value !== '')) {
          event.preventDefault();
          event.stopPropagation();
          root.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (shortcut === 'escape') {
        // An open menu closes itself, and so does full screen.
        if (document.querySelector('[role="menu"], [role="dialog"]') || document.fullscreenElement) return;
        event.preventDefault();
        goBack(now.backFallback);
        return;
      }
      if (target?.closest('[role="menu"]')) return;
      // The settings above the bar are an open surface with the focus in it: its controls keep their keys too.
      if (target && (tabbing || target.closest('[role="dialog"]'))) {
        const arrow =
          shortcut === 'back' || shortcut === 'forward' || shortcut === 'volumeUp' || shortcut === 'volumeDown';
        if (arrow && target.matches('[role="slider"], [role="radio"]')) return;
        if (shortcut === 'toggle' && target.matches('button, a, [role="radio"]')) return;
      }
      event.preventDefault();
      event.stopPropagation();

      const { clock: media } = now;
      const nudgeVolume = (direction: 1 | -1) => {
        const from = media.muted ? 0 : media.volume;
        const next = Math.min(1, Math.max(0, Math.round((from + direction * VOLUME_STEP) * 100) / 100));
        media.setVolume(next);
        if (media.muted && next > 0) media.setMuted(false);
        now.say(t('player.said.volume', { n: Math.round(next * 100) }));
      };
      const nudgeOffset = (direction: 1 | -1) => {
        if (!now.hasLines || now.offset.disabled) return;
        const next = stepOffset(now.offset.totalMs, direction);
        now.offset.onChange(next);
        now.say(t('player.said.offset', { offset: formatOffset(next) }));
      };
      switch (shortcut) {
        case 'toggle':
          // A button that was clicked still has the focus: its key-up must not press it again.
          if (target?.matches('button, a')) target.blur();
          if (media.paused) media.play();
          else media.pause();
          break;
        case 'back':
          media.seek(Math.max(0, media.currentTime - SEEK_STEP_MS));
          break;
        case 'forward':
          media.seek(media.currentTime + SEEK_STEP_MS);
          break;
        case 'volumeUp':
          nudgeVolume(1);
          break;
        case 'volumeDown':
          nudgeVolume(-1);
          break;
        case 'mute':
          media.setMuted(!media.muted);
          now.say(
            media.muted ? t('player.said.muted') : t('player.said.volume', { n: Math.round(media.volume * 100) }),
          );
          break;
        case 'offsetEarlier':
          nudgeOffset(-1);
          break;
        case 'offsetLater':
          nudgeOffset(1);
          break;
        case 'fullscreen':
          now.fullscreen.toggle();
          break;
      }
    };
    // Capturing: the decision above is made before any control sees the key.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, []);

  /*
   * The picture itself. With a mouse a click plays or pauses and a double
   * click is full screen. A finger brings the controls up and puts them away,
   * and two taps on one side skip ten seconds that way, every further tap ten
   * more.
   */
  const tap = useRef({ touch: false, at: -Infinity, side: 0, skippedMs: 0 });
  const pendingTap = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (pendingTap.current !== null) window.clearTimeout(pendingTap.current);
    },
    [],
  );
  const onPicture = (event: MouseEvent<HTMLElement>) => {
    if (failure) return;
    const last = tap.current;
    if (!last.touch) {
      if (clock.paused) clock.play();
      else clock.pause();
      return;
    }
    if (pendingTap.current !== null) window.clearTimeout(pendingTap.current);
    pendingTap.current = null;
    const box = event.currentTarget.getBoundingClientRect();
    const across = (event.clientX - box.left) / box.width;
    const side = across < 0.38 ? -1 : across > 0.62 ? 1 : 0;
    const again = side !== 0 && side === last.side && event.timeStamp - last.at < DOUBLE_TAP_MS;
    last.at = event.timeStamp;
    last.side = side;
    if (again && clock.duration > 0) {
      const from = clock.currentTime;
      const to = Math.min(clock.duration, Math.max(0, from + side * SEEK_STEP_MS));
      last.skippedMs += SEEK_STEP_MS;
      clock.seek(to);
      saySkipped(t('player.said.skip', { seconds: `${side < 0 ? '−' : '+'}${last.skippedMs / 1000}` }));
      return;
    }
    last.skippedMs = 0;
    // A second tap may be on its way: the controls wait for it, so that they do not flash up while skipping.
    pendingTap.current = window.setTimeout(
      () => {
        pendingTap.current = null;
        if (latestChrome.current.visible) latestChrome.current.dismiss();
        else latestChrome.current.wake();
      },
      side === 0 ? 0 : DOUBLE_TAP_MS,
    );
  };
  /* What a finger on the picture means is only known once it lifts; anything else is a sign of life. */
  const onActivity = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch' && event.target === surface.current) return;
    chrome.wake();
  };

  const [dockRef, dockHeight] = useElementHeight<HTMLDivElement>();
  const dropProps = onDropFiles
    ? {
        onDragOver: (event: DragEvent) => event.preventDefault(),
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          const files = [...event.dataTransfer.files];
          if (files.length > 0) onDropFiles(files);
        },
      }
    : {};

  const away = !chrome.visible;
  return (
    <div
      ref={root}
      tabIndex={-1}
      className={cx(
        styles.player,
        layout === 'upright' && styles.upright,
        layout === 'sideways' && styles.sideways,
        beside && styles.beside,
        away && styles.idle,
      )}
      style={{ '--dock-h': `${Math.round(dockHeight)}px`, '--aspect': aspect } as CSSProperties}
      onPointerMove={onActivity}
      onPointerDown={onActivity}
      {...dropProps}
    >
      <div className={styles.stage}>
        <div className={styles.picture}>{picture}</div>
        <div className={styles.shade} aria-hidden="true" />
        <div
          ref={surface}
          className={styles.surface}
          onPointerDownCapture={(event) => {
            tap.current.touch = event.pointerType === 'touch';
          }}
          onClick={onPicture}
          onDoubleClick={() => {
            if (!tap.current.touch) fullscreen.toggle();
          }}
        />
        {/* Drawn within the picture, wherever it stands on the screen. */}
        <div className={styles.over}>
          <Subtitles
            className={styles.subtitles}
            clock={clock}
            index={index}
            offsetMs={offset.totalMs}
            mode={mode}
            scale={SUBTITLE_SCALE[subtitleSize]}
          />
          {layout === 'sideways' && !failure && (
            <div className={cx(styles.centre, styles.middle, waiting && styles.waiting)} inert={away || undefined}>
              <Transport clock={clock} index={index} offsetMs={offset.totalMs} timeScale={timeScale} look="middle" />
            </div>
          )}
          {waiting && (
            <div className={styles.centre}>
              <Spinner size={28} label={t('player.buffering')} />
            </div>
          )}
          {failure && <div className={styles.centre}>{failure}</div>}
          {said && (
            <div className={styles.said} role="status">
              <span className={cx(styles.saidText, 'num')}>{said}</span>
            </div>
          )}
          {skipped && (
            <div className={styles.skipped} data-side={tap.current.side < 0 ? 'back' : 'on'} role="status">
              <span className="num">{skipped}</span>
            </div>
          )}
        </div>
        <header className={styles.top} inert={away || undefined} {...focusProps}>
          <IconButton
            icon="chevronLeft"
            label={t('action.back')}
            tooltip="right"
            onClick={() => goBack(backFallback)}
          />
          <div className={styles.heading}>
            <h1 className={styles.name}>{heading.title}</h1>
            <MetaLine size="sm" separator="dot" items={heading.facts} className={styles.facts} />
          </div>
          {(topActions || phone) && (
            <div className={styles.topActions}>
              {phone && <div ref={setCorner} className={styles.topActions} />}
              {topActions}
            </div>
          )}
        </header>
      </div>

      <div ref={dockRef} className={styles.dock} {...focusProps}>
        <Controls
          clock={clock}
          layout={layout}
          corner={corner}
          hidden={away}
          index={index}
          band={pack?.band ?? null}
          languages={languages}
          modes={modes}
          mode={mode}
          onMode={onMode}
          offset={offset}
          timeScale={timeScale}
          streams={streams}
          pictureInPicture={pictureInPicture}
          fullscreen={fullscreen}
          panel={linesExpected && !phone ? { open: beside, toggle: () => setPanel(!beside) } : null}
          onMenuOpen={holdMenu}
          onHold={holdPointer}
        />
      </div>

      {beside && (
        <aside className={styles.lines} aria-label={t('player.lines')}>
          <LinePanel
            clock={clock}
            index={index}
            offsetMs={offset.totalMs}
            languages={rowLanguages}
            loading={loadingLines}
            wording={wording}
            query={query}
            onQuery={setQuery}
            note={note}
            onCollapse={collapsePanel}
          />
        </aside>
      )}
    </div>
  );
}
