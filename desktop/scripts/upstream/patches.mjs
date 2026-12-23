// The ten patches JFox applies to vendored upstream files.
//
// A patch is a list of edits applied in order to the upstream bytes at the pinned commit.
// Two kinds of edit, both of which fail loudly when upstream moves:
//
//   { find, replace }
//       `find` must occur exactly once.
//
//   { from, through, replace, removedSha256 }
//       Replaces the span that starts at `from` (must occur exactly once) and ends with
//       the first `through` after it. The SHA-256 of that span is pinned, so any upstream
//       change inside it stops the vendoring run. This form is used wherever the removed
//       text is code JFox must not carry (synthetic input, screenshots, the Playwright
//       import, the client-hint rewrite): it is identified by its boundaries and its
//       hash and is never written into this repository.
//
// `node scripts/vendor-upstream.mjs --diff [P5]` prints the resulting unified diff.

const WEB = 'clients/web/';

export const PATCHES = [
  {
    id: 'P1',
    title: 'source-host: configurable runner binary and environment',
    why:
      'SourceRunnerClient.start spawns process.execPath with only NODE_ENV. Inside Electron that binary starts a second ' +
      'application unless ELECTRON_RUN_AS_NODE=1 is set, and on Windows a child needs SystemRoot. Without a call to ' +
      'configureRunnerProcess the behaviour is upstream\'s.',
    file: WEB + 'packages/source-host/src/index.ts',
    edits: [
      {
        find: 'export class SourceRunnerClient {\n',
        replace:
          '// JFox P1: the binary that runs the plugin runner and what its environment adds. Unset, this is upstream\'s behaviour.\n' +
          'let runnerProcess: { execPath?: string; env?: Record<string, string> } = {};\n' +
          'export function configureRunnerProcess(options: { execPath?: string; env?: Record<string, string> } = {}): void {\n' +
          '  runnerProcess = { execPath: options.execPath, env: options.env ? { ...options.env } : undefined };\n' +
          '}\n' +
          '\n' +
          'export class SourceRunnerClient {\n',
      },
      {
        find: '    const child = spawn(\n      process.execPath,\n',
        replace: '    const child = spawn(\n      runnerProcess.execPath ?? process.execPath,\n',
      },
      {
        find: "env: { NODE_ENV: 'production' }, windowsHide: true },",
        replace: "env: { ...runnerProcess.env, NODE_ENV: 'production' }, windowsHide: true },",
      },
    ],
  },
  {
    id: 'P2',
    title: 'browser-tunnel: accept the proxy placeholder when an instance proxy is set',
    why:
      'With an instance proxy the host skips DNS and uses the placeholder address "proxy-remote" ' +
      '(source-host/src/index.ts validateNetworkUrl; proxy.ts connectPinnedTunnel accepts it). approve() rejected it, ' +
      'so the browser path could not work behind a proxy. Without a proxy the check is unchanged.',
    file: WEB + 'apps/browser-worker/src/browser-tunnel.ts',
    edits: [
      {
        find: "import {connectPinnedTunnel,isPrivateAddress} from '@hentai-park/source-host';",
        replace: "import {connectPinnedTunnel,hasHttpProxy,isPrivateAddress} from '@hentai-park/source-host';",
      },
      {
        find: 'addresses.some(value=>isPrivateAddress(value.address))',
        replace: "addresses.some(value=>!(hasHttpProxy()&&value.address==='proxy-remote')&&isPrivateAddress(value.address))",
      },
    ],
  },
  {
    id: 'P3',
    title: 'interception: client-hint headers pass through unchanged',
    why:
      'Upstream rewrote the browser brand inside Sec-CH-UA headers to hide a headless browser. JFox hides nothing: ' +
      'the rewrite and the two variables it fed are removed, so headers are sent as Chromium wrote them.',
    file: WEB + 'apps/browser-worker/src/interception.ts',
    edits: [
      {
        from: '          const next = normalize(nextHeaders);\n',
        through: '            secChanged ||\n',
        replace: '          const next = normalize(nextHeaders);\n          const changed =\n',
        removedSha256: '59c822e7718c8e23f6b5e0fa4fc84a1e1bc61ace401635c65206c3ce0152ecde',
      },
      {
        find: '...(changed ? { headers: Object.entries(patchedHeaders).map(([name, value]) => ({ name, value })) } : {}),',
        replace: '...(changed ? { headers: Object.entries(nextHeaders).map(([name, value]) => ({ name, value })) } : {}),',
      },
    ],
  },
  {
    id: 'P4',
    title: 'network-executor: page types and read-only page scripts from the JFox shim; no navigate-and-replay of a refused request',
    why:
      'The Response type comes from the JFox page shim instead of the automation library. When the in-page request ' +
      'is answered by a challenge or a declared gate, upstream navigated the hidden page to that address, waited for the ' +
      'challenge to clear and replayed the request. JFox fails the request at once so the user can open the site in a ' +
      'visible window (hidden-page rules H2 and H3). The four functions upstream ran in the page inline are moved verbatim ' +
      'to browser-worker/src/probes.ts and named here, because Page.evaluate accepts only those read-only probes.',
    file: WEB + 'apps/browser-worker/src/network-executor.ts',
    edits: [
      {
        from: "import { confirmPage, browserOperationError } from './confirmation.js';\n",
        through: "import { waitForChallenge, challengeFailure } from './challenge.js';\n",
        replace:
          "import { confirmPage, browserOperationError } from './confirmation.js';\n" +
          "import type { Response } from './page-shim.js';\n" +
          "import { READ_ONLY_PROBES } from './probes.js';\n" +
          "import { waitForChallenge, challengeFailure } from './challenge.js';\n",
        removedSha256: 'a5b0bb4a561c29aae5bcf70f6386adeaa7e5fc908f58b2a74cb297e10405cfb6',
      },
      {
        from: '        if (challenge || gate) {\n',
        through: "        if ((response as NetworkResponse & { gate?: boolean }).gate) throw failure('VERIFICATION_REQUIRED');\n",
        replace:
          '        // JFox P4: a refused in-page request goes to the user (hidden-page rule H3). Upstream navigated the\n' +
          '        // hidden page to the refused address here, waited for the check to clear and replayed the request.\n' +
          "        if (challenge || gate) throw challengeFailure(challenge ?? 'VERIFICATION_REQUIRED', 'target-response');\n",
        removedSha256: 'a4bc0b29bd27682ed292189122c53b0af9561659a89b748a894c56f1c7145eca',
      },
      {
        find: '        reuseDocument = !confirmation && new URL(guarded.page.url()).origin === origin.origin;',
        replace: '        reuseDocument = !documentRequest && !confirmation && guarded.page.url() === origin.href;',
      },
      // The in-page functions, each replaced by its name in probes.ts (moved there verbatim; the hash pins what was moved).
      {
        from: '        response = await resSession.guarded.page.evaluate(\n          async (data) => {\n',
        through: '              url: result.url,\n            };\n          },\n',
        replace: '        response = await resSession.guarded.page.evaluate(\n          READ_ONLY_PROBES.inPageResourceFetch,\n',
        removedSha256: '23e0d7a8e9df181f166fd5c4a67865378a22be4d8f51255feae13bb4bf9cda05',
      },
      {
        find: "const html = await guarded!.page.evaluate(() => document.contentType === 'text/html');",
        replace: 'const html = await guarded!.page.evaluate(READ_ONLY_PROBES.documentIsHtml);',
      },
      {
        find:
          '        const current = await guarded!.page.evaluate(() => ({\n          url: location.href,\n          type: document.contentType,\n' +
          '          body: document.documentElement.outerHTML,\n        }));\n',
        replace: '        const current = await guarded!.page.evaluate(READ_ONLY_PROBES.documentSnapshot);\n',
      },
      {
        from: '          guarded!.page.evaluate(\n            async (data) => {\n',
        through: '                gate,\n              };\n            },\n',
        replace: '          guarded!.page.evaluate(\n            READ_ONLY_PROBES.inPageFetch,\n',
        removedSha256: 'cb45a2e0f7e18d54e6438bb846a043dc931c02b076b249149cd9dee48d4b01f4',
      },
    ],
  },
  {
    id: 'P5',
    title: 'source-login: visible window only; no frame relay, no input relay; read-only page scripts from the JFox shim',
    why:
      'Upstream showed the verification or login page to the user as a stream of JPEG frames and relayed clicks, typing ' +
      'and key presses into the page. JFox opens a real window that only the user drives, so frame(), control() and ' +
      'their two routes are removed and create() asks the factory for a visible context. The two functions the completion ' +
      'check ran in the page inline are moved verbatim to browser-worker/src/probes.ts and named here, because ' +
      'Page.evaluate accepts only those read-only probes.',
    file: WEB + 'apps/api/src/source-login.ts',
    edits: [
      {
        find: '        ...this.contextOptions,\n        browserNetwork: !this.contextOptions.transport,\n',
        replace:
          '        ...this.contextOptions,\n' +
          '        // JFox P5: verification and login happen in a visible window that only the user drives.\n' +
          '        visible: true,\n' +
          "        purpose: verification ? 'verification' : 'login',\n" +
          '        browserNetwork: !this.contextOptions.transport,\n',
      },
      {
        find: "          expiresAt: session.expires,\n          frameUrl: '/api/v1/source-logins/' + id + '/frame',\n        };",
        replace: '          expiresAt: session.expires,\n        };',
      },
      {
        from: '  async frame(id: string, owner: string) {\n',
        through: '    return frame;\n  }\n\n',
        replace: '',
        removedSha256: 'c62d6bbb1cb8adb88522cc718d87e4b66dbc779359f48f4635d80e4d9a27f75b',
      },
      {
        from: '  async control(id: string, owner: string, value: unknown) {\n',
        through: '    } finally {\n      session.busy = false;\n    }\n  }\n\n',
        replace: '',
        removedSha256: '4f53b35c049134c585d3b35a3bff24626beeedd97fc4d1e2f0bfffe37908fec4',
      },
      {
        from: "  app.get('/api/v1/source-logins/:id/frame', async (request, reply) =>\n",
        through: '  );\n',
        replace: '',
        removedSha256: '1be29f40ac060431f4d2540913c51e9ef97efaeae4cc7c4ee78d65b50dae0da6',
      },
      {
        from: "  app.post('/api/v1/source-logins/:id/control', async (request) =>\n",
        through: '  );\n',
        replace: '',
        removedSha256: '2dd98c689f48ac460ad507caf5802befc4f05f48d4dfd3ca354af8adc5f6cf25',
      },
      // The in-page functions of the completion check, each replaced by its name in probes.ts (moved there verbatim).
      {
        find: "import { createGuardedContext, type GuardedPageContext, type GuardedContextOptions } from '@hentai-park/browser-worker';\n",
        replace: "import { createGuardedContext, READ_ONLY_PROBES, type GuardedPageContext, type GuardedContextOptions } from '@hentai-park/browser-worker';\n",
      },
      {
        find:
          '        const page = await session.context.page.evaluate(() => ({\n          url: location.href,\n' +
          '          html: document.documentElement.outerHTML,\n          ready: document.readyState,\n        }));\n',
        replace: '        const page = await session.context.page.evaluate(READ_ONLY_PROBES.completionSnapshot);\n',
      },
      {
        from: '          ? await storagePage.evaluate(\n              ({ keys, origin }) => {\n',
        through: '                return result;\n              },\n',
        replace: '          ? await storagePage.evaluate(\n              READ_ONLY_PROBES.localStorageRead,\n',
        removedSha256: '114ee55de806eef79339caabe0b76ca4ecc5a4b0bbc66f5a53182c44c4298ab2',
      },
    ],
  },
  {
    id: 'P6',
    title: 'source-operations: the automated "verify" operation answers UNSUPPORTED',
    why:
      'Upstream opened a browser session and let it act on the declared confirmation (age gate) of a source. JFox never ' +
      'acts on such a page; the user completes it in a visible window through POST /sources/:key/verify-browser.',
    file: WEB + 'apps/api/src/source-operations.ts',
    edits: [
      {
        from: '    const url=manifest.network?.confirmation ? manifest.homepage : undefined;\n',
        through: '    }finally{await this.browser.cancel(id);}\n',
        replace:
          '    // JFox P6: no automated confirmation. Upstream drove a browser session through the declared gate here;\n' +
          '    // in JFox the user completes it by hand in a visible window (POST /sources/:key/verify-browser).\n' +
          "    throw fail('UNSUPPORTED',422);\n",
        removedSha256: 'a5d331a89b2e904db102366fa39ffeae976f30b59579159f4af51a25cd4b7eab',
      },
    ],
  },
  {
    id: 'P7',
    title: 'api: two extension points in buildApp',
    why:
      'options.configure(app) runs right after the Fastify instance exists, so the embedding application can add its ' +
      'gate and route allow-list hooks before upstream\'s session, cancellation and rate-limit hooks. ' +
      'options.extend(app) runs just before buildApp returns, after every upstream hook and the error handler exist.',
    file: WEB + 'apps/api/src/index.ts',
    edits: [
      {
        find:
          '    catalog?: SourceCatalog; sourceOperations?: SourceOperations; events?: EventEmitter; runtimeDiagnostics?: () => unknown; notifyControl?: (taskId: string) => void; diagnosticsLogger?: DiagnosticsLogger;\n}\n',
        replace:
          '    catalog?: SourceCatalog; sourceOperations?: SourceOperations; events?: EventEmitter; runtimeDiagnostics?: () => unknown; notifyControl?: (taskId: string) => void; diagnosticsLogger?: DiagnosticsLogger;\n' +
          '    // JFox P7: hooks for the embedding application. configure runs before any upstream hook is added, extend after all of them.\n' +
          '    configure?: (app: FastifyInstance) => void; extend?: (app: FastifyInstance) => void;\n' +
          '}\n',
      },
      {
        find:
          "    const app = Fastify({ bodyLimit:16*1024*1024,forceCloseConnections:'idle',routerOptions:{maxParamLength:16384},logger: false, genReqId: () => randomUUID() });\n",
        replace:
          "    const app = Fastify({ bodyLimit:16*1024*1024,forceCloseConnections:'idle',routerOptions:{maxParamLength:16384},logger: false, genReqId: () => randomUUID() });\n" +
          '    options.configure?.(app);\n',
      },
      {
        find: "    }, { prefix: '/api/v1' });\n    return app;\n}\n",
        replace: "    }, { prefix: '/api/v1' });\n    options.extend?.(app);\n    return app;\n}\n",
      },
    ],
  },
  {
    id: 'P8',
    title: "domain-model: no address of upstream's official plugin index",
    why:
      "The constant officialRepositories held the addresses of upstream's official plugin index (two hosted repository " +
      'paths). JFox has no official index: a fresh install lists zero sources, and the routes that used the constant are ' +
      'closed. So that no build can reach the index even by accident, the addresses are removed (empty strings, no ' +
      'channels); the shape stays, so vendored code still compiles. The removed line is pinned by its hash and is not ' +
      'written into this repository.',
    file: WEB + 'packages/domain-model/src/public-contract.ts',
    edits: [
      {
        from: 'export const officialRepositories = ',
        through: ' as const;\n',
        replace:
          '// JFox P8: no official plugin index; its addresses are removed and nothing is fetched from it.\n' +
          'export const officialRepositories = {"base":"","legacyBase":"","channels":[],"tagTranslations":"tag-translations"} as const;\n',
        removedSha256: '982402f2c6944e51927e0d878772fb036567acd24582cf0ce60d16a8bc6c6d03',
      },
    ],
  },
  {
    id: 'P9',
    title: 'source-packages: no official-asset address; no repository entry counts as official',
    why:
      "officialAsset() recognised a package of upstream's official index by its hosting address. With P8 there is no such " +
      'address, and JFox installs only from an address the user entered, so the check names no host and answers false: ' +
      'an entry offered as official is refused. The removed line is pinned by its hash.',
    file: WEB + 'apps/api/src/source-packages.ts',
    edits: [
      {
        from: 'function officialAsset(entry:RepositoryEntry){',
        through: '}\n',
        replace:
          '// JFox P9: no official index (P8), so no address is recognised as one of its packages.\n' +
          'function officialAsset(_entry:RepositoryEntry){return false;}\n',
        removedSha256: 'd1c0698d03e53830f2ad130a02d70053013b40b52ad90de21aaf38785876b311',
      },
    ],
  },
  {
    id: 'P10',
    title: 'catalog: with a thousand places kept in lists, the oldest makes room for a new one',
    why:
      'A list that goes on is remembered for ten minutes, a thousand of them at most, and from then on upstream answered ' +
      'every list and every search with 429 until the first ones ran out. JFox asks each source for several lists at a time, ' +
      'more so with hundreds of followed names, so nothing at all was found for minutes. A list whose place was given away ' +
      'answers 400 like one that ran out, and JFox begins it again.',
    file: WEB + 'apps/api/src/catalog.ts',
    edits: [
      {
        find: "if(this.catalogCursors.size>=1000)throw fail('RATE_LIMITED',429);",
        replace: '/* JFox P10: the oldest place makes room. */if(this.catalogCursors.size>=1000)this.catalogCursors.delete(this.catalogCursors.keys().next().value!);',
      },
      {
        find: "      if (this.cursors.size >= 1000) throw fail('RATE_LIMITED', 429);\n",
        replace:
          '      // JFox P10: the oldest place makes room; as an error it would stop every search for minutes.\n' +
          '      if (this.cursors.size >= 1000) this.cursors.delete(this.cursors.keys().next().value!);\n',
      },
    ],
  },
];

