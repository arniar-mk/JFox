import { toSubtitleTime, type CueIndex, type Interval } from '@jfox/subtitle-core';
import { memo, useEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ControlBar, ControlBarSpace } from '../../components/ControlBar';
import { DialogueBand, type BandHover } from '../../components/DialogueBand';
import { FloatingTip } from '../../components/FloatingTip';
import { IconButton } from '../../components/IconButton';
import { MenuButton } from '../../components/Menu';
import { Popover } from '../../components/Popover';
import { Segmented } from '../../components/Segmented';
import { Slider } from '../../components/Slider';
import { Stepper } from '../../components/Stepper';
import { Tooltip } from '../../components/Tooltip';
import { t } from '../../i18n';
import { formatClock, formatOffset, languageName } from '../../i18n/format';
import { cx } from '../../lib/cx';
import { useMediaClock, type MediaClock } from '../../state/mediaClock';
import { PLAYBACK_RATES, type SubtitleMode } from '../../state/userStore';
import styles from './Controls.module.css';
import { useClockValue, type Fullscreen, type PlayerLayout } from './hooks';
import {
  hoverCue,
  lineTarget,
  lineUnderWay,
  modeId,
  OFFSET_LIMIT_MS,
  OFFSET_STEP_MS,
  PREVIOUS_LINE_GRACE_MS,
  resolveMode,
  SEEK_STEP_MS,
  shiftBand,
  shownCue,
  type ModeOption,
} from './logic';
import { Scrubber } from './Scrubber';
import type { OffsetControl, PanelControl, PictureInPicture, StreamChoice } from './types';

export interface ControlsProps {
  clock: MediaClock;
  /**
   * `window`: one translucent bar over the picture. A phone held `upright`: a
   * block at the foot of the screen. Held `sideways`: the seek bar alone at
   * the foot, the rest in the corner, play in the middle (`Transport`).
   */
  layout: PlayerLayout;
  /** On a phone, the corner at the top right of the player: what does not fit beside play goes there. */
  corner: HTMLElement | null;
  /** Faded out and out of reach. */
  hidden: boolean;
  index: CueIndex;
  /** The dialogue band on the subtitle timeline; `null` without subtitles. */
  band: readonly Interval[] | null;
  /** Languages the subtitles at hand carry. */
  languages: readonly string[];
  modes: readonly ModeOption[];
  mode: SubtitleMode;
  onMode: (mode: SubtitleMode) => void;
  offset: OffsetControl;
  /** Media seconds per real second: 1 for a video, more for the demo clock. */
  timeScale: number;
  streams: StreamChoice | null;
  pictureInPicture: PictureInPicture | null;
  fullscreen: Fullscreen;
  /** The list of lines beside the picture; `null` where there are no lines to list. A phone has none. */
  panel: PanelControl | null;
  /** A menu of the bar opened or closed: the bar must stay up meanwhile. */
  onMenuOpen: (open: boolean) => void;
  /** The pointer rests on the bar, or left it. */
  onHold: (inside: boolean) => void;
}

type Surface = 'speed' | 'subtitles' | 'streams';

