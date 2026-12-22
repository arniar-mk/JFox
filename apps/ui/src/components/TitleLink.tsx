import type { TitleSummary } from '../data/types';
import { Link, type LinkProps } from '../lib/navigation';
import { handOverTitle } from '../lib/openTitle';
import { href } from '../lib/routes';

export interface TitleLinkProps extends Omit<LinkProps, 'to' | 'title'> {
  title: TitleSummary;
  /** Where it leads. Default: the title page. */
  to?: string;
}

/**
 * The link around a title's cover. The title page opens with what it shows:
 * the name stands at once, and the `Cover` inside travels to its place there.
 */
export function TitleLink({ title, to, onClick, ...rest }: TitleLinkProps) {
  return (
    <Link
      to={to ?? href.title(title.id)}
      onClick={(event) => {
        handOverTitle(title, event.currentTarget);
        onClick?.(event);
      }}
      {...rest}
    />
  );
}
