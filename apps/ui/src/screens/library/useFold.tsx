import type { ReactNode } from 'react';
import { Button } from '../../components/Button';
import { t } from '../../i18n';
import { useMediaQuery } from '../../lib/hooks';
import { useKept } from '../../lib/kept';

/** Show two rows of four or three rows of two before "全部". */
const SHOWN = { wide: 8, compact: 6 } as const;

/**
 * The first rows of a list, or all of it once its button is pressed (and
 * again when Back returns to it). `button`: for the list's heading; `null`
 * while the list is short. `name`: which list of the screen it is.
 */
export function useFold<T>(
  name: string,
  items: readonly T[],
  allLabel: (n: number) => string,
): { readonly shown: readonly T[]; readonly button: ReactNode } {
  const limit = SHOWN[useMediaQuery('(max-width: 680px)') ? 'compact' : 'wide'];
  const [all, setAll] = useKept(`library.${name}.all`, () => false);
  return {
    shown: all ? items : items.slice(0, limit),
    button:
      items.length > limit ? (
        <Button aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t('library.fewer') : allLabel(items.length)}
        </Button>
      ) : null,
  };
}
