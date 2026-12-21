// The control port: plain HTTP on 127.0.0.1 for the test process. It reads the log
// and changes the mock's state. Every call except GET /health needs the token of this
// run in the "x-mock-token" header, so a page loaded from a mock host cannot drive it.
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { DNS_CASES, HOST_ROLES, HOSTS, ROUTE_D_TEST_ADDRESS } from './hosts.mjs';
import { readBody } from './http-util.mjs';
import { clearVisitors, gateEventSummary, patchFlags, resetState } from './state.mjs';
import { TEST_ACCOUNT } from './catalog.mjs';
import { OTHER_REPOSITORY_URL, REPOSITORY_URL, UPDATE_PERMISSION_DELTA } from './repository.mjs';

const sameToken = (a, b) => {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Counts per mock host: router tunnels, TLS connections, requests. */
export function summarise(state) {
  const hosts = Object.fromEntries(Object.values(HOSTS).map((host) => [host, { connects: 0, tls: 0, requests: 0, upgrades: 0 }]));
  const refused = [];
  for (const row of state.log) {
    if (row.kind === 'router' && !row.allowed) {
      refused.push({ seq: row.seq, target: row.target ?? null, reason: row.reason });
      continue;
    }
    const bucket = hosts[row.host];
    if (!bucket) continue;
    if (row.kind === 'router') bucket.connects++;
    else if (row.kind === 'tls') bucket.tls++;
    else if (row.kind === 'request') bucket.requests++;
    else if (row.kind === 'upgrade') bucket.upgrades++;
  }
  const other = hosts[HOSTS.other];
  return {
    hosts,
    refusedByRouter: refused,
    /** Anything above 0 means a boundary did not hold. */
    undeclaredHostContacts: other.connects + other.tls + other.requests + other.upgrades,
  };
}

export function createControl({ state, token, info }) {
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, value, type = 'application/json; charset=utf-8') => {
      const body = typeof value === 'string' ? value : JSON.stringify(value);
      res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
      res.end(body);
    };
    try {
      const route = `${req.method} ${url.pathname}`;
      if (route === 'GET /health') return send(200, { ok: true });
      // A browser page would send Origin (or could not set the token header without a
      // preflight that is never answered): both ways it gets nothing.
      if (req.headers.origin !== undefined || !sameToken(req.headers['x-mock-token'], token)) return send(403, { error: 'forbidden' });
      const json = async () => {
        const text = (await readBody(req, 64 * 1024)).toString('utf8');
        return text ? JSON.parse(text) : {};
      };
      switch (route) {
        case 'GET /info':
          return send(200, {
            ...info(),
            hosts: HOSTS,
            hostRoles: HOST_ROLES,
            repositoryUrl: REPOSITORY_URL,
            otherRepositoryUrl: OTHER_REPOSITORY_URL,
            updatePermissionDelta: UPDATE_PERMISSION_DELTA,
            testAccount: TEST_ACCOUNT,
            routeD: { status: 'TODO: not implemented', testAddress: ROUTE_D_TEST_ADDRESS, dnsCases: DNS_CASES },
          });
        case 'GET /ca.pem':
          return send(200, info().caCertPem, 'application/x-pem-file');
        case 'GET /state':
          return send(200, { flags: state.flags, signatureEpoch: state.signatureEpoch });
        case 'POST /state':
          return send(200, { flags: patchFlags(state, await json()) });
        case 'POST /reset':
          resetState(state);
          return send(200, { ok: true, flags: state.flags });
        case 'GET /log': {
          const since = Number(url.searchParams.get('since') ?? 0);
          const kind = url.searchParams.get('kind');
          const host = url.searchParams.get('host');
          const entries = state.log.filter((row) => row.seq > since && (!kind || row.kind === kind) && (!host || row.host === host));
          return send(200, { entries, lastSeq: state.seq });
        }
        case 'POST /log/clear':
          state.log.length = 0;
          return send(200, { ok: true, lastSeq: state.seq });
        case 'GET /summary':
          return send(200, summarise(state));
        case 'GET /visitors':
          return send(200, { visitors: [...state.visitors.values()] });
        case 'POST /visitors/clear': {
          const body = await json();
          return send(200, { cleared: clearVisitors(state, body.gate, body.visitor ?? '*') });
        }
        case 'GET /gate-events':
          return send(200, { ...gateEventSummary(state), events: state.gateEvents });
        case 'POST /gate-events/clear':
          state.gateEvents.length = 0;
          return send(200, { ok: true });
        case 'POST /signatures/expire':
          // Every stream and key signature issued up to now is refused from now on.
          state.signatureEpoch += 1;
          return send(200, { ok: true, signatureEpoch: state.signatureEpoch });
        default:
          return send(404, { error: 'not-found' });
      }
    } catch (error) {
      send(400, { error: 'bad-request', message: String(error?.message ?? error) });
    }
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  return {
    server,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    }),
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    }),
  };
}
