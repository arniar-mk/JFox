export interface StreamAlignment {
  /**
   * `reference`: same cut as the subtitle master. `estimated`: offset worked
   * out from the dialogue band. `unknown`: not aligned (or no subtitles).
   */
  readonly state: 'reference' | 'estimated' | 'unknown';
  /** Positive: subtitles must appear later on this stream. */
  readonly offsetMs: number;
  readonly confidence: number | null;
}

/** What a video element needs to play a stream. */
export interface StreamPlayback {
  readonly url: string;
  /** For `canPlayType` and for choosing a player: `video/mp4`, `application/vnd.apple.mpegurl` … */
  readonly mimeType: string;
}

export interface Stream {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceName: string;
  /** Display label such as `1080p`. */
  readonly quality: string;
  /** Optional version label such as `中字`, `无码流出`, `无码`, `英字`. */
  readonly edition?: string;
  readonly alignment: StreamAlignment;
  /** Length of this stream, ms, when the source reports it. */
  readonly durationMs: number | null;
  /**
   * `null`: nothing to hand to a video element (the mock, or a source that
   * needs verification first). The player then runs a `SimulatedClock`.
   */
  readonly playback: StreamPlayback | null;
}
