// 管理登录和人工验证的受控浏览器。验证地址仅留在内存，前端凭所属会话的标识打开。
import { randomBytes } from 'node:crypto';
import { createGuardedContext, READ_ONLY_PROBES, type GuardedPageContext, type GuardedContextOptions } from '@hentai-park/browser-worker';
import {
  // 限制目标及导入的 Cookie 归属。
  hostAllowed,
  // 判断当前主文档是否仍显示挑战或拒绝访问。
  responseChallenge,
  // 读取插件宿主附带、不会被 JSON 序列化的验证上下文。
  verificationPage,
  // 关联目标站点、文档和插件身份。
  type VerificationPage,
  // 记录打开时的站点 Cookie，供完成时合并变更。
  type SourceBrowserCookie,
  // 校验插件身份并管理按站点隔离的会话。
  type SourceHost,
} from '@hentai-park/source-host';
import type { PluginManifest } from '@hentai-park/source-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';

type Row = Record<string, unknown>;

// 验证入口和打开后的浏览器各有一段独立操作时间，失败页游标需要覆盖这两段时间。
export const verificationDurationMs = 15 * 60_000;

interface Login {
  verification: boolean;
  verificationId?: string;
  initial: SourceBrowserCookie[];
  document?: { url: string; status: number; headers: Record<string, string> };
  id: string;
  source: string;
  owner: string;
  manifest: PluginManifest;
  context: GuardedPageContext;
  controller: AbortController;
  expires: number;
  artifact: string;
  timer: ReturnType<typeof setTimeout>;
  busy: boolean;
}

const CAPTCHA_FRAME_DOMAINS = [
  'challenges.cloudflare.com',
  'google.com',
  'recaptcha.net',
  'hcaptcha.com',
  'newassets.hcaptcha.com',
];

const fail = (code: string, statusCode = 400) =>
  Object.assign(new Error('Source login ' + code), { code, statusCode, publicError: true, retryable: false });

export class SourceLogins {
  private readonly sessions = new Map<string, Login>();
  private readonly targets = new Map<string, VerificationPage & { owner: string; expires: number }>();

  /** 同一失败可能由多个页面共享，各会话获得独立标识，不改变共享错误和分页缓存。 */
  offer(value: object, owner: string) {
    if (!(verificationPage in value)) return;
    const target = value[verificationPage] as VerificationPage;
    const now = Date.now();
    for (const [key, item] of this.targets) {
      if (item.expires <= now) this.targets.delete(key);
    }
    // 与现有登录会话寿命一致，并限制同时保留的失败地址数量。
    if (this.targets.size >= 1024) this.targets.delete(this.targets.keys().next().value!);
    const id = randomBytes(24).toString('base64url');
    this.targets.set(id, { ...target, owner, expires: now + verificationDurationMs });
    return id;
  }
  private readonly creating = new Map<string, { source: string; controller: AbortController }>();

  constructor(
    readonly host: SourceHost,
    private readonly factory: typeof createGuardedContext = createGuardedContext,
    private readonly contextOptions: Pick<GuardedContextOptions, 'executablePath' | 'lookup' | 'transport'> & {
      adultConfirmed?: () => boolean;
      onChanged?: (source: string, phase: 'before' | 'after', verification: boolean) => Promise<void>;
    } = {},
  ) {}

