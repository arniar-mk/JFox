// Entry point of the JFox mock source kit.
//
//   const mock = await startMockSource();
//   mock.proxyUrl      'http://127.0.0.1:<port>'   route P: give this to configureHttpProxy(…, {allowLocal: true})
//   mock.caCertPem     the throw-away CA to trust for *.jfox-mock.test (also at mock.caCertPath)
//   mock.controlUrl    'http://127.0.0.1:<port>'   control port; send mock.controlToken as "x-mock-token"
//   await mock.close()
//
// Everything listens on 127.0.0.1 with ports chosen by the system. No real site is
// ever contacted: the router connects the mock's own host names to the mock's TLS
// listener and refuses every other target.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMockCertificates } from './ca.mjs';
import { createControl } from './control.mjs';
import { HOSTS, origin } from './hosts.mjs';
import { buildRepository, OTHER_REPOSITORY_URL, REPOSITORY_URL } from './repository.mjs';
import { createRouter } from './router.mjs';
import { createTlsServer } from './server.mjs';
import { loadMedia } from './sites/cdn.mjs';
import { createState } from './state.mjs';
import { defaultWorkDir, removeStaleFolders } from './work-dir.mjs';

export { createRoutePClient } from './client.mjs';
export { DNS_CASES, HOST_ROLES, HOSTS, ROUTE_D_TEST_ADDRESS, BASE_DOMAIN, origin } from './hosts.mjs';
export { OTHER_REPOSITORY_URL, REPOSITORY_URL, UPDATE_PERMISSION_DELTA, buildRepository, exportRepository } from './repository.mjs';
export { TEST_ACCOUNT, TITLES } from './catalog.mjs';
export { defaultWorkDir, removeStaleFolders } from './work-dir.mjs';

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * workDir: where this mock's run folder goes. Default: $JFOX_MOCK_WORK_DIR (a test runner's
 * folder for one run), else `<kit>/.work`.
 */
export async function startMockSource({ mediaDir = path.join(PACKAGE_ROOT, 'media'), pluginDir = path.join(PACKAGE_ROOT, 'plugins'), workDir = defaultWorkDir() } = {}) {
  const state = createState();
  const certificates = createMockCertificates();
  const media = loadMedia(mediaDir);
  const repository = buildRepository(pluginDir);
  const controlToken = randomBytes(24).toString('base64url');

  // The CA certificate (public part only) is kept inside this tool's own directory
  // for clients that want a file. It is removed again on close(). Folders of mocks whose
  // process no longer exists (killed before close()) are removed here.
  removeStaleFolders(workDir, 'run');
  const runDir = path.join(workDir, `run-${process.pid}-${randomBytes(4).toString('hex')}`);
  fs.mkdirSync(runDir, { recursive: true });
  const caCertPath = path.join(runDir, 'ca-cert.pem');
  fs.writeFileSync(caCertPath, certificates.caCertPem);

  const tls = createTlsServer({ state, certificates, media, repository });
  const tlsPort = await tls.listen();
  const router = createRouter({ state, tlsPort });
  const routerPort = await router.listen();
  let controlPort = 0;
  const describe = () => ({
    tlsPort,
    routerPort,
    controlPort,
    proxyUrl: `http://127.0.0.1:${routerPort}`,
    caCertPath,
    caCertPem: certificates.caCertPem,
    caFingerprint256: certificates.caFingerprint256,
    caName: certificates.caName,
    serverSpkiSha256: certificates.serverSpkiSha256,
  });
  const control = createControl({ state, token: controlToken, info: describe });
  controlPort = await control.listen();

  let closed = false;
  return {
    ...describe(),
    controlUrl: `http://127.0.0.1:${controlPort}`,
    controlToken,
    hosts: HOSTS,
    /** What the three listeners are really bound to (address, family, port). */
    addresses: { tls: tls.server.address(), router: router.server.address(), control: control.server.address() },
    siteUrl: `${origin('site')}/`,
    repositoryUrl: REPOSITORY_URL,
    otherRepositoryUrl: OTHER_REPOSITORY_URL,
    /** In-process access for the kit's own unit tests. Other processes use the control port. */
    state,
    repository,
    media,
    /** Calls the control port: mock.control('POST', '/state', {repoStage: 2}). */
    async control(method, route, body) {
      const response = await fetch(`http://127.0.0.1:${controlPort}${route}`, {
        method,
        headers: { 'x-mock-token': controlToken, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let value = text;
      try {
        value = JSON.parse(text);
      } catch {}
      if (!response.ok) throw Object.assign(new Error(`control ${method} ${route}: ${response.status}`), { status: response.status, body: value });
      return value;
    },
    async close() {
      if (closed) return;
      closed = true;
      await Promise.all([control.close(), router.close(), tls.close()]);
      // Only this run's folder: other instances may be using the work directory.
      fs.rmSync(runDir, { recursive: true, force: true });
    },
  };
}