const occurrences = (text, needle) => text.split(needle).length - 1;

/**
 * Apply one patch to upstream text. `hash(text)` is the SHA-256 function.
 * Returns the patched text; throws with a precise message when an anchor has moved.
 */
export function applyPatch(patch, upstreamText, hash) {
  let text = upstreamText;
  patch.edits.forEach((edit, index) => {
    const label = patch.id + ' edit ' + (index + 1) + ' (' + patch.file + ')';
    if ('find' in edit) {
      const count = occurrences(text, edit.find);
      if (count !== 1) throw new Error(label + ': anchor found ' + count + ' times, expected exactly once');
      text = text.replace(edit.find, () => edit.replace);
      return;
    }
    const count = occurrences(text, edit.from);
    if (count !== 1) throw new Error(label + ': start anchor found ' + count + ' times, expected exactly once');
    const start = text.indexOf(edit.from);
    const endAt = text.indexOf(edit.through, start + edit.from.length);
    if (endAt < 0) throw new Error(label + ': end anchor not found after the start anchor');
    const end = endAt + edit.through.length;
    const removed = text.slice(start, end);
    const actual = hash(removed);
    if (actual !== edit.removedSha256) {
      throw new Error(
        label + ': the replaced span changed upstream (or is not pinned yet).\n' +
          '  expected sha256 ' + edit.removedSha256 + '\n' +
          '  actual   sha256 ' + actual + ' (' + removed.split('\n').length + ' lines, ' + Buffer.byteLength(removed) + ' bytes)\n' +
          '  Review the upstream change before pinning the new hash.',
      );
    }
    text = text.slice(0, start) + edit.replace + text.slice(end);
  });
  return text;
}

/**
 * The complete content of a patched file: the edits plus a closing notice that the file
 * was modified (the licence asks for one in the modified work). The notice goes at the
 * end so that no upstream line number above the first edit moves.
 */
export function patchFile(patch, upstreamText, hash) {
  const text = applyPatch(patch, upstreamText, hash);
  return (
    text +
    (text.endsWith('\n') ? '' : '\n') +
    '\n// JFox: modified from upstream by patch ' + patch.id + ' (December 2026): ' + patch.title + '.\n' +
    '// The change is defined in desktop/scripts/upstream/patches.mjs and listed in desktop/NOTICE.\n'
  );
}

export const patchById = (id) => {
  const patch = PATCHES.find((item) => item.id === id);
  if (!patch) throw new Error('unknown patch ' + id);
  return patch;
};
