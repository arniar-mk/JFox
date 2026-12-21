// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// Implements `Page` from page-shim.ts on top of an Electron WebContents and its
// attached CDP ProtocolSession. Enforces read-only probe execution (probes.ts) and
// hidden-page rule H4 (cancels any script-driven main-frame navigation or reload).
import type { ElectronWebContents, ElectronWebFrameMain } from './electron-bridge.js';
import type { Frame, Locator, Page, Response } from './page-shim.js';
import type { MainDocumentResponse } from './protocol-session.js';
import { probeSource, READ_ONLY_PROBES, type ReadOnlyProbe } from './probes.js';

export interface PageImplOptions {
  readonly contents: ElectronWebContents;
  readonly visible: boolean;
  readonly onScriptNavigation?: () => void;
}

export interface ManagedPage {
  readonly page: Page;
  dispatchDocumentResponse(response: MainDocumentResponse): void;
  markClosed(): void;
}

export function createPageImpl(options: PageImplOptions): ManagedPage {
  const { contents, visible, onScriptNavigation } = options;
  const responseListeners = new Set<(response: Response) => void>();
  let hostNavigating = false;
  let closed = false;
  let lastUrl = 'about:blank';

  const isAlive = () => !closed && !contents.isDestroyed();
  const currentUrl = () => {
    if (!isAlive()) return lastUrl;
    const url = contents.getURL();
    if (url) lastUrl = url;
    return lastUrl;
  };

  const mainFrameObj: Frame = Object.freeze({
    url: () => currentUrl(),
  });

  if (!visible) {
    let scriptNavTriggered = false;
    const abortScriptNav = (event?: { preventDefault?: () => void }) => {
      event?.preventDefault?.();
      if (closed || scriptNavTriggered) return;
      scriptNavTriggered = true;
      onScriptNavigation?.();
    };
    contents.on('will-navigate', (event: { preventDefault?: () => void }) => {
      abortScriptNav(event);
    });
    contents.on(
      'did-start-navigation',
      (
        details: { isMainFrame?: boolean; isSameDocument?: boolean; isInPlace?: boolean },
        _url?: string,
        legacyIsInPlace?: boolean,
        legacyIsMainFrame?: boolean,
      ) => {
        const isMain = details?.isMainFrame ?? legacyIsMainFrame ?? false;
        const isSame = details?.isSameDocument ?? details?.isInPlace ?? legacyIsInPlace ?? false;
        if (isMain && !isSame && !hostNavigating) abortScriptNav();
      },
    );
  }

  contents.on('destroyed', () => {
    closed = true;
  });

  const page: Page = {
    async goto(url: string, opts: { waitUntil: 'domcontentloaded'; timeout: number }): Promise<void> {
      if (!isAlive()) throw new Error('Target page, context or browser has been closed');
      hostNavigating = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;

      try {
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            if (timer) clearTimeout(timer);
            contents.off('dom-ready', onDomReady);
            contents.off('did-fail-load', onFailLoad);
            contents.off('destroyed', onDestroyed);
          };
          const finish = (err?: Error) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve();
          };
          const onDomReady = () => finish();
          const onDestroyed = () => finish(new Error('Target page, context or browser has been closed'));
          const onFailLoad = (
            _event: unknown,
            errorCode: number,
            errorDescription: string,
            _validatedURL: string,
            isMainFrame: boolean,
          ) => {
            if (!isMainFrame) return;
            // -3 is ERR_ABORTED (for example when a policy abort or another navigation stops the load).
            const prefix = errorDescription.startsWith('net::') ? errorDescription : `net::${errorDescription}`;
            finish(new Error(`${prefix} (${errorCode})`));
          };

          contents.on('dom-ready', onDomReady);
          contents.on('did-fail-load', onFailLoad);
          contents.on('destroyed', onDestroyed);
          timer = setTimeout(() => {
            if (isAlive()) contents.stop();
            finish(new Error('Navigation timeout exceeded'));
          }, Math.max(1, opts.timeout));

          void contents.loadURL(url).catch((err: unknown) => {
            if (settled) return;
            const message = err instanceof Error ? err.message : String(err);
            finish(new Error(message.includes('net::') ? message : `net::ERR_FAILED (${message})`));
          });
        });
      } finally {
        hostNavigating = false;
      }
    },

    url(): string {
      return currentUrl();
    },

    isClosed(): boolean {
      return !isAlive();
    },

    mainFrame(): Frame {
      return mainFrameObj;
    },

    frames(): Frame[] {
      if (!isAlive()) return [mainFrameObj];
      try {
        const subtree = contents.mainFrame.framesInSubtree;
        return subtree.map((frame: ElectronWebFrameMain, index: number) =>
          index === 0 ? mainFrameObj : Object.freeze({ url: () => frame.url }),
        );
      } catch {
        return [mainFrameObj];
      }
    },

    async evaluate<Result, Argument = void>(
      probe: ReadOnlyProbe<Argument, Result>,
      argument?: Argument,
    ): Promise<Result> {
      if (!isAlive()) throw new Error('Target page, context or browser has been closed');
      const source = probeSource(probe);
      const encoded = argument === undefined ? '' : JSON.stringify(argument);
      const expression = `(${source})(${encoded})`;
      return (await contents.mainFrame.executeJavaScript(expression, false)) as Result;
    },

    on(event: 'response', listener: (response: Response) => void): void {
      if (event === 'response') responseListeners.add(listener);
    },

    off(event: 'response', listener: (response: Response) => void): void {
      if (event === 'response') responseListeners.delete(listener);
    },

    locator(selector: string): Locator {
      const make = (visibleOnly: boolean): Locator => ({
        filter(filterOpts: { visible: true }): Locator {
          return make(filterOpts.visible);
        },
        async count(): Promise<number> {
          if (!isAlive()) return 0;
          return page.evaluate(READ_ONLY_PROBES.locatorCount, { selector, visible: visibleOnly });
        },
      });
      return make(false);
    },
  };

  return {
    page,
    dispatchDocumentResponse(doc: MainDocumentResponse) {
      if (!isAlive()) return;
      const wrapped: Response = {
        status: () => doc.status,
        url: () => doc.url,
        allHeaders: async () => ({ ...doc.headers }),
        body: () => doc.body(),
        frame: () => mainFrameObj,
        request: () => ({ isNavigationRequest: () => true }),
      };
      for (const listener of [...responseListeners]) {
        try {
          listener(wrapped);
        } catch {}
      }
    },
    markClosed() {
      closed = true;
      responseListeners.clear();
    },
  };
}
