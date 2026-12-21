import { useCallback, useMemo, useRef } from 'react';
import { navigate, useRoute } from '../../lib/navigation';
import {
  buildHref,
  episodeFromQuery,
  fromStartFromQuery,
  lineTimeFromQuery,
  startTimeFromQuery,
  streamFromQuery,
} from '../../lib/routes';
import { CataloguePlayer } from './CataloguePlayer';
import { useExitFullscreenOnLeave } from './hooks';
import { LocalPlayer } from './LocalPlayer';

/**
 * Player (#/play/:id?t=&line=&ep=&stream= and #/play/local): immersive, so
 * there is no sidebar or top bar and this screen owns the whole viewport.
 *
 *   #/play/:id      a title of the catalogue (CataloguePlayer): streams and
 *                   subtitles come through the Api, time from a simulated
 *                   clock until streams carry media
 *   #/play/local    a video file of the user's own with subtitles they bring
 *                   (LocalPlayer): a real video element, nothing leaves the page
 *
 * Both end in PlayerView, which is the player proper. `t` is a time of the
 * video, `line` a time of the subtitles (moved onto the stream by its
 * offset); either opens there, paused. `from=start` (从头播放) plays from 0;
 * without any of them the player resumes where the viewer stopped, playing.
 * The address also keeps `q`, the search of the list of lines, and
 * `stream`, the stream playing, so that both survive a reload.
 */
export default function PlayerScreen() {
  const route = useRoute();
  useExitFullscreenOnLeave();

  // Read through a ref: the search is written a moment after typing, when the address may have moved on.
  const latest = useRef(route);
  latest.current = route;
  const onSearch = useCallback((query: string) => {
    const { name, params, query: current } = latest.current;
    if (name !== 'play' && name !== 'playLocal') return;
    const q = query.trim();
    if ((current.q ?? '') === q) return;
    navigate(buildHref(name, params, { ...current, q }), { replace: true });
  }, []);
  const search = route.query.q ?? '';

  const startMs = startTimeFromQuery(route.query);
  const lineMs = lineTimeFromQuery(route.query);
  const fromStart = fromStartFromQuery(route.query);
  const request = useMemo(() => ({ startMs, lineMs, fromStart }), [startMs, lineMs, fromStart]);

  if (route.name === 'playLocal') return <LocalPlayer search={search} onSearch={onSearch} />;

  const id = route.params.id ?? '';
  return (
    <CataloguePlayer
      // The screen stays mounted while only the query changes. The title is read once; episodes change inside.
      key={id}
      titleId={id}
      episodeId={episodeFromQuery(route.query)}
      request={request}
      streamId={streamFromQuery(route.query)}
      search={search}
      onSearch={onSearch}
    />
  );
}
