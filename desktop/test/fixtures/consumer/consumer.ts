/// <reference lib="dom" />
// Type-level fixture, compiled by test/types.test.mjs and never run.
// It shows how JFox code under desktop/ imports the vendored packages by name, and it
// pins two guarantees: the patch P7 options exist on buildApp, and the page surface
// vendored code may use has no way to send input to a page or capture it - including
// running a script of its own in the page (only the read-only probes of probes.ts run).
// The DOM library is referenced so that the refused page scripts below fail for that
// reason alone, not because `document` is unknown.
import { buildApp, type ApiOptions } from '@hentai-park/api';
import { SourceCatalog } from '@hentai-park/api/catalog';
import { AppDatabase } from '@hentai-park/api/database';
import { MediaProxy } from '@hentai-park/api/media';
import { SourceLogins } from '@hentai-park/api/source-login';
import { SourceOperations } from '@hentai-park/api/source-operations';
import { createGuardedContext, isReadOnlyProbe, probeSource, READ_ONLY_PROBES, type BrowserContext, type GuardedContextOptions, type Page, type ReadOnlyProbe } from '@hentai-park/browser-worker';
import type { PluginManifest } from '@hentai-park/source-contract';
import { SourceHost, configureRunnerProcess, type SourceBrowserExecutor } from '@hentai-park/source-host';

// Patch P1
configureRunnerProcess({ env: { ELECTRON_RUN_AS_NODE: '1' } });

// Patch P7
const options: ApiOptions = {
  configure: (app) => void app.addHook('onRequest', async () => {}),
  extend: (app) => void app.get('/api/v1/jfox/ping', async () => ({ pong: true })),
};
export const app = buildApp(new AppDatabase(':memory:'), new MediaProxy(), options);

// The compatibility version is passed explicitly (UPSTREAM.lock.json, pluginCompatibility.appVersion).
export const host = new SourceHost('backend/apps/source-runner/dist/index.js', '0.16.1', {});
export type Executor = SourceBrowserExecutor;
export type Manifest = PluginManifest;
export const catalogClass = SourceCatalog;
export const loginsClass = SourceLogins;
export const operationsClass = SourceOperations;

// Patch P5: the factory is asked for a visible context with a purpose.
export const visible: GuardedContextOptions = { domains: [], visible: true, purpose: 'verification' };
export const factory: typeof createGuardedContext = createGuardedContext;

// What a page offers: loading an address chosen by the host, reading through the named probes, counting.
export async function allowed(page: Page, context: BrowserContext) {
  await page.goto('https://site.jfox-mock.test/', { waitUntil: 'domcontentloaded', timeout: 1000 });
  const html: boolean = await page.evaluate(READ_ONLY_PROBES.documentIsHtml);
  const snapshot: { url: string; html: string; ready: DocumentReadyState } = await page.evaluate(READ_ONLY_PROBES.completionSnapshot);
  const storage: Record<string, string> = await page.evaluate(READ_ONLY_PROBES.localStorageRead, { keys: ['token'], origin: 'https://site.jfox-mock.test' });
  const gates = await page.locator('#gate').filter({ visible: true }).count();
  return { html, snapshot, storage, gates, cookies: await context.cookies([page.url()]), pages: context.pages().length };
}

// What the M6 implementation of evaluate does with a probe: asks probes.ts for the code (refused for anything else).
export function implementation(probe: ReadOnlyProbe<unknown, unknown>): string {
  if (!isReadOnlyProbe(probe)) throw new Error('not a probe');
  return probeSource(probe);
}

// A page script of one's own does not compile, whatever it does. Each line must stay a compile error.
export function refusedScripts(page: Page) {
  // @ts-expect-error a function written here is not a read-only probe
  page.evaluate(() => document.title);
  // @ts-expect-error not with an argument either
  page.evaluate((selector: string) => document.querySelectorAll(selector).length, '#gate');
  // @ts-expect-error a click from a page script
  page.evaluate(() => document.querySelector<HTMLButtonElement>('#age-yes')?.click());
  // @ts-expect-error focus-and-type from a page script
  page.evaluate((value: string) => { const field = document.querySelector<HTMLInputElement>('#birth')!; field.focus(); field.value = value; }, '2000-01-01');
  // @ts-expect-error a synthetic event from a page script
  page.evaluate(() => document.body.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  // @ts-expect-error a probe's look-alike is still not a probe
  page.evaluate(Object.assign(() => true, { probe: 'documentIsHtml' }));
  // @ts-expect-error a probe's argument is typed
  page.evaluate(READ_ONLY_PROBES.localStorageRead, { keys: 'token' });
}

// What a page does not offer. Each line must stay a compile error.
export function refused(page: Page, context: BrowserContext) {
  // @ts-expect-error no pointer
  page.mouse;
  // @ts-expect-error no keyboard
  page.keyboard;
  // @ts-expect-error no touch
  page.touchscreen;
  // @ts-expect-error no click
  page.click('#gate');
  // @ts-expect-error no fill
  page.fill('#birth', '2000-01-01');
  // @ts-expect-error no typing
  page.type('#name', 'x');
  // @ts-expect-error no key press
  page.press('#name', 'Enter');
  // @ts-expect-error no checkbox ticking
  page.check('#adult');
  // @ts-expect-error no pixel capture
  page.screenshot();
  // @ts-expect-error locators only count
  page.locator('#gate').click();
  // @ts-expect-error no script injected before page scripts
  page.addInitScript(() => {});
  // @ts-expect-error no handle that could be clicked
  page.evaluateHandle(() => 1);
  // @ts-expect-error cookies are read here, never written through the page context
  context.addCookies([]);
  // @ts-expect-error no init script on the context either
  context.addInitScript(() => {});
}
