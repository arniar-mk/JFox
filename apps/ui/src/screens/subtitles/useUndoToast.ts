import { useToast } from '../../components/Toast';
import { useApi } from '../../data/ApiContext';
import type { ImportedTrack, PlayableRef } from '../../data/types';
import { t } from '../../i18n';

/**
 * Says that imported subtitles were removed or replaced, with the way to put
 * them back. What went is only here, in the toast, so a restore that fails
 * can be tried again.
 */
export function useUndoToast() {
  const api = useApi();
  const toast = useToast();
  return (message: string, target: PlayableRef, tracks: readonly ImportedTrack[]) => {
    const restore = () => {
      api.restoreImportedSubtitles(target, tracks).catch(() =>
        toast({
          message: t('subtitles.imported.undoFailed'),
          action: { label: t('action.retry'), onAction: restore },
        }),
      );
    };
    toast({ message, action: { label: t('action.undo'), onAction: restore } });
  };
}
