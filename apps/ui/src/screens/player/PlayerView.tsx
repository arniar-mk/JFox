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
  type ReactNode,
} from 'react';
import { IconButton } from '../../components/IconButton';
import { MenuButton } from '../../components/Menu';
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
import { Controls } from './Controls';
import {
  useBriefNote,
  useClockValue,
  useDebouncedEffect,
  useElementHeight,
  useFullscreen,
  useLingering,
  useStacked,
} from './hooks';
import { LinePanel } from './LinePanel';
import { listLanguages, SEEK_STEP_MS, shortcutFor, stepOffset, VOLUME_STEP, type ModeOption } from './logic';
import { panelMemory } from './memory';
import styles from './PlayerView.module.css';
import { Subtitles } from './Subtitles';
import type { LineWording, OffsetControl, PictureInPicture, StreamChoice } from './types';

export interface PlayerViewProps {
  clock: MediaClock;
  /** Media seconds per real second: 1 for a video, more for the demo clock. Default 1. */
  timeScale?: number;
  /** What is watched: a video element, or a still standing in for one. It is fitted beside the open list. */
  picture: ReactNode;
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

/**
 * The player itself, whatever plays: the picture with the subtitles over it,
 * the way back and the title at the top left, the controls, and the list of
 * lines. On a wide screen the chrome floats over the picture and goes away
 * while watching, and the list opens beside the picture from the bar; on a
 * phone held upright the picture is on top, the controls beneath it and the
 * list beneath them.
 */
export function PlayerView({
  clock,
  timeScale = 1,
  picture,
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
  const stacked = useStacked();
  const fullscreen = useFullscreen();

  const paused = useClockValue(clock, (snapshot) => snapshot.paused);
  const status = useClockValue(clock, (snapshot) => snapshot.status);
  const waiting = useLingering((status === 'loading' || status === 'buffering') && !failure, 400);
  const chrome = useAutoHide(!paused && status !== 'error' && !failure);
  const [said, say] = useBriefNote();
  const [subtitleSize] = usePreference('subtitleSize');

  const index = useMemo(() => createCueIndex(pack?.cues ?? []), [pack]);
  const languages = pack?.languages ?? NO_LANGUAGES;

  /*
   * The list of lines. Beside a picture that fills the window it opens on
   * request, when the address already searches it, or when it was left open
   * on this visit; on a phone it is part of the page.
   */
  const [wantsPanel, setWantsPanel] = useState(() => panelMemory.open || search !== '');
  const beside = !stacked && linesExpected && wantsPanel;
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

  /* The picture itself: a click plays or pauses, a double click is full screen. A first touch only brings the chrome back. */
  const tap = useRef({ touch: false, chromeWasUp: true });
  const togglePlay = () => {
    if (failure) return;
    if (tap.current.touch && !tap.current.chromeWasUp) return;
    if (clock.paused) clock.play();
    else clock.pause();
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
        stacked ? styles.stacked : styles.floating,
        beside && styles.beside,
        away && styles.idle,
      )}
      style={{ '--dock-h': `${Math.round(dockHeight)}px` } as CSSProperties}
      onPointerMove={chrome.wake}
      onPointerDown={chrome.wake}
      {...dropProps}
    >
      <div className={styles.stage}>
        <div className={styles.picture}>{picture}</div>
        <div className={styles.shade} aria-hidden="true" />
        <div
          className={styles.surface}
          onPointerDownCapture={(event) => {
            tap.current = { touch: event.pointerType === 'touch', chromeWasUp: chrome.visible };
          }}
          onClick={togglePlay}
          onDoubleClick={fullscreen.toggle}
        />
        <Subtitles
          className={styles.subtitles}
          clock={clock}
          index={index}
          offsetMs={offset.totalMs}
          mode={mode}
          scale={SUBTITLE_SCALE[subtitleSize]}
        />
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
          {(topActions || (stacked && (streams || pictureInPicture))) && (
            <div className={styles.topActions}>
              {stacked && streams && (
                <MenuButton
                  glass
                  variant="glass"
                  icon="sources"
                  label={t('player.streams')}
                  items={streams.items}
                  onSelect={streams.onSelect}
                  align="end"
                  onOpenChange={holdMenu}
                />
              )}
              {stacked && pictureInPicture && (
                <IconButton
                  icon="pictureInPicture"
                  label={t(pictureInPicture.active ? 'player.pip.exit' : 'player.pip')}
                  pressed={pictureInPicture.active}
                  tooltip={false}
                  onClick={pictureInPicture.toggle}
                />
              )}
              {topActions}
            </div>
          )}
        </header>
      </div>

      <div ref={dockRef} className={styles.dock} {...focusProps}>
        <Controls
          clock={clock}
          layout={stacked ? 'stacked' : 'floating'}
          hidden={away && !stacked}
          index={index}
          band={pack?.band ?? null}
          languages={languages}
          modes={modes}
          mode={mode}
          onMode={onMode}
          offset={offset}
          timeScale={timeScale}
          streams={stacked ? null : streams}
          pictureInPicture={stacked ? null : pictureInPicture}
          fullscreen={fullscreen}
          panel={linesExpected ? { open: beside, toggle: () => setPanel(!beside) } : null}
          onMenuOpen={holdMenu}
          onHold={holdPointer}
        />
      </div>

      {(stacked || beside) && (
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
            onCollapse={stacked ? undefined : collapsePanel}
          />
        </aside>
      )}
    </div>
  );
}
