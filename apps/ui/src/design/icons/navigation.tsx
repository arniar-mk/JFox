import { solid } from './shared';

/** Destinations and directions. */
export const navigation = {
  home: <path d="M3.5 9.2 10 4l6.5 5.2V16a.5.5 0 0 1-.5.5h-3.5V12h-5v4.5H4a.5.5 0 0 1-.5-.5z" />,
  find: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="m12.6 7.4-1.5 3.7-3.7 1.5 1.5-3.7z" />
    </>
  ),
  actresses: (
    <>
      <circle cx="10" cy="7.2" r="3.2" />
      <path d="M4.2 16.2a5.8 5.8 0 0 1 11.6 0" />
    </>
  ),
  library: <path d="M4.5 4.5v11M8.5 4.5v11M12.2 5.3l3.3 10" />,
  subtitles: (
    <>
      <rect x="3" y="5" width="14" height="10" rx="2.2" />
      <path d="M6.2 9.2h2.6M10.8 9.2h3M6.2 11.8h4M12.2 11.8h1.6" />
    </>
  ),
  sources: (
    <>
      <path d="M10 3.5 16.5 7 10 10.5 3.5 7z" />
      <path d="m3.5 10.5 6.5 3.5 6.5-3.5" />
    </>
  ),
  phone: (
    <>
      <rect x="6" y="3" width="8" height="14" rx="2" />
      <path d="M9 14.5h2" />
    </>
  ),
  settings: (
    <>
      <path d="M4 6.5h7M14 6.5h2M4 13.5h2M9 13.5h7" />
      <circle cx="12.5" cy="6.5" r="1.5" />
      <circle cx="7.5" cy="13.5" r="1.5" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="10" r="1.1" {...solid} />
      <circle cx="10" cy="10" r="1.1" {...solid} />
      <circle cx="15" cy="10" r="1.1" {...solid} />
    </>
  ),
  chevronLeft: <path d="M12 5 7 10l5 5" />,
  chevronRight: <path d="m8 5 5 5-5 5" />,
  chevronDown: <path d="m5 8 5 5 5-5" />,
  chevronUp: <path d="m5 12 5-5 5 5" />,
  arrowRight: <path d="M4.5 10h11M11 5.5l4.5 4.5-4.5 4.5" />,
  external: (
    <>
      <path d="M8.5 5H6a1.5 1.5 0 0 0-1.5 1.5V14A1.5 1.5 0 0 0 6 15.5h7.5A1.5 1.5 0 0 0 15 14v-2.5" />
      <path d="M11.5 4.5h4V8.5M15.2 4.8 9.8 10.2" />
    </>
  ),
};
