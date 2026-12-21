// Loads a few of upstream's own source files, read straight from the pinned commit of
// the bare clone, so that the mock can be checked against the code that will consume
// it. Nothing of upstream is stored in this package: the files are read with
// `git show`, turned into plain JavaScript in .work/ and deleted afterwards.
//
// Where the clone is looked for:
//   1. $JFOX_UPSTREAM_GIT           (a git directory or a work tree)
//   2. desktop/.upstream/Hentai-Park.git   (made by the vendoring pipeline)
// When neither exists, or this Node cannot strip TypeScript, the tests are skipped.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import nodeModule from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { defaultWorkDir, PACKAGE_ROOT } from '../../src/index.mjs';

export const UPSTREAM_COMMIT = '5b382d354ecf5914ed7a91d0aef20a9273cc027d';
/** The plugin compatibility version JFox passes to upstream's host (pubspec.yaml 0.16.1). */
export const APP_VERSION = '0.16.1';
/** What upstream's SourceHost assumes when it is not told (source-host/src/index.ts). */
export const DEFAULT_APP_VERSION = '0.14.8';

/**
 * Patch P1 of the vendored source-host. Upstream starts the plugin runner with
 * process.execPath and an environment that holds only NODE_ENV. When this test process
 * is Electron running as Node (`pnpm electron-node`, the Node the backend ships on),
 * the child must be told to run as Node too; without it the same binary would start a
 * second application. Under plain Node nothing is configured and upstream's behaviour
 * is unchanged. Returns what was configured, for the test's own record.
 */
