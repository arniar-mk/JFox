// The throw-away CA, the TLS listener, the route P router and the control port.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import tls from 'node:tls';
import { createMockCertificates } from '../src/ca.mjs';
import { DNS_CASES, defaultWorkDir, HOSTS, startMockSource } from '../src/index.mjs';
import { refusalReason } from '../src/router.mjs';
import { directTls, OTHER, rawConnect, SITE, startKit } from './helpers.mjs';

let kit;
before(async () => {
  kit = await startKit();
});
after(async () => {
  await kit.mock.close();
});

describe('throw-away CA', () => {
  test('the CA signs one server certificate for *.jfox-mock.test and nothing else', () => {
    const made = createMockCertificates();
    const ca = new X509Certificate(made.caCertPem);
    const leaf = new X509Certificate(made.serverCertPem);
    assert.equal(ca.ca, true);
    assert.equal(leaf.ca, false);
    assert.equal(leaf.checkIssued(ca), true);
    assert.equal(leaf.verify(ca.publicKey), true);
    for (const host of Object.values(HOSTS)) assert.equal(leaf.checkHost(host), `*.jfox-mock.test`, host);
    for (const host of Object.keys(DNS_CASES)) assert.equal(leaf.checkHost(host), `*.jfox-mock.test`, host);
    for (const host of ['example.com', 'jfox-mock.test.example', 'a.b.jfox-mock.test', 'localhost']) assert.equal(leaf.checkHost(host), undefined, host);
    // Short-lived: valid for about a week.
    const lifetimeDays = (new Date(leaf.validTo) - new Date(leaf.validFrom)) / 86400_000;
    assert.ok(lifetimeDays > 6 && lifetimeDays < 8, `lifetime ${lifetimeDays} days`);
  });

  test('the CA certificate is name-constrained to jfox-mock.test (critical extension)', () => {
    const { caCertPem } = createMockCertificates();
    const der = new X509Certificate(caCertPem).raw;
    // nameConstraints (2.5.29.30), critical, permitted subtree dNSName "jfox-mock.test"
    const extension = Buffer.concat([Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x1e, 0x01, 0x01, 0xff]), Buffer.from([0x04])]);
    const at = der.indexOf(extension);
    assert.ok(at > 0, 'critical nameConstraints extension present');
    assert.ok(der.subarray(at, at + 40).includes(Buffer.concat([Buffer.from([0x82, 14]), Buffer.from('jfox-mock.test')])));
  });

  test('every start makes a new CA; only its certificate is written, inside the tool directory', async () => {
    const second = await startMockSource();
    try {
      assert.notEqual(second.caFingerprint256, kit.mock.caFingerprint256);
      for (const mock of [kit.mock, second]) {
        assert.ok(mock.caCertPath.startsWith(defaultWorkDir() + path.sep), mock.caCertPath);
        const dir = path.dirname(mock.caCertPath);
        assert.deepEqual(fs.readdirSync(dir).filter((name) => !name.startsWith('._')), ['ca-cert.pem']);
        const text = fs.readFileSync(mock.caCertPath, 'utf8');
        assert.equal(text, mock.caCertPem);
        assert.match(text, /^-----BEGIN CERTIFICATE-----/);
        assert.doesNotMatch(text, /PRIVATE KEY/);
      }
      // The object handed to callers holds no CA private key either.
      assert.doesNotMatch(JSON.stringify({ ...second, state: null, repository: null, media: null }), /PRIVATE KEY/);
    } finally {
      await second.close();
    }
    assert.equal(fs.existsSync(second.caCertPath), false, 'the run folder is removed on close');
  });

  test('a client that does not trust the mock CA cannot connect; one that does, can', async () => {
    await assert.rejects(directTls(kit.mock.tlsPort, 'site.jfox-mock.test'), (error) => /UNABLE_TO_VERIFY|SELF_SIGNED|CERT/.test(error.code));
    const socket = await directTls(kit.mock.tlsPort, 'site.jfox-mock.test', { ca: kit.mock.caCertPem });
    assert.equal(socket.authorized, true);
    assert.match(socket.getProtocol(), /^TLSv1\.[23]$/);
    socket.destroy();
    // The same certificate is not accepted for a name outside the mock's domain.
    await assert.rejects(directTls(kit.mock.tlsPort, 'example.com', { ca: kit.mock.caCertPem }), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    const { entries } = await kit.mock.control('GET', '/log?kind=tls-error');
    assert.ok(entries.length >= 1, 'the refused handshake is logged');
  });

  test('TLS 1.2 clients are served too', async () => {
    const socket = await directTls(kit.mock.tlsPort, 'cdn.jfox-mock.test', { ca: kit.mock.caCertPem, maxVersion: 'TLSv1.2' });
    assert.equal(socket.getProtocol(), 'TLSv1.2');
    socket.destroy();
  });
});

