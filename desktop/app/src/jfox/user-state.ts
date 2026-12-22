// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// What the user keeps (favourites, follows, watch progress …), one document for the
// computer and its phones (R42, R43). The document is the UI's user store's own; it is
// stored as it comes and never read here.
//
// Two devices may change it at the same moment. Whoever writes says which revision the
// change was made to; when that is no longer the last one, nothing is written and the
// answer is what is there now. The UI merges the two (state/userSync.ts) and tries again.
//
// A revision is the time of the change, or one more than the last. So a document in a new
// database never carries the number of another one in an old database.
//
// This module does not import 'electron'.
import type { Store } from './store.js';
import type { SharedUserState, UserStateSaved } from './types.js';

export class UserStateStore {
  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly changed: () => void,
  ) {}

  /** `since`: the revision the caller has; the document is left out when that is still the last. */
  read(since?: number): SharedUserState {
    const row = this.store.get('SELECT revision, state_json FROM user_state WHERE id = 1');
    if (!row) return { revision: 0, state: null };
    const revision = Number(row.revision);
    return revision === since ? { revision } : { revision, state: JSON.parse(String(row.state_json)) as Record<string, unknown> };
  }

  save(base: number, state: Record<string, unknown>): UserStateSaved {
    const answer = this.store.transaction((): UserStateSaved => {
      const now = this.read(base);
      if (now.revision !== base) return { ...now, saved: false };
      const revision = Math.max(base + 1, this.now());
      this.store.run(
        'INSERT INTO user_state (id, revision, state_json) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, state_json = excluded.state_json',
        revision,
        JSON.stringify(state),
      );
      return { revision, saved: true };
    });
    if (answer.saved) this.changed();
    return answer;
  }
}
