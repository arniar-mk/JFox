/** Things a control does. */
export const actions = {
  search: (
    <>
      <circle cx="9" cy="9" r="5.2" />
      <path d="m13 13 3.5 3.5" />
    </>
  ),
  bookmark: <path d="M6 3.8h8v12.4l-4-3-4 3z" />,
  bookmarkFilled: <path d="M6 3.8h8v12.4l-4-3-4 3z" fill="currentColor" />,
  info: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 9.2v4M10 6.6v.2" />
    </>
  ),
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  minus: <path d="M4.5 10h11" />,
  close: <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />,
  /** Delete the last character (a passcode keypad). */
  backspace: (
    <>
      <path d="M7.4 5h7.6a1.8 1.8 0 0 1 1.8 1.8v6.4a1.8 1.8 0 0 1-1.8 1.8H7.4L3.2 10z" />
      <path d="m9.6 8 4 4M13.6 8l-4 4" />
    </>
  ),
  check: <path d="m4.5 10.5 3.5 3.5 7.5-8" />,
  refresh: (
    <>
      <path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M15.8 3.6v3.2h-3.2" />
    </>
  ),
  download: <path d="M10 4v8.5M6.5 9.5 10 13l3.5-3.5M4.5 16h11" />,
  import: <path d="M10 13V4.5M6.5 8 10 4.5 13.5 8M4.5 16h11" />,
  trash: (
    <>
      <path d="M4.5 6h11M8 6V4.5h4V6" />
      <path d="m6 6 .6 9a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9L14 6" />
    </>
  ),
  link: (
    <>
      <path d="M8.7 11.3a3 3 0 0 0 4.2 0l2.2-2.2a3 3 0 0 0-4.2-4.2l-.8.8" />
      <path d="M11.3 8.7a3 3 0 0 0-4.2 0l-2.2 2.2a3 3 0 0 0 4.2 4.2l.8-.8" />
    </>
  ),
  copy: (
    <>
      <rect x="7.5" y="7.5" width="8.5" height="8.5" rx="2" />
      <path d="M12.5 7.5V6A2 2 0 0 0 10.5 4H6a2 2 0 0 0-2 2v4.5a2 2 0 0 0 2 2h1.5" />
    </>
  ),
  filter: <path d="M4 6h12M6.5 10h7M8.8 14h2.4" />,
  sort: <path d="M6.5 4.5v11M3.8 12.8l2.7 2.7 2.7-2.7M13.5 15.5v-11M10.8 7.2l2.7-2.7 2.7 2.7" />,
  list: <path d="M7.5 6H16M7.5 10H16M7.5 14H16M4.2 6v.01M4.2 10v.01M4.2 14v.01" />,
  grid: (
    <>
      <rect x="4" y="4" width="5" height="5" rx="1.3" />
      <rect x="11" y="4" width="5" height="5" rx="1.3" />
      <rect x="4" y="11" width="5" height="5" rx="1.3" />
      <rect x="11" y="11" width="5" height="5" rx="1.3" />
    </>
  ),
  personAdd: (
    <>
      <circle cx="8.5" cy="7.2" r="2.9" />
      <path d="M3 16.2c.6-2.8 2.8-4.3 5.5-4.3 1 0 2 .2 2.8.6M15 11.5v5M12.5 14h5" />
    </>
  ),
};
