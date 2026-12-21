import type { MenuEntry } from '../../components/Menu';

/** The subtitle offset as the controls see it: one total, whoever set it. */
export interface OffsetControl {
  /** How much later the subtitles appear than their own timeline says, ms. */
  readonly totalMs: number;
  /** The viewer set it: there is something to reset. */
  readonly manual: boolean;
  /** What resetting is called here: back to the automatic value, or to none. */
  readonly resetLabel: string;
  /** Nothing to shift (no subtitles, or what the offset is kept under is not known yet). */
  readonly disabled: boolean;
  onChange(totalMs: number): void;
  onReset(): void;
}

/** The streams a title can be played from, as a menu. */
export interface StreamChoice {
  readonly items: ReadonlyArray<MenuEntry>;
  onSelect(streamId: string): void;
}

export interface PictureInPicture {
  readonly active: boolean;
  toggle(): void;
}

/** What the list of lines calls the thing being watched: a film, an episode, a file. */
export interface LineWording {
  /** Label and placeholder of the search field. */
  readonly search: string;
  /** Said when the search finds nothing. */
  readonly noMatch: string;
  /** Said when there are no lines at all. */
  readonly noLines: string;
}

export interface PanelControl {
  readonly open: boolean;
  toggle(): void;
}
