import { createElement, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { actions } from './icons/actions';
import { navigation } from './icons/navigation';
import { objects } from './icons/objects';
import { playback } from './icons/playback';

/*
 * One icon set. Every glyph is drawn on a 20 x 20 grid with round caps and
 * round joins and about 3.5 units of clear space; the stroke is 1.35px on
 * screen at every size. Solid shapes (the transport, the selected bookmark)
 * are filled instead of stroked.
 *
 * Shared glyphs live in design/icons/<group>.tsx, by group, so that two
 * people adding icons rarely edit the same file. A glyph only one screen
 * needs is drawn in that screen's folder with <Glyph> and promoted here when
 * a second screen wants it. Never import an icon library.
 */
const glyphs = { ...navigation, ...actions, ...playback, ...objects } satisfies Record<string, ReactNode>;

export type IconName = keyof typeof glyphs;

export const iconNames = Object.keys(glyphs) as IconName[];

/** Stroke weight in px on screen, whatever the icon's size. */
const STROKE_PX = 1.35;

export interface GlyphProps extends SVGProps<SVGSVGElement> {
  /** Rendered size in px. The grid is always 20. Default 18. */
  size?: number;
}

/**
 * The frame every icon is drawn in. Use it to draw a glyph of your own:
 * `<Glyph size={size}><path d="…" /></Glyph>`, on the same 20 grid.
 * Decorative by default; give the surrounding control its accessible name.
 */
export function Glyph({ size = 18, children, ...rest }: GlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={Math.round(((STROKE_PX * 20) / size) * 100) / 100}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export interface IconProps extends GlyphProps {
  name: IconName;
}

export function Icon({ name, ...rest }: IconProps) {
  return <Glyph {...rest}>{glyphs[name]}</Glyph>;
}

/** What an `icon` prop takes: a name from the set, or a screen's own glyph component. */
export type IconSource = IconName | ComponentType<{ size?: number }>;

export function renderIcon(icon: IconSource, size: number): ReactNode {
  return typeof icon === 'string' ? <Icon name={icon} size={size} /> : createElement(icon, { size });
}
