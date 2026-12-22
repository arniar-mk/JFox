import type { Api } from './api';
import { createUnavailableMock } from './mock/capabilities';
import { createCatalogMock } from './mock/catalog';
import { createMockContext, type MockApiOptions } from './mock/context';
import { createSearchMock } from './mock/search';
import { createSubtitlesMock } from './mock/subtitles';
import {
  createLockMock,
  createNetworkMock,
  createPhoneMock,
  createSourcesMock,
  createUpdateMock,
} from './mock/system';
import type { NameGroup } from './types';

export type { MockApiOptions };

/**
 * `Api` backed by typed fixtures. Deterministic; state changes live in memory.
 * Each domain is implemented in its own file under `mock/` and composed here,
 * so two people extending different domains do not meet in one file. What
 * the build cannot do (`MockApiOptions.capabilities`) is composed last, over
 * the working methods.
 */
// The methods are assigned in the constructor; this declares them on the class.
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type
export interface MockApi extends Api {}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class MockApi {
  readonly #setChallenge: (on: boolean) => void;
  readonly #learnNames: (groups: readonly NameGroup[]) => void;

  constructor(options: MockApiOptions = {}) {
    const ctx = createMockContext(options);
    const { setChallenge, ...sources } = createSourcesMock(ctx);
    Object.assign(
      this,
      createCatalogMock(ctx),
      createSearchMock(ctx),
      // Without the subtitle library there is nothing for it to hold or sync: its methods answer as `Capabilities` says.
      ctx.capabilities.subtitles ? createSubtitlesMock(ctx) : {},
      sources,
      createPhoneMock(ctx),
      createLockMock(ctx),
      createNetworkMock(ctx),
      createUpdateMock(ctx),
      { watch: ctx.watch } satisfies Pick<Api, 'watch'>,
      createUnavailableMock(ctx),
    );
    this.#setChallenge = setChallenge;
    this.#learnNames = ctx.learnNames;
  }

  /**
   * Stands in for a site's human check (the mock source's `challengeApi`).
   * While on, a check of an enabled source finds `needs-verification`,
   * `getStreams` rejects `needs-verification`, and so do `searchTitles` and
   * `getTitle` when nothing known matches, and `listActresses`. Off: a check finds the sources the challenge
   * marked `ok` again.
   */
  setChallenge(on: boolean): void {
    this.#setChallenge(on);
  }

  /**
   * Stands in for a page the backend has read that says more about names:
   * `getNames` answers with these groups from here on, everything the mock
   * finds and lists goes by them, and `names` is announced.
   */
  learnNames(groups: readonly NameGroup[]): void {
    this.#learnNames(groups);
  }
}