  async create(source: string, owner: string, verification = false, verificationId?: string, controller = new AbortController()) {
    const record = this.host.registry.get(source);
    const account = record?.manifest.account;
    if (!record?.enabled || (!verification && !account?.loginUrl)) throw fail('UNSUPPORTED', 422);
    const artifact = record.sha256 ?? record.packagePath;
    const target = verificationId ? this.targets.get(verificationId) : undefined;
    if (verificationId !== undefined && (!verification || !target || target.source !== source ||
        target.owner !== owner || target.artifact !== artifact || target.expires <= Date.now())) {
      throw fail('VERIFICATION_EXPIRED', 409);
    }
    if (verification && record.manifest.network?.confirmation && !this.contextOptions.adultConfirmed?.()) {
      throw fail('CONFIRM_REQUIRED', 409);
    }
    // Replace any stale session owned by the same user instead of failing with 429
    const previousOwned = [...this.sessions.values()].find((s) => s.owner === owner);
    if (previousOwned) await this.close(previousOwned.id);
    if (this.sessions.size + this.creating.size >= 6 || this.creating.has(owner)) throw fail('RATE_LIMITED', 429);

    const manifest = record.manifest;
    if (controller.signal.aborted) throw fail('CANCELLED', 499);
    this.creating.set(owner, { source, controller });
    try {
      const initial = await this.host.browserCookies(source);
      const navDomains = [...manifest.domains, ...(!verification ? (account?.loginDomains ?? []) : [])];
      const context = await this.factory({
        ...this.contextOptions,
        // JFox P5: verification and login happen in a visible window that only the user drives.
        visible: true,
        purpose: verification ? 'verification' : 'login',
        browserNetwork: !this.contextOptions.transport,
        relaxStaticSubresources: true,
        allowPopups: !verification && Boolean(account?.loginDomains?.length || account?.loginUrl),
        allowDeclaredWebSockets: !verification,
        domains: manifest.domains,
        navigationDomains: navDomains,
        frameDomains: [...(manifest.frameDomains ?? []), ...CAPTCHA_FRAME_DOMAINS, ...(!verification ? (account?.loginDomains ?? []) : [])],
        cookies: initial,
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        await context.close();
        throw fail('CANCELLED', 499);
      }
      const id = randomBytes(24).toString('base64url');
      const timer = setTimeout(() => {
        void this.close(id);
      }, verificationDurationMs);
      timer.unref();
      const session: Login = {
        verification,
        verificationId,
        initial,
        id,
        source,
        owner,
        manifest,
        controller,
        context,
        artifact,
        expires: Date.now() + verificationDurationMs,
        timer,
        busy: false,
      };
      this.sessions.set(id, session);
      let navigation = 0;
      context.page.on('response', (response) => {
        if (response.request().isNavigationRequest() && response.frame() === context.page.mainFrame()) {
          // 重定向时旧文档的异步响应头可能迟到，开始下一次导航即撤销前一个判据。
          const current = ++navigation;
          session.document = undefined;
          void response
            .allHeaders()
            .then((headers) => {
              if (!controller.signal.aborted && current === navigation) {
                session.document = { url: response.url(), status: response.status(), headers };
              }
            })
            .catch(() => {});
        }
      });
      try {
        await context.page.goto(
          verification ? (target?.url ?? manifest.homepage) : account!.loginUrl!,
          { waitUntil: 'domcontentloaded', timeout: 35000 },
        );
        if (controller.signal.aborted) throw fail('CANCELLED', 499);
        return {
          loginId: id,
          state: 'active',
          expiresAt: session.expires,
        };
      } catch (error) {
        const cancelled = controller.signal.aborted;
        const blocked = context.lastError?.code === 'BLOCKED';
        await this.close(id);
        // Playwright 的导航错误消息含原始网址，只向前端报告可识别的失败类别。
        if (verification && error instanceof Error) {
          if (cancelled) throw fail('CANCELLED', 499);
          if (blocked && error.message.includes('net::ERR_BLOCKED_BY_CLIENT')) throw fail('BLOCKED', 403);
          if (error.message.includes('net::ERR_')) throw fail('NETWORK', 502);
        }
        throw error;
      }
    } finally {
      this.creating.delete(owner);
    }
  }

  get(id: string, owner: string) {
    const session = this.sessions.get(id);
    const record = session ? this.host.registry.get(session.source) : undefined;
    if (!session || session.owner !== owner) throw fail('NOT_FOUND', 404);
    if (!record?.enabled || (record.sha256 ?? record.packagePath) !== session.artifact || Date.now() >= session.expires) {
      void this.close(id);
      throw fail('CONFIG', 409);
    }
    return session;
  }

  async status(id: string, owner: string) {
    const session = this.get(id, owner);
    const activePage = session.context.activePage ?? session.context.page;
    let readyToComplete = false;
    if (!session.verification && session.manifest.account) {
      try {
        const account = session.manifest.account;
        const url = new URL(account.cookieUrl ?? account.loginUrl!);
        const cookies = (await session.context.context.cookies([url.href])).filter((c) =>
          hostAllowed(c.domain.replace(/^\./, ''), session.manifest.domains) && Boolean(c.value),
        );
        const hasRequiredCookies =
          (account.requiredCookies ?? []).length > 0 &&
          (account.requiredCookies ?? []).every((reqName) => cookies.some((c) => c.name === reqName));
        readyToComplete = hasRequiredCookies;
      } catch {}
    }
    return {
      loginId: session.id,
      state: 'active',
      // 验证页地址可能包含关键词和私有参数，界面只需显示站点来源。
      url: session.verification ? new URL(activePage.url()).origin : activePage.url(),
      popupOpen: activePage !== session.context.page,
      readyToComplete,
      expiresAt: session.expires,
    };
  }

  async complete(id: string, owner: string) {
    const session = this.get(id, owner);
    if (session.busy) throw fail('CONFLICT', 409);
    session.busy = true;
    try {
      if (session.verification) {
        if (session.manifest.network?.confirmation && !this.contextOptions.adultConfirmed?.()) {
          throw fail('CONFIRM_REQUIRED', 409);
        }
        const page = await session.context.page.evaluate(READ_ONLY_PROBES.completionSnapshot);
        const doc = session.document;
        if (
          !doc ||
          doc.url !== page.url ||
          page.ready !== 'complete' ||
          !hostAllowed(new URL(page.url).hostname, session.manifest.domains)
        ) {
          throw fail('VERIFICATION_REQUIRED', 409);
        }
        const code = responseChallenge({ ...doc, body: page.html });
        if (code) throw fail(code, 409);
        if (doc.status < 200 || doc.status >= 400 || page.html.length < 200) throw fail('VERIFICATION_REQUIRED', 409);
        const declaration = session.manifest.network?.confirmation;
        if (declaration && (await session.context.page.locator(declaration.selector).filter({ visible: true }).count() ||
            (declaration.readySelector && !await session.context.page.locator(declaration.readySelector).count()))) {
          throw fail('CONFIRM_REQUIRED', 409);
        }
        const cookies = (await session.context.context.cookies()).filter((c) =>
          hostAllowed(c.domain.replace(/^\./, ''), session.manifest.domains),
        );
        // 其他子域或路径的同名 Cookie 无法证明当前文档已通过原站确认。
        if (declaration?.requiredCookies?.length) {
          const active = await session.context.context.cookies(page.url);
          if (declaration.requiredCookies.some(name => !active.some(c => c.name === name && c.value))) {
            throw fail('CONFIRM_REQUIRED', 409);
          }
        }
        this.get(id, owner);
        if (doc !== session.document || page.url !== session.context.page.url()) throw fail('VERIFICATION_REQUIRED', 409);
        await this.contextOptions.onChanged?.(session.source, 'before', true);
        if (session.controller.signal.aborted) throw fail('CANCELLED', 499);
        await this.host.completeVerification(session.source, cookies, session.initial, session.controller.signal);
        if (session.verificationId) this.targets.delete(session.verificationId);
        await this.close(id);
        await this.contextOptions.onChanged?.(session.source, 'after', true);
        return { source: session.source, status: 'completed', verification: 'completed' };
      }

      const account = session.manifest.account!;
      const url = new URL(account.cookieUrl ?? account.loginUrl!);
      const cookieUrls = new Set([
        url.href,
        session.manifest.homepage,
        ...session.manifest.domains.map((domain) => 'https://' + domain.replace(/^\*\./, '') + '/'),
      ]);
      for (const cookie of await this.host.browserCookies(session.source)) {
        cookieUrls.add('https://' + cookie.domain.replace(/^\./, '') + '/');
      }
      for (const page of session.context.context.pages()) {
        for (const frame of page.frames()) {
          try {
            const address = new URL(frame.url());
            if (address.protocol === 'https:' && hostAllowed(address.hostname, session.manifest.domains)) {
              cookieUrls.add(address.href);
            }
          } catch {}
        }
      }
      // Filter strictly to declared source domains (ignore third-party OAuth cookies left in the browser context)
      const cookies = (await session.context.context.cookies([...cookieUrls])).filter((cookie) =>
        hostAllowed(cookie.domain.replace(/^\./, ''), session.manifest.domains),
      );
      if (cookies.length > 1000) throw fail('CONFIG');
      const values: Record<string, string> = {};
      for (const cookie of await session.context.context.cookies([url.href])) {
        if (hostAllowed(cookie.domain.replace(/^\./, ''), session.manifest.domains) && cookie.value) {
          values[cookie.name] = cookie.value;
        }
      }
      const keys = account.localStorageKeys ?? [];
      const storagePage = session.context.context.pages().find((page) => {
        try {
          return new URL(page.url()).origin === url.origin;
        } catch {
          return false;
        }
      });
      const storage =
        keys.length && storagePage
          ? await storagePage.evaluate(
              READ_ONLY_PROBES.localStorageRead,
              { keys, origin: url.origin },
            )
          : {};
      for (const key of keys) {
        const value = storage[key];
        if (value !== undefined) {
          if (value.length > 128000) throw fail('CONFIG', 413);
          values[key] = value;
        }
      }
      if (account.type === 'session' && account.fields?.some((field) => field.key === 'session') && keys.length && !keys.includes('session')) {
        values.session = JSON.stringify(storage);
      }
      if (Buffer.byteLength(JSON.stringify(values)) > 128000) throw fail('CONFIG', 413);
      if (!Object.keys(values).length || (keys.length && !keys.some((key) => values[key])) || (account.requiredCookies ?? []).some((key) => !values[key])) {
        throw fail('LOGIN_REQUIRED', 409);
      }
      await this.contextOptions.onChanged?.(session.source, 'before', false);
      const result = await this.host.loginBrowser(session.source, cookies, values, { signal: session.controller.signal });
      if (!result.loggedIn && !(result.verified === false && result.configured === true)) throw fail('LOGIN_REQUIRED', 409);
      await this.close(id);
      await this.contextOptions.onChanged?.(session.source, 'after', false);
      return { source: session.source, status: 'completed', account: result };
    } finally {
      session.busy = false;
    }
  }

  async close(id: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    clearTimeout(session.timer);
    session.controller.abort();
    await session.context.close();
  }

  async revoke(owner: string) {
    for (const [key, item] of this.targets) if (item.owner === owner) this.targets.delete(key);
    this.creating.get(owner)?.controller.abort();
    await Promise.all([...this.sessions.values()].filter((session) => session.owner === owner).map((session) => this.close(session.id)));
  }

  async revokeSource(source: string) {
    for (const [key, item] of this.targets) if (item.source === source) this.targets.delete(key);
    for (const pending of this.creating.values()) {
      if (pending.source === source) pending.controller.abort();
    }
    await Promise.all([...this.sessions.values()].filter((session) => session.source === source).map((session) => this.close(session.id)));
  }

  async closeAll() {
    this.targets.clear();
    for (const pending of this.creating.values()) pending.controller.abort();
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)));
  }
}