/** The player's controls. The seek bar is the dialogue band. */
export function Controls({
  clock,
  layout,
  corner,
  hidden,
  index,
  band,
  languages,
  modes,
  mode,
  onMode,
  offset,
  timeScale,
  streams,
  pictureInPicture,
  fullscreen,
  panel,
  onMenuOpen,
  onHold,
}: ControlsProps) {
  const surface = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<ReadonlySet<Surface>>(() => new Set());
  const openChange = (name: Surface) => (on: boolean) =>
    setOpen((current) => {
      if (current.has(name) === on) return current;
      const next = new Set(current);
      if (on) next.add(name);
      else next.delete(name);
      return next;
    });
  const anyOpen = open.size > 0;
  useEffect(() => onMenuOpen(anyOpen), [anyOpen, onMenuOpen]);
  // A bar that went away takes its settings with it.
  useEffect(() => {
    if (!hidden) return;
    setOpen((current) => {
      if (!current.has('subtitles')) return current;
      const next = new Set(current);
      next.delete('subtitles');
      return next;
    });
  }, [hidden]);

  const upright = layout === 'upright';
  const sideways = layout === 'sideways';
  const phone = layout !== 'window';
  // On a phone held upright every control of the row is large: a finger, not a pointer.
  const size = upright ? 'lg' : 'md';
  /* Menus of the bar open above the whole of it, clear of the seek bar; those of the corner under their button. */
  const above = { side: 'top', align: upright ? 'start' : 'end', placeAgainst: surface } as const;
  const cornerRef = useMemo(() => ({ current: corner }), [corner]);
  const below = { side: 'bottom', align: 'end', placeAgainst: cornerRef } as const;
  const placement = sideways ? below : above;
  const rate = useClockValue(clock, (snapshot) => snapshot.rate);
  const hasLines = index.length > 0;
  const tipMode = useMemo(
    () => (mode.primary === null ? resolveMode({ primary: languages[0] ?? null, secondary: null }, languages) : mode),
    [mode, languages],
  );

  const seek = phone ? (
    <Scrubber clock={clock} onHold={onHold} />
  ) : (
    <SeekBar clock={clock} index={index} band={band} offsetMs={offset.totalMs} mode={tipMode} className={styles.seek} />
  );
  const rateText = t('player.speed.value', { n: rate });
  const speed = (
    <MenuButton
      glass
      variant="plain"
      size={size}
      icon={rate === 1 ? 'speed' : rateGlyph(rate)}
      label={rate === 1 ? t('player.speed') : t('control.value', { label: t('player.speed'), value: rateText })}
      tooltip={phone ? false : 'top'}
      items={PLAYBACK_RATES.map((value) => ({
        value: String(value),
        label: t('player.speed.value', { n: value }),
        checked: value === rate,
      }))}
      onSelect={(value) => clock.setRate(Number(value))}
      {...placement}
      onOpenChange={openChange('speed')}
    />
  );
  // A film without subtitles: a phone, short of room, does not show what cannot be used.
  const subtitles = (hasLines || !phone) && (
    <SubtitleSettings
      open={open.has('subtitles')}
      onOpenChange={openChange('subtitles')}
      placement={placement}
      size={size}
      // Upright, the settings take the width of the controls: room for every mode and a finger.
      wide={upright}
      tooltip={!phone}
      disabled={!hasLines}
      modes={modes}
      mode={mode}
      onMode={onMode}
      offset={offset}
    />
  );
  const streamMenu = streams && (
    <MenuButton
      glass
      // Alone at the top of a phone held upright it is a round button like the way back; elsewhere one of a bar.
      variant={upright ? 'glass' : 'plain'}
      size="md"
      icon="sources"
      label={t('player.streams')}
      tooltip={phone ? false : 'top'}
      items={streams.items}
      onSelect={streams.onSelect}
      {...(phone ? below : placement)}
      onOpenChange={openChange('streams')}
    />
  );
  const inPicture = pictureInPicture && (
    <IconButton
      variant={upright ? 'glass' : 'plain'}
      size="md"
      icon="pictureInPicture"
      label={t(pictureInPicture.active ? 'player.pip.exit' : 'player.pip')}
      pressed={pictureInPicture.active}
      tooltip={phone ? false : 'top'}
      onClick={pictureInPicture.toggle}
    />
  );
  const full = fullscreen.supported && (
    <IconButton
      variant="plain"
      size={phone ? 'lg' : 'md'}
      className={phone ? styles.full : undefined}
      icon={fullscreen.active ? 'exitFullscreen' : 'fullscreen'}
      label={t(fullscreen.active ? 'player.fullscreen.exit' : 'player.fullscreen')}
      {...keyed('F', 'F')}
      tooltip={phone ? false : 'top'}
      onClick={fullscreen.toggle}
    />
  );

  if (upright) {
    return (
      <>
        {corner &&
          createPortal(
            <>
              {streamMenu}
              {inPicture}
            </>,
            corner,
          )}
        <div ref={surface} className={cx(styles.upright, hidden && styles.away)} inert={hidden || undefined}>
          {seek}
          <div className={cx(styles.times, 'num')}>
            <Clock clock={clock} part="position" />
            <Clock clock={clock} part="duration" />
          </div>
          <div className={styles.row}>
            <div className={styles.side}>
              {subtitles}
              {speed}
            </div>
            <Transport clock={clock} index={index} offsetMs={offset.totalMs} timeScale={timeScale} look="row" />
            <div className={cx(styles.side, styles.end)}>
              <Volume clock={clock} slider={false} size={size} />
              {full}
            </div>
          </div>
        </div>
      </>
    );
  }

  if (sideways) {
    return (
      <>
        {corner &&
          createPortal(
            <ControlBar className={styles.capsule}>
              {subtitles}
              {speed}
              {streamMenu}
              {inPicture}
              <Volume clock={clock} slider={false} size={size} />
            </ControlBar>,
            corner,
          )}
        <div ref={surface} className={cx(styles.sideways, 'num', hidden && styles.away)} inert={hidden || undefined}>
          <Clock clock={clock} part="position" />
          {seek}
          <Clock clock={clock} part="duration" />
          {full}
        </div>
      </>
    );
  }

  return (
    <div ref={surface} className={styles.barArea}>
      <ControlBar
        shape="panel"
        hidden={hidden}
        className={styles.bar}
        onPointerEnter={(event) => event.pointerType === 'mouse' && onHold(true)}
        onPointerLeave={() => onHold(false)}
      >
        {seek}
        <Transport clock={clock} index={index} offsetMs={offset.totalMs} timeScale={timeScale} />
        <span className={cx(styles.time, 'num')}>
          <Clock clock={clock} part="both" />
        </span>
        <ControlBarSpace />
        <Volume clock={clock} slider size={size} />
        {speed}
        {subtitles}
        {streamMenu}
        {panel && (
          <IconButton
            variant="plain"
            icon="list"
            label={t('player.lines')}
            pressed={panel.open}
            tooltip="top"
            data-player-panel=""
            onClick={panel.toggle}
          />
        )}
        {inPicture}
        {full}
      </ControlBar>
    </div>
  );
}

