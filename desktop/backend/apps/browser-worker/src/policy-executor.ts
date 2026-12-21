// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// Wraps BrowserNetworkExecutor with JFox's hidden-page policy:
//   'declared'     only requests whose manifest explicitly declares browser mode
//   'after-human'  declared browser mode, plus 'auto' retry once human verification has
//                  been completed for that (source, plugin sha256)
//   'fallback'     upstream behaviour: any 'auto' source may retry in a hidden page
import type { SourceBrowserExecutor, SourceBrowserInput } from '@hentai-park/source-host';
import type { BrowserNetworkExecutor } from './network-executor.js';

export type HiddenPagePolicy = 'declared' | 'after-human' | 'fallback';

export interface PolicyExecutorOptions {
  readonly inner: BrowserNetworkExecutor;
  readonly policy: () => HiddenPagePolicy;
  readonly isHumanVerified: (source: string, sha256: string) => boolean;
  readonly sha256Of: (source: string) => string | undefined;
}

export class PolicyBrowserExecutor implements SourceBrowserExecutor {
  constructor(private readonly options: PolicyExecutorOptions) {}

  async request(input: SourceBrowserInput) {
    const declared = input.resource
      ? input.image
        ? input.manifest.imageNetwork?.mode === 'browser'
        : input.manifest.media?.mode === 'browser'
      : input.manifest.network?.mode === 'browser';

    if (!declared) {
      const policy = this.options.policy();
      if (policy === 'declared') {
        throw Object.assign(new Error('Hidden browser retry is disabled by policy'), { code: 'UNSUPPORTED', retryable: false });
      }
      if (policy === 'after-human') {
        const digest = this.options.sha256Of(input.source);
        if (!digest || !this.options.isHumanVerified(input.source, digest)) {
          throw Object.assign(new Error('Hidden browser retry requires human verification first'), { code: 'UNSUPPORTED', retryable: false });
        }
      }
    }

    return this.options.inner.request(input);
  }

  async dispose(source?: string): Promise<void> {
    await this.options.inner.dispose(source);
  }
}
