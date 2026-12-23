import type { FollowTarget } from '../data/types';
import { t } from '../i18n';
import { useUserStore } from '../state/UserStoreContext';
import { unfollow } from '../state/userStore';
import { useToast } from './Toast';

/**
 * Follows or unfollows, and says so with `message`. Unfollowing takes away
 * every name somebody was followed under, two people wrongly known as one
 * included, so its toast can take it back.
 */
export function useSetFollowing(): (target: FollowTarget, following: boolean, message: string) => void {
  const store = useUserStore();
  const toast = useToast();
  return (target, following, message) => {
    if (following) {
      store.setFollowing(target, true);
      toast(message);
      return;
    }
    toast({ message, action: { label: t('action.undo'), onAction: unfollow(store, target) } });
  };
}
