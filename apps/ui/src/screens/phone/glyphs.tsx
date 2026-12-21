import { Glyph } from '../../design/icons';

/*
 * Glyphs only this screen needs, on the shared 20 grid (see design/icons.tsx).
 */

/** A tablet: the phone glyph (`phone`, 8 by 14), broader and a little taller. */
export function TabletGlyph({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <rect x="4" y="2.5" width="12" height="15" rx="2" />
      <path d="M9 15h2" />
    </Glyph>
  );
}