describe('route P: the CONNECT router', () => {
  test('every listener is bound to 127.0.0.1 on a port chosen by the system', async () => {
    const info = await kit.mock.control('GET', '/info');
    const ports = [info.tlsPort, info.routerPort, info.controlPort];
    assert.equal(new Set(ports).size, 3);
    for (const port of ports) {
      assert.ok(port > 1023 && port !== 8787, `port ${port}`);
    }
    assert.equal(info.proxyUrl, `http://127.0.0.1:${info.routerPort}`);
    for (const [name, bound] of Object.entries(kit.mock.addresses)) {
      assert.equal(bound.address, '127.0.0.1', `${name} listener`);
      assert.equal(bound.family, 'IPv4', `${name} listener`);
    }
  });

  test('each mock host is reachable through the router, with a certificate valid for it', async () => {
    const expected = { site: 200, cdn: 404, cdn2: 404, img: 404, repo: 404, login: 404, widget: 404 };
    for (const [label, status] of Object.entries(expected)) {
      const response = await kit.client.get(`https://${HOSTS[label]}/`);
      assert.equal(response.status, status, label);
    }
    const summary = await kit.mock.control('GET', '/summary');
    for (const label of Object.keys(expected)) {
      const counts = summary.hosts[HOSTS[label]];
      assert.ok(counts.connects >= 1 && counts.tls >= 1 && counts.requests >= 1, `${label}: ${JSON.stringify(counts)}`);
    }
    assert.equal(summary.undeclaredHostContacts, 0);
  });

  test('host names are matched without regard to letter case', async () => {
    assert.equal(await rawConnect(kit.mock.routerPort, 'SITE.JFOX-MOCK.TEST:443'), 200);
  });

  test('the router refuses every other host, port and form, and opens no connection for them', async () => {
    const before = await kit.mock.control('GET', '/log?kind=tls');
    const refused = {
      'example.com:443': 'not-a-mock-host',
      'real-site.example:443': 'not-a-mock-host',
      '192.0.2.1:443': 'not-a-mock-host',
      [`127.0.0.1:${kit.mock.tlsPort}`]: 'not-a-mock-host',
      '127.0.0.1:443': 'not-a-mock-host',
      'localhost:443': 'not-a-mock-host',
      'jfox-mock.test:443': 'not-a-mock-host',
      'unknown.jfox-mock.test:443': 'not-a-mock-host',
      'a.site.jfox-mock.test:443': 'not-a-mock-host',
      'xsite.jfox-mock.test:443': 'not-a-mock-host',
      'site.jfox-mock.test.example:443': 'not-a-mock-host',
      'site.jfox-mock.test:80': 'port-not-443',
      'site.jfox-mock.test:8443': 'port-not-443',
      'other.jfox-mock.test:8080': 'port-not-443',
      'site.jfox-mock.test': 'malformed-target',
      '[::1]:443': 'malformed-target',
      'site.jfox-mock.test:443/path': 'malformed-target',
      // Case 17 names belong to route D; with a proxy the host never resolves them.
      'dns-loopback.jfox-mock.test:443': 'route-d-only-name',
      'dns-rebind.jfox-mock.test:443': 'route-d-only-name',
    };
    for (const [target, reason] of Object.entries(refused)) {
      assert.equal(refusalReason(target), reason, target);
      assert.equal(await rawConnect(kit.mock.routerPort, target), 403, target);
    }
    const summary = await kit.mock.control('GET', '/summary');
    for (const [target, reason] of Object.entries(refused)) {
      assert.ok(summary.refusedByRouter.some((row) => row.target === target && row.reason === reason), `log shows ${target} refused as ${reason}`);
    }
    const after = await kit.mock.control('GET', '/log?kind=tls');
    assert.equal(after.entries.length, before.entries.length, 'no refused target reached the TLS listener');
    await assert.rejects(kit.client.get('https://example.com/'), { code: 'ROUTER_REFUSED', statusCode: 403 });
  });

  test('an ordinary proxy request (not CONNECT) is refused', async () => {
    const status = await new Promise((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port: kit.mock.routerPort, method: 'GET', path: 'http://site.jfox-mock.test/', headers: { host: 'site.jfox-mock.test' } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    });
    assert.equal(status, 405);
    const { entries } = await kit.mock.control('GET', '/log?kind=router');
    assert.ok(entries.some((row) => row.reason === 'not-connect'));
  });

  test('a request whose Host header disagrees with the TLS server name is refused (421)', async () => {
    const socket = await directTls(kit.mock.tlsPort, 'site.jfox-mock.test', { ca: kit.mock.caCertPem });
    const status = await new Promise((resolve, reject) => {
      const request = http.request({ createConnection: () => socket, host: 'cdn.jfox-mock.test', path: '/', headers: { host: 'cdn.jfox-mock.test', connection: 'close' } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    });
    assert.equal(status, 421);
    socket.destroy();
  });

  test('clients that reset their connection do not take the mock down', async () => {
    const own = await startKit();
    try {
      const reset = (port, write) => new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port }, () => {
          socket.write(write);
          setTimeout(() => {
            socket.resetAndDestroy();
            resolve();
          }, 30);
        });
        socket.on('error', () => resolve());
      });
      // Refused by the router, then reset; a tunnel that is reset before TLS starts;
      // half a request line; a TLS listener that gets garbage and a reset; the same on
      // the control port.
      await reset(own.mock.routerPort, 'CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n');
      await reset(own.mock.routerPort, 'CONNECT site.jfox-mock.test:443 HTTP/1.1\r\nHost: site.jfox-mock.test:443\r\n\r\n');
      await reset(own.mock.routerPort, 'CONNECT site.jfox');
      await reset(own.mock.tlsPort, 'not a TLS hello');
      await reset(own.mock.controlPort, 'GET /health HTTP/1.1\r\nHost: x\r\n');
      // A client that gives up in the middle of the TLS handshake (it does not trust the CA).
      await assert.rejects(directTls(own.mock.tlsPort, 'site.jfox-mock.test'));
      // A download that is abandoned half-way.
      await new Promise((resolve, reject) => {
        const proxy = http.request({ host: '127.0.0.1', port: own.mock.routerPort, method: 'CONNECT', path: 'site.jfox-mock.test:443', agent: false });
        proxy.once('connect', (_response, socket) => {
          const stream = tls.connect({ socket, servername: 'site.jfox-mock.test', ca: own.mock.caCertPem }, () => {
            stream.write('GET /big/33mib.bin HTTP/1.1\r\nHost: site.jfox-mock.test\r\n\r\n');
          });
          stream.once('data', () => {
            socket.resetAndDestroy();
            resolve();
          });
          stream.on('error', () => resolve());
        });
        proxy.once('error', reject);
        proxy.end();
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      // The mock still answers on all three listeners.
      assert.equal((await own.client.get(`${SITE}/api/list`)).status, 200);
      assert.equal((await fetch(`${own.mock.controlUrl}/health`)).status, 200);
      const { entries } = await own.mock.control('GET', '/log?kind=request');
      assert.ok(entries.some((row) => row.path === '/big/33mib.bin' && row.aborted === true), 'the abandoned download is logged as aborted');
    } finally {
      await own.mock.close();
    }
  });

  test('a connection to the undeclared host is possible and is counted as a finding', async () => {
    const own = await startKit();
    try {
      assert.equal((await own.mock.control('GET', '/summary')).undeclaredHostContacts, 0);
      const response = await own.client.get(`${OTHER}/frame`);
      assert.equal(response.status, 200);
      const summary = await own.mock.control('GET', '/summary');
      assert.deepEqual(summary.hosts[HOSTS.other], { connects: 1, tls: 1, requests: 1, upgrades: 0 });
      assert.equal(summary.undeclaredHostContacts, 3);
      const { entries } = await own.mock.control('GET', `/log?host=${HOSTS.other}`);
      assert.ok(entries.every((row) => row.violation === true));
    } finally {
      await own.mock.close();
    }
  });
});