/* The speed trigger shows the speed itself once it is not the normal one: one glyph per rate, made once. */
const rateGlyphs = new Map<number, ComponentType<{ size?: number }>>();
function rateGlyph(rate: number): ComponentType<{ size?: number }> {
  let glyph = rateGlyphs.get(rate);
  if (!glyph) {
    glyph = function RateGlyph() {
      return (
        <span className={cx(styles.rate, 'num')} aria-hidden="true">
          {t('player.speed.value', { n: rate })}
        </span>
      );
    };
    rateGlyphs.set(rate, glyph);
  }
  return glyph;
}

interface SeekBarProps {
  clock: MediaClock;
  index: CueIndex;
  band: readonly Interval[] | null;
  offsetMs: number;
  /** Which languages the line under the pointer is shown in. */
  mode: SubtitleMode;
  className?: string;
}

/**
 * The seek bar: the dialogue band of the film, moved onto this stream's
 * timeline. Under the pointer it tells the time and the line spoken there.
 */
const SeekBar = memo(function SeekBar({ clock, index, band, offsetMs, mode, className }: SeekBarProps) {
  const { currentTime, duration } = useMediaClock(clock);
  const [hover, setHover] = useState<BandHover | null>(null);
  const shifted = useMemo(() => (band ? shiftBand(band, offsetMs, duration) : null), [band, offsetMs, duration]);
  const cue = hover ? hoverCue(index, hover.timeMs, offsetMs, duration, hover.rect.width) : undefined;
  const line = shownCue(cue, mode);

  return (
    <>
      <DialogueBand
        size="seek"
        className={className}
        label={t('player.seek')}
        band={shifted}
        durationMs={duration}
        positionMs={currentTime}
        stepMs={SEEK_STEP_MS}
        onSeek={(timeMs) => clock.seek(timeMs)}
        onHover={setHover}
      />
      {hover && (
        <FloatingTip x={hover.rect.left + hover.x} y={hover.rect.top} variant="card" className={styles.tip}>
          <span className={cx(styles.tipTime, 'num')}>{formatClock(hover.timeMs)}</span>
          {index.length > 0 &&
            (line === null ? (
              <span className={styles.tipQuiet}>{t('player.silence')}</span>
            ) : line.unclear ? (
              <span className={styles.tipQuiet}>{t('player.unclear')}</span>
            ) : (
              <>
                {line.primary && (
                  <span className={styles.tipLine} lang={line.primary.language}>
                    {line.primary.text}
                  </span>
                )}
                {line.secondary && (
                  <span className={styles.tipSecond} lang={line.secondary.language}>
                    {line.secondary.text}
                  </span>
                )}
              </>
            ))}
        </FloatingTip>
      )}
    </>
  );
});

/** Elapsed and total time. Re-renders once a second, not on every tick. */
const Clock = memo(function Clock({ clock, part }: { clock: MediaClock; part: 'position' | 'duration' | 'both' }) {
  const seconds = useClockValue(clock, (snapshot) => Math.floor(snapshot.currentTime / 1000));
  const duration = useClockValue(clock, (snapshot) => snapshot.duration);
  if (part === 'position') return <span>{formatClock(seconds * 1000)}</span>;
  if (part === 'duration') return <span>{formatClock(duration)}</span>;
  return (
    <>
      <span>{formatClock(seconds * 1000)}</span>
      <span className={styles.total}>{t('player.time.of', { duration: formatClock(duration) })}</span>
    </>
  );
});