export function configureRunnerForThisProcess(sourceHostModule) {
  if (!process.versions.electron) return null;
  const env = { ELECTRON_RUN_AS_NODE: '1', ...(process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
  sourceHostModule.configureRunnerProcess({ env });
  return { electron: process.versions.electron, node: process.versions.node, env: Object.keys(env) };
}

const CONTRACT = 'clients/web/packages/source-contract/src';
const HOST = 'clients/web/packages/source-host/src';

function findGitDir() {
  const candidates = [process.env.JFOX_UPSTREAM_GIT, path.resolve(PACKAGE_ROOT, '..', '..', '.upstream', 'Hentai-Park.git')].filter(Boolean);
  for (const dir of candidates) {
    const check = spawnSync('git', ['-C', dir, 'cat-file', '-e', `${UPSTREAM_COMMIT}^{commit}`], { encoding: 'utf8' });
    if (check.status === 0) return dir;
  }
  return null;
}

/** Returns {skip: reason} or everything the upstream tests need. */
export async function loadUpstream() {
  const gitDir = findGitDir();
  if (!gitDir) return { skip: `upstream clone with commit ${UPSTREAM_COMMIT.slice(0, 7)} not found (set JFOX_UPSTREAM_GIT)` };
  if (typeof nodeModule.stripTypeScriptTypes !== 'function') return { skip: 'this Node has no module.stripTypeScriptTypes' };

  const show = (file) => {
    const out = spawnSync('git', ['-C', gitDir, 'show', `${UPSTREAM_COMMIT}:${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (out.status !== 0) throw new Error(`git show ${file}: ${out.stderr}`);
    return out.stdout;
  };
  const toJs = (typescript) => nodeModule.stripTypeScriptTypes(typescript, { mode: 'transform' });
  const dir = path.join(defaultWorkDir(), `upstream-${process.pid}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, typescript, replacements = []) => {
    let code = toJs(typescript).replace(/from '(\.\/[\w-]+)\.js'/g, "from '$1.mjs'");
    for (const [from, to] of replacements) code = code.replaceAll(from, to);
    fs.writeFileSync(path.join(dir, name), code);
  };
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });

  try {
    // source-contract: manifest validation and the contract constants.
    for (const name of ['index', 'types', 'validation', 'public-contract', 'diagnostics']) write(`${name}.mjs`, show(`${CONTRACT}/${name}.ts`));
    // source-runtime: the normalisation the runner applies before validating.
    write('runtime.mjs', show('clients/web/packages/source-runtime/src/index.ts'), [["'@hentai-park/source-contract'", "'./index.mjs'"]]);
    // source-host: the response classifier and the transport policy are self-contained.
    write('challenge.mjs', show(`${HOST}/challenge.ts`));
    write('transport-policy.mjs', show(`${HOST}/transport-policy.ts`));
    // source-host/src/index.ts pulls in the whole host. Only two pure functions are
    // needed from it; they are cut out of the file by name.
    const hostSource = show(`${HOST}/index.ts`);
    const cut = (start) => {
      const from = hostSource.indexOf(start);
      const to = hostSource.indexOf('\n}\n', from);
      if (from < 0 || to < 0) throw new Error(`cannot find "${start}" in upstream's source-host`);
      return hostSource.slice(from, to + 3);
    };
    write('host-stub.mjs', [
      "import { createHash } from 'node:crypto';",
      'export const sha256 = (value) => createHash(\'sha256\').update(value).digest(\'hex\');',
      "export const fetchPinnedResource = () => { throw new Error('not used: the tests inject their own download'); };",
      cut('export function permissionChanges('),
      cut('function compatible(actual: string, required: string) {'),
      'export { compatible };',
    ].join('\n'));
    // domain-model: only the constant that source-packages.ts imports, with its addresses
    // removed as in JFox's patch P8 (no file this kit writes names upstream's official index).
    const publicContract = JSON.parse(show('assets/public-contract.json'));
    const officialRepositories = { ...publicContract.officialRepositories, base: '', legacyBase: '', channels: [] };
    fs.writeFileSync(path.join(dir, 'domain-stub.mjs'), `export const officialRepositories = ${JSON.stringify(officialRepositories)};\n`);
    // api: repository parsing, preview and install as upstream wrote them.
    write('source-packages.mjs', show('clients/web/apps/api/src/source-packages.ts'), [
      ["'@hentai-park/source-host'", "'./host-stub.mjs'"],
      ["'@hentai-park/source-contract'", "'./index.mjs'"],
      ["'@hentai-park/domain-model'", "'./domain-stub.mjs'"],
    ]);

    const load = (name) => import(pathToFileURL(path.join(dir, name)).href);
    const [contract, runtime, challenge, policy, hostStub, packages] = await Promise.all(
      ['index.mjs', 'runtime.mjs', 'challenge.mjs', 'transport-policy.mjs', 'host-stub.mjs', 'source-packages.mjs'].map(load),
    );
    let DOMParser = null;
    try {
      ({ DOMParser } = await import('linkedom'));
    } catch {}
    return {
      gitDir,
      dir,
      cleanup,
      runtimeSource: show('assets/runtime/park_runtime.js'),
      contract,
      runtime,
      challenge,
      policy,
      compatible: hostStub.compatible,
      permissionChanges: hostStub.permissionChanges,
      SourcePackages: packages.SourcePackages,
      parseSourceRepository: packages.parseSourceRepository,
      /** linkedom, the DOM upstream builds its runner polyfill from; null when not installed. */
      DOMParser,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Loads one plugin script into upstream's park_runtime.js inside a fresh V8 context and
 * returns its manifest exactly as upstream's runner computes it (apps/source-runner
 * /src/index.ts: Park.manifest + declared and available capabilities, then
 * normalizeRuntimeManifest, which ends in validateManifest).
 *
 * This is the runner's logic without its sandbox: the real runner evaluates the same
 * code in QuickJS. `native` implements Park.__native for method calls.
 */
export function loadPlugin(upstream, pluginSource, { native = {}, filename = 'plugin.js' } = {}) {
  const context = vm.createContext({
    console, URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, crypto: globalThis.crypto,
    ...(upstream.DOMParser ? { DOMParser: upstream.DOMParser } : {}),
  });
  vm.runInContext(upstream.runtimeSource, context, { filename: 'park_runtime.js' });
  context.__nativeHost = {
    request: async () => { throw Object.assign(new Error('no network in this test'), { code: 'UNSUPPORTED' }); },
    crypto: async () => { throw Object.assign(new Error('crypto is not provided'), { code: 'UNSUPPORTED' }); },
    cookies: async () => ({}),
    persist: async () => {},
    log() {},
    ...native,
  };
  vm.runInContext('Park.__native = Object.freeze(__nativeHost);', context);
  vm.runInContext(pluginSource, context, { filename });
  vm.runInContext("globalThis.__definition = Park.__pending; if (!__definition) throw Error('plugin did not register');", context);
  const read = (expression) => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context) ?? 'null');
  const raw = read('({...Park.manifest(__definition.key),account:__definition.account?{...Park.manifest(__definition.key).account,registerUrl:__definition.account.registerUrl}:null,navigationDomains:__definition.navigationDomains,frameDomains:__definition.frameDomains})');
  const declared = read('__definition.capabilities || {}');
  const available = read(`Object.fromEntries(${JSON.stringify(upstream.contract.CAPABILITY_NAMES)}.map(k=>[k,typeof __definition[k]==='function']))`);
  const manifest = upstream.runtime.normalizeRuntimeManifest(raw, declared, available);
  let ready = null;
  return {
    manifest,
    /** Calls a plugin method the way the host does: API parameters -> SOURCE_API arguments -> Park.invoke. */
    async invoke(method, params) {
      ready ??= vm.runInContext(`Park.setup(${JSON.stringify(manifest.key)}, {settings: {}, data: {}}, {waitForInit: true})`, context);
      await ready;
      const { path: methodPath, args } = upstream.runtime.legacyInvocation(manifest, method, params);
      context.__call = { key: manifest.key, path: methodPath, args };
      const result = await vm.runInContext('Park.invoke(__call.key, __call.path, __call.args, "test-invocation").then((r) => JSON.stringify(r))', context);
      const parsed = JSON.parse(result);
      if (!parsed.ok) throw Object.assign(new Error(`${parsed.error.code}: ${parsed.error.message}`), { code: parsed.error.code, status: parsed.error.status, pluginError: parsed.error });
      return parsed.value;
    },
  };
}
