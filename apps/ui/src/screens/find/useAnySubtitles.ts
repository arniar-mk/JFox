import { useWatched } from '../../data/ApiContext';
import type { ContentKind, TitleQuery } from '../../data/types';
import { useCapabilities } from '../../shell/CatalogContext';

const WITH_SUBTITLES: TitleQuery['tokens'] = [{ type: 'hasSubtitles' }];

/** The last answer for each kind: it holds until there is a newer one. */
const known = new Map<ContentKind, boolean>();

/**
 * Whether any title of a kind has subtitles. The subtitle library starts
 * empty: that there is one (the capability) does not mean that a request for
 * subtitles finds anything. Nothing waits for this; until the first answer
 * it is no.
 */
export function useAnySubtitles(kind: ContentKind): boolean {
  const library = useCapabilities().subtitles;
  // Draws again with every answer.
  useWatched(
    'subtitle-library',
    async (api) => {
      const { total } = library ? await api.searchTitles({ tokens: WITH_SUBTITLES, kind, limit: 1 }) : { total: 0 };
      known.set(kind, total > 0);
    },
    [library, kind],
  );
  return known.get(kind) ?? false;
}
