import { solid } from './shared';

/** The player's transport and its settings. Transport glyphs are solid. */
export const playback = {
  play: <path d="M6.5 4.3v11.4L16 10z" {...solid} />,
  pause: (
    <>
      <rect x="5.6" y="4.5" width="3.2" height="11" rx="0.9" {...solid} />
      <rect x="11.2" y="4.5" width="3.2" height="11" rx="0.9" {...solid} />
    </>
  ),
  previousLine: (
    <>
      <path d="M5.5 5v10" />
      <path d="M15 5.2v9.6L8.2 10z" {...solid} />
    </>
  ),
  nextLine: (
    <>
      <path d="M14.5 5v10" />
      <path d="M5 5.2v9.6l6.8-4.8z" {...solid} />
    </>
  ),
  /** Ten seconds back, and on: an open circle turned the way it goes, the seconds in it. */
  back10: (
    <>
      <path d="M9.2 4.2a6.4 6.4 0 1 1-5.6 6.4" />
      <path d="M11.3 1.9 8.9 4.2l2.4 2.3" />
      <path d="M7.1 9l1.2-.8v5" strokeWidth={1.1} />
      <rect x="10.1" y="8.2" width="3.2" height="5" rx="1.6" strokeWidth={1.1} />
    </>
  ),
  forward10: (
    <>
      <path d="M10.8 4.2a6.4 6.4 0 1 0 5.6 6.4" />
      <path d="M8.7 1.9l2.4 2.3-2.4 2.3" />
      <path d="M6.7 9l1.2-.8v5" strokeWidth={1.1} />
      <rect x="9.7" y="8.2" width="3.2" height="5" rx="1.6" strokeWidth={1.1} />
    </>
  ),
  fullscreen: (
    <path d="M4.5 8V5.5a1 1 0 0 1 1-1H8M12 4.5h2.5a1 1 0 0 1 1 1V8M15.5 12v2.5a1 1 0 0 1-1 1H12M8 15.5H5.5a1 1 0 0 1-1-1V12" />
  ),
  exitFullscreen: (
    <path d="M8 4.5V7a1 1 0 0 1-1 1H4.5M15.5 8H13a1 1 0 0 1-1-1V4.5M12 15.5V13a1 1 0 0 1 1-1h2.5M4.5 12H7a1 1 0 0 1 1 1v2.5" />
  ),
  pictureInPicture: (
    <>
      <rect x="3" y="4.5" width="14" height="11" rx="2.2" />
      <rect x="9.8" y="9.8" width="5" height="3.5" rx="0.9" {...solid} />
    </>
  ),
  volume: (
    <>
      <path d="M4 8.2h2.4L10 5v10l-3.6-3.2H4z" />
      <path d="M12.8 7.8a3.2 3.2 0 0 1 0 4.4M14.8 5.8a6 6 0 0 1 0 8.4" />
    </>
  ),
  muted: (
    <>
      <path d="M4 8.2h2.4L10 5v10l-3.6-3.2H4z" />
      <path d="m13 8 3.5 4M16.5 8 13 12" />
    </>
  ),
  speed: (
    <>
      <path d="M4.6 14.8a6.8 6.8 0 1 1 10.8 0" />
      <path d="m10 11.2 3-3.8" />
    </>
  ),
  subtitlesOff: (
    <>
      <path d="M7.2 5H14.8A2.2 2.2 0 0 1 17 7.2v5.6M14.4 15H5.2A2.2 2.2 0 0 1 3 12.8V7.2c0-.8.4-1.5 1-1.9" />
      <path d="m3.5 3.5 13 13" />
    </>
  ),
  episodes: (
    <>
      <rect x="3.5" y="6.5" width="13" height="9.5" rx="2.2" />
      <path d="M6.5 3.8h7" />
    </>
  ),
};