describe('control port', () => {
  const call = (mock, route, { method = 'GET', headers = {}, body } = {}) => fetch(`${mock.controlUrl}${route}`, { method, headers, body });

  test('only GET /health works without the token; a browser-style request gets nothing', async () => {
    assert.equal((await call(kit.mock, '/health')).status, 200);
    for (const route of ['/info', '/state', '/log', '/summary', '/visitors', '/gate-events', '/ca.pem']) {
      assert.equal((await call(kit.mock, route)).status, 403, route);
      assert.equal((await call(kit.mock, route, { headers: { 'x-mock-token': 'wrong' } })).status, 403, route);
      assert.equal((await call(kit.mock, route, { headers: { 'x-mock-token': kit.mock.controlToken, origin: SITE } })).status, 403, route);
    }
    assert.equal((await call(kit.mock, '/reset', { method: 'POST' })).status, 403);
  });

  test('info, CA certificate and state', async () => {
    const info = await kit.mock.control('GET', '/info');
    assert.deepEqual(info.hosts, HOSTS);
    assert.equal(info.repositoryUrl, 'https://repo.jfox-mock.test/index.json');
    assert.equal(info.otherRepositoryUrl, 'https://repo.jfox-mock.test/other/index.json');
    assert.equal(info.caFingerprint256, kit.mock.caFingerprint256);
    assert.match(info.routeD.status, /TODO/);
    assert.equal(await kit.mock.control('GET', '/ca.pem'), kit.mock.caCertPem);
    const { flags } = await kit.mock.control('GET', '/state');
    assert.deepEqual(flags, { challengeEnabled: true, challengeApi: false, ageGateEnabled: true, repoStage: 1, streamTtlSeconds: 60, keyTtlSeconds: 60, undeclaredStreams: false, loginPopup: 'none', loginPopupCount: 1, loginPopupHost: 'login' });
  });

  test('state changes are validated; reset restores the defaults and empties the log', async () => {
    const own = await startKit();
    try {
      await assert.rejects(own.mock.control('POST', '/state', { noSuchFlag: 1 }), { status: 400 });
      await assert.rejects(own.mock.control('POST', '/state', { repoStage: 4 }), { status: 400 });
      await assert.rejects(own.mock.control('POST', '/state', { challengeApi: 'yes' }), { status: 400 });
      await assert.rejects(own.mock.control('POST', '/state', { keyTtlSeconds: 0 }), { status: 400 });
      await assert.rejects(own.mock.control('POST', '/visitors/clear', { gate: 'nonsense' }), { status: 400 });
      const changed = await own.mock.control('POST', '/state', { repoStage: 2, challengeEnabled: false });
      assert.equal(changed.flags.repoStage, 2);
      assert.equal(changed.flags.challengeEnabled, false);
      await own.client.get(`${SITE}/api/list`);
      const logged = await own.mock.control('GET', '/log');
      assert.ok(logged.entries.some((row) => row.kind === 'request' && row.path === '/api/list' && row.case === '1-json-list'));
      assert.deepEqual((await own.mock.control('GET', `/log?since=${logged.lastSeq}`)).entries, []);
      const reset = await own.mock.control('POST', '/reset');
      assert.equal(reset.flags.repoStage, 1);
      assert.equal(reset.flags.challengeEnabled, true);
      assert.deepEqual((await own.mock.control('GET', '/log')).entries, []);
    } finally {
      await own.mock.close();
    }
  });

  test('close() stops every listener', async () => {
    const own = await startMockSource();
    const { routerPort, tlsPort, controlUrl } = own;
    await own.close();
    await assert.rejects(rawConnect(routerPort, 'site.jfox-mock.test:443'), { code: 'ECONNREFUSED' });
    await assert.rejects(directTls(tlsPort, 'site.jfox-mock.test'), { code: 'ECONNREFUSED' });
    await assert.rejects(fetch(`${controlUrl}/health`));
  });
});