interface TransportProps {
  clock: MediaClock;
  index: CueIndex;
  offsetMs: number;
  timeScale: number;
  /**
   * `bar`: among the controls of a window. On a phone, `row`: play is the one
   * white button of the screen, its neighbours are large; `middle`: large
   * and translucent, over the picture. Default `bar`.
   */
  look?: 'bar' | 'row' | 'middle';
}

/**
 * When the line under way began, in real time (`performance.now()`), as far
 * as it was seen beginning while playing: `-Infinity` when it began while
 * paused, or before the player looked. What "previous line" needs to tell a
 * line just begun (go to the one before) from one under way (restart it).
 */
function useLineBegan(clock: MediaClock, index: CueIndex, offsetMs: number, timeScale: number) {
  const began = useRef({ line: -1, at: -Infinity });
  useEffect(() => {
    const look = () => {
      const at = toSubtitleTime(clock.currentTime, offsetMs);
      const line = lineUnderWay(index, at);
      if (line === began.current.line) return;
      // Seen a tick late, or after a seek into its middle: count back what has played of it, in real time.
      const speed = timeScale * clock.rate;
      const played = line === -1 ? 0 : Math.max(0, at - index.cues[line]!.start);
      began.current = { line, at: clock.playing && speed > 0 ? performance.now() - played / speed : -Infinity };
    };
    began.current = { line: -1, at: -Infinity };
    look();
    return clock.subscribe(look);
  }, [clock, index, offsetMs, timeScale]);
  return began;
}

/**
 * Play or pause, ten seconds back and on, and outside them the previous and
 * the next line. A phone keeps to the seconds.
 */
export function Transport({ clock, index, offsetMs, timeScale, look = 'bar' }: TransportProps) {
  const paused = useClockValue(clock, (snapshot) => snapshot.paused);
  const playable = useClockValue(clock, (snapshot) => snapshot.duration > 0 && snapshot.status !== 'error');
  const began = useLineBegan(clock, index, offsetMs, timeScale);
  const step = (direction: 1 | -1) => {
    // A line begun under a second ago (real time, while playing) is skipped; the demo's fast clock changes nothing.
    const justBegan = clock.playing && performance.now() - began.current.at < PREVIOUS_LINE_GRACE_MS;
    const target = lineTarget(index, clock.currentTime, offsetMs, direction, justBegan);
    if (target === null) return;
    clock.seek(target);
    // A restart lands on the line already under way: it has begun again now.
    const line = lineUnderWay(index, toSubtitleTime(target, offsetMs));
    began.current = { line, at: clock.playing ? performance.now() : -Infinity };
  };
  const skip = (direction: 1 | -1) =>
    clock.seek(Math.min(clock.duration, Math.max(0, clock.currentTime + direction * SEEK_STEP_MS)));
  const noLines = index.length === 0 || !playable;
  const phone = look !== 'bar';
  const size = phone ? 'lg' : 'md';
  const tooltip = phone ? false : 'top';
  const variant = look === 'middle' ? 'glass' : 'plain';
  return (
    <div className={cx(styles.transport, look === 'row' && styles.prominent, look === 'middle' && styles.middle)}>
      {!phone && (
        <IconButton
          variant="plain"
          className={styles.line}
          icon="previousLine"
          label={t('player.previousLine')}
          tooltip={tooltip}
          disabled={noLines}
          onClick={() => step(-1)}
        />
      )}
      <IconButton
        variant={variant}
        size={size}
        icon="back10"
        label={t('player.back10')}
        {...keyed('←', 'ArrowLeft')}
        tooltip={tooltip}
        disabled={!playable}
        onClick={() => skip(-1)}
      />
      <IconButton
        variant={variant}
        size={size}
        className={styles.play}
        icon={paused ? 'play' : 'pause'}
        label={t(paused ? 'action.play' : 'player.pause')}
        {...keyed(t('player.key.space'), 'Space')}
        tooltip={tooltip}
        disabled={!playable}
        data-player-play=""
        onClick={() => (clock.paused ? clock.play() : clock.pause())}
      />
      <IconButton
        variant={variant}
        size={size}
        icon="forward10"
        label={t('player.forward10')}
        {...keyed('→', 'ArrowRight')}
        tooltip={tooltip}
        disabled={!playable}
        onClick={() => skip(1)}
      />
      {!phone && (
        <IconButton
          variant="plain"
          className={styles.line}
          icon="nextLine"
          label={t('player.nextLine')}
          tooltip={tooltip}
          disabled={noLines}
          onClick={() => step(1)}
        />
      )}
    </div>
  );
}

/** A key as a tooltip shows it, and as assistive technology is told of it. `shortcutFor` is what reads the keys. */
const keyed = (shown: string, key: string) => ({ shortcut: shown, 'aria-keyshortcuts': key });