export function registerSourceLoginRoutes(
  app: FastifyInstance,
  logins: SourceLogins,
  options: { sessionId: (request: FastifyRequest) => string; restorePrivate?: (source: string) => Promise<void> },
) {
  app.post('/api/v1/sources/:key/login-browser', async (request) => {
    const source = String((request.params as Row).key);
    const body = request.body as Row | undefined;
    if (body && Object.keys(body).some((key) => key !== 'requestKey')) throw fail('BAD_REQUEST');
    await options.restorePrivate?.(source);
    return logins.create(source, options.sessionId(request));
  });
  app.post('/api/v1/sources/:key/verify-browser', async (request, reply) => {
    const source = String((request.params as Row).key);
    const body = request.body as Row | undefined;
    if (body && (Object.keys(body).some((key) => key !== 'requestKey' && key !== 'verificationId') ||
        (body.verificationId !== undefined && (typeof body.verificationId !== 'string' || !/^[\w-]{32}$/.test(body.verificationId))))) {
      throw fail('BAD_REQUEST');
    }
    await options.restorePrivate?.(source);
    const owner = options.sessionId(request);
    // 取消尚在加载的窗口只影响这次打开，不能让同一批搜索的其他验证入口失效。
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const closed = () => {
      if (!reply.raw.writableEnded) cancel();
    };
    request.raw.once('aborted', cancel);
    reply.raw.once('close', closed);
    try {
      if (request.raw.aborted) throw fail('CANCELLED', 499);
      return await logins.create(source, owner, true, body?.verificationId as string | undefined, controller);
    } finally {
      request.raw.off('aborted', cancel);
      reply.raw.off('close', closed);
    }
  });
  app.get('/api/v1/source-logins/:id/status', async (request) =>
    logins.status(String((request.params as Row).id), options.sessionId(request)),
  );
  app.post('/api/v1/source-logins/:id/complete', async (request) => {
    const body = request.body as Row | undefined;
    if (body && Object.keys(body).some((key) => key !== 'requestKey')) throw fail('BAD_REQUEST');
    return logins.complete(String((request.params as Row).id), options.sessionId(request));
  });
  app.delete('/api/v1/source-logins/:id', async (request) => {
    const id = String((request.params as Row).id);
    logins.get(id, options.sessionId(request));
    await logins.close(id);
    return { status: 'completed' };
  });
  app.addHook('preClose', () => logins.closeAll());
}

// JFox: modified from upstream by patch P5 (December 2026): source-login: visible window only; no frame relay, no input relay; read-only page scripts from the JFox shim.
// The change is defined in desktop/scripts/upstream/patches.mjs and listed in desktop/NOTICE.
