import { Segmented } from '../components/Segmented';
import type { ContentKind } from '../data/types';
import { t, tKind } from '../i18n';
import { useContentKind } from './CatalogContext';

/**
 * The content-kind switch. Its place in the top bar is reserved (beside the
 * search field; on a phone, a full-width row under it), but it renders
 * nothing while the catalogue offers a single kind.
 */
export function KindSwitch({ className, block }: { className?: string; block?: boolean }) {
  const { kind, kinds, setKind } = useContentKind();
  if (kinds.length < 2) return null;
  return (
    <Segmented<ContentKind>
      glass
      block={block}
      className={className}
      label={t('kind.label')}
      value={kind}
      onChange={setKind}
      options={kinds.map((value) => ({ value, label: tKind('kind', value) }))}
    />
  );
}
