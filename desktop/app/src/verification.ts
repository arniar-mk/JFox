// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Coordinates visible verification windows (milestone M7) between JFox's R15 route
// (`POST /api/v1/jfox/sources/:id/verify`), upstream's SourceLogins routes, and the
// browser-worker's visible window toolbar.
//
// This module does not import 'electron'.
import type { VisibleWindowHandle } from '@hentai-park/browser-worker';
import type { InnerCall } from './shell-hooks.js';
import { unavailable, upstreamFailure } from './jfox/errors.js';
import { record, segment } from './jfox/calls.js';
import { requestKey } from './jfox/service.js';

const VERIFY_TIMEOUT_MS = 15 * 60_000 + 5_000;

export interface VerifyOptions {
  readonly sourceKey: string;
  readonly verificationId?: string;
  readonly hasConfirmation: boolean;
  /** The interface language of whoever asked (`x-jfox-locale`), for the window's toolbar. */
  readonly language?: string;
  readonly call: InnerCall;
  readonly onVerified: (sourceKey: string) => void;
  readonly signal?: AbortSignal;
}

export interface VerifyOutcome {
  readonly completed: boolean;
}

export class VerificationCoordinator {
  private pendingWindow: VisibleWindowHandle | undefined;
  private readyWindow: VisibleWindowHandle | undefined;
  private readonly activeCloses = new Set<() => void>();
  private language: string | undefined;

  /** Called synchronously by browser-worker when a visible window opens. */
  attachWindow(handle: VisibleWindowHandle): void {
    handle.setState({ language: this.language });
    if (handle.purpose === 'verification') {
      this.pendingWindow = handle;
    }
  }

  /** Exposed for in-app tests to trigger toolbar Done/Cancel without synthetic DOM input. */
  get activeWindow(): VisibleWindowHandle | undefined {
    return this.readyWindow && !this.readyWindow.isClosed() ? this.readyWindow : undefined;
  }

  private takePendingWindow(): VisibleWindowHandle | undefined {
    const handle = this.pendingWindow;
    this.pendingWindow = undefined;
    return handle;
  }

  async verify(options: VerifyOptions): Promise<VerifyOutcome> {
    const { sourceKey, hasConfirmation, call, onVerified, signal } = options;
    let verificationId = options.verificationId;
    this.pendingWindow = undefined;
    this.language = options.language;

    const open = async (vid?: string) =>
      call('POST', '/api/v1/sources/' + segment(sourceKey) + '/verify-browser', {
        ...(vid ? { verificationId: vid } : {}),
        requestKey: requestKey(),
      });

    let answer = await open(verificationId);
    let failure = upstreamFailure(answer);

    if (failure?.code === 'VERIFICATION_EXPIRED' && verificationId) {
      verificationId = undefined;
      answer = await open(undefined);
      failure = upstreamFailure(answer);
    }

    if (failure?.code === 'CONFIRM_REQUIRED' && hasConfirmation) {
      await call('PATCH', '/api/v1/settings', { ageConfirmed: true, requestKey: requestKey() });
      answer = await open(verificationId);
      failure = upstreamFailure(answer);
    }

    if (failure) {
      this.pendingWindow = undefined;
      if (failure.code === 'CANCELLED') return { completed: false };
      throw unavailable('could not open verification window', { code: failure.code });
    }

    const json = record(answer.json);
    const loginId = typeof json.loginId === 'string' ? json.loginId : '';
    const handle = this.takePendingWindow();
    if (!loginId || !handle || handle.isClosed()) {
      if (loginId) {
        await call('DELETE', '/api/v1/source-logins/' + segment(loginId), { requestKey: requestKey() }).catch(() => {});
      }
      handle?.close();
      return { completed: false };
    }

    return new Promise<VerifyOutcome>((resolve) => {
      let finished = false;
      let busy = false;

      const finish = (completed: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onCancel);
        this.activeCloses.delete(forceClose);
        if (this.readyWindow === handle) this.readyWindow = undefined;
        resolve({ completed });
      };

      const onDone = () => {
        if (finished || busy) return;
        busy = true;
        handle.setState({ busy: true, message: 'checking' });
        void call('POST', '/api/v1/source-logins/' + segment(loginId) + '/complete', { requestKey: requestKey() })
          .then((result) => {
            if (finished) return;
            if (result.status >= 200 && result.status < 300) {
              onVerified(sourceKey);
              handle.close();
              finish(true);
              return;
            }
            if (result.status === 409) {
              busy = false;
              handle.setState({ busy: false, message: 'unfinished' });
              return;
            }
            handle.close();
            finish(false);
          })
          .catch(() => {
            if (finished) return;
            busy = false;
            handle.setState({ busy: false, message: 'failed' });
          });
      };

      const onCancel = () => {
        if (finished) return;
        void call('DELETE', '/api/v1/source-logins/' + segment(loginId), { requestKey: requestKey() }).catch(() => {});
        handle.close();
        finish(false);
      };

      const forceClose = () => {
        handle.close();
        finish(false);
      };

      const timer = setTimeout(onCancel, VERIFY_TIMEOUT_MS);
      timer.unref();
      this.activeCloses.add(forceClose);
      signal?.addEventListener('abort', onCancel, { once: true });
      handle.setHandlers({ onDone, onCancel });
      this.readyWindow = handle;
      if (handle.isClosed()) {
        onCancel();
      }
    });
  }

  closeAll(): void {
    for (const close of [...this.activeCloses]) close();
    this.activeCloses.clear();
    this.readyWindow?.close();
    this.readyWindow = undefined;
    this.pendingWindow?.close();
    this.pendingWindow = undefined;
  }
}