/** Mute, and beside it the volume where the page can set it. */
function Volume({ clock, slider, size }: { clock: MediaClock; slider: boolean; size: 'md' | 'lg' }) {
  const volume = useClockValue(clock, (snapshot) => snapshot.volume);
  const muted = useClockValue(clock, (snapshot) => snapshot.muted);
  const silent = muted || volume === 0;
  return (
    <>
      <IconButton
        variant="plain"
        size={size}
        className={styles.mute}
        icon={silent ? 'muted' : 'volume'}
        label={t(silent ? 'player.unmute' : 'player.mute')}
        {...keyed('M', 'M')}
        tooltip={slider ? 'top' : false}
        onClick={() => {
          if (!silent) return clock.setMuted(true);
          clock.setMuted(false);
          if (clock.volume === 0) clock.setVolume(0.5);
        }}
      />
      {slider && (
        <Tooltip label={t('player.volume')} shortcut="↑ ↓" side="top" className={styles.volume}>
          <Slider
            label={t('player.volume')}
            value={silent ? 0 : volume}
            valueText={t('player.volume.value', { n: Math.round((silent ? 0 : volume) * 100) })}
            onChange={(next) => {
              clock.setVolume(next);
              if (clock.muted && next > 0) clock.setMuted(false);
            }}
          />
        </Tooltip>
      )}
    </>
  );
}

/** How a mode reads on its button. */
function modeLabel(option: ModeOption): string {
  const { primary, secondary } = option.mode;
  if (primary === null) return t('player.mode.off');
  if (secondary !== null) return primary === 'zh' && secondary === 'ja' ? t('player.mode.zhJa') : t('player.mode.pair');
  return languageName(primary);
}

interface SubtitleSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the settings open: above the whole bar, or under the controls. */
  placement: { side: 'top' | 'bottom'; align: 'start' | 'end'; placeAgainst?: RefObject<HTMLElement | null> };
  size: 'md' | 'lg';
  /** As wide as the controls (a phone): the modes share the width, every control sized for a finger. */
  wide: boolean;
  tooltip: boolean;
  disabled: boolean;
  modes: readonly ModeOption[];
  mode: SubtitleMode;
  onMode: (mode: SubtitleMode) => void;
  offset: OffsetControl;
}

/** Which lines show, and how far they are shifted against the picture. */
function SubtitleSettings({
  open,
  onOpenChange,
  placement,
  size,
  wide,
  tooltip,
  disabled,
  modes,
  mode,
  onMode,
  offset,
}: SubtitleSettingsProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton
        ref={anchor}
        variant="plain"
        size={size}
        icon={mode.primary === null ? 'subtitlesOff' : 'subtitles'}
        label={t('player.subtitles')}
        tooltip={tooltip ? 'top' : false}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        data-player-subtitles=""
        onClick={() => onOpenChange(!open)}
      />
      <Popover
        glass
        padded={false}
        open={open}
        onClose={() => onOpenChange(false)}
        anchor={anchor}
        {...placement}
        label={t('player.subtitles')}
        className={cx(styles.settings, wide && styles.settingsWide)}
      >
        <Segmented
          size="sm"
          className={wide ? styles.modesWide : undefined}
          label={t('player.mode')}
          options={modes.map((option) => ({
            value: option.id,
            label: modeLabel(option),
            disabled: !option.available,
          }))}
          value={modeId(mode)}
          onChange={(id) => {
            const chosen = modes.find((option) => option.id === id);
            if (chosen) onMode(chosen.mode);
          }}
        />
        <div className={styles.offset}>
          <span className={styles.offsetLabel}>{t('player.offset')}</span>
          <Stepper
            label={t('player.offset.label')}
            value={offset.totalMs}
            step={OFFSET_STEP_MS}
            min={-OFFSET_LIMIT_MS}
            max={OFFSET_LIMIT_MS}
            format={formatOffset}
            decreaseLabel={t('player.offset.earlier')}
            increaseLabel={t('player.offset.later')}
            decreaseShortcut={wide ? undefined : '['}
            increaseShortcut={wide ? undefined : ']'}
            disabled={offset.disabled}
            onChange={offset.onChange}
            className={wide ? styles.stepperWide : undefined}
          />
          <IconButton
            variant="plain"
            size={wide ? 'md' : 'sm'}
            icon="refresh"
            label={offset.resetLabel}
            tooltip={wide ? false : 'top'}
            disabled={!offset.manual || offset.disabled}
            onClick={offset.onReset}
          />
        </div>
      </Popover>
    </>
  );
}
