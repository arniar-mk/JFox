#!/usr/bin/env node
// Starts the mock for manual use and prints how to reach it. Stop it with Ctrl-C.
//   node bin/mock-source.mjs            human-readable
//   node bin/mock-source.mjs --json     one JSON line (for scripts), then keeps running
import { startMockSource, HOST_ROLES, HOSTS, TEST_ACCOUNT } from '../src/index.mjs';

const json = process.argv.includes('--json');
if (process.argv.includes('--help') || process.argv.includes('-h')) {
  process.stdout.write('Usage: node bin/mock-source.mjs [--json]\nStarts the JFox mock source on 127.0.0.1 (ports chosen by the system). See README.md.\n');
  process.exit(0);
}

const mock = await startMockSource();
const info = {
  proxyUrl: mock.proxyUrl,
  routerPort: mock.routerPort,
  tlsPort: mock.tlsPort,
  controlUrl: mock.controlUrl,
  controlToken: mock.controlToken,
  caCertPath: mock.caCertPath,
  caFingerprint256: mock.caFingerprint256,
  serverSpkiSha256: mock.serverSpkiSha256,
  repositoryUrl: mock.repositoryUrl,
  siteUrl: mock.siteUrl,
  pid: process.pid,
};

if (json) {
  process.stdout.write(JSON.stringify(info) + '\n');
} else {
  const curl = `curl --proxy ${mock.proxyUrl} --cacert '${mock.caCertPath}'`;
  process.stdout.write(`JFox mock source is running (pid ${process.pid}). Ctrl-C stops it.

Route P (CONNECT router)   ${mock.proxyUrl}
  maps only the hosts below, port 443, to the mock; every other target gets 403.
Throw-away CA certificate  ${mock.caCertPath}
  SHA-256 ${mock.caFingerprint256}
  valid for *.jfox-mock.test only; trust it in the client under test, never in the system.
Control port               ${mock.controlUrl}
  header  x-mock-token: ${mock.controlToken}
Plugin repository          ${mock.repositoryUrl}
Test account (sign-in)     ${TEST_ACCOUNT.username} / ${TEST_ACCOUNT.password}

Hosts
${Object.entries(HOSTS).map(([label, host]) => `  ${host.padEnd(24)} ${HOST_ROLES[label]}`).join('\n')}

Try it
  ${curl} ${mock.siteUrl}api/list
  ${curl} ${mock.repositoryUrl}
  ${curl} -i ${mock.siteUrl}challenge/list
  curl -H 'x-mock-token: ${mock.controlToken}' ${mock.controlUrl}/summary
  curl -H 'x-mock-token: ${mock.controlToken}' -X POST -d '{"gate":"challenge"}' ${mock.controlUrl}/visitors/clear

A browser for looking at the pages by hand (a new, empty profile folder; the mock's
certificate is accepted for that profile only, by its public-key hash; nothing is installed):
  <chrome> --user-data-dir=<an empty folder> --proxy-server=${mock.proxyUrl} \\
    --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" \\
    --ignore-certificate-errors-spki-list=${mock.serverSpkiSha256} ${mock.siteUrl}
`);
}

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await mock.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
