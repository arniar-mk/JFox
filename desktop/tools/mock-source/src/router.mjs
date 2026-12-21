// Route P: a CONNECT proxy on 127.0.0.1 that connects the mock's own host names, port
// 443 only, to the mock's TLS listener, and refuses everything else. It never opens a
// connection to any other address, so nothing that goes through it can leave this
// machine. Its log is the evidence for "there was no connection to X".
//
// The plugin host uses it as its instance proxy:
//   configureHttpProxy('http://127.0.0.1:<port>', { allowLocal: true })
// With a proxy configured the host does not resolve names itself; it asks the proxy
// for "CONNECT name:443" and then runs TLS, with full certificate checks, through the
// tunnel.
import http from 'node:http';
import net from 'node:net';
import { DNS_CASES, HOSTS, hostName, labelOf } from './hosts.mjs';
import { record } from './state.mjs';

const ROUTED = new Set(Object.values(HOSTS));

/** Why a CONNECT target is refused, or null when it is one of the mock's hosts on port 443. */
export function refusalReason(target) {
  const match = /^([^:\s\[\]]+):(\d{1,5})$/.exec(String(target ?? ''));
  if (!match) return 'malformed-target';
  const host = hostName(match[1]);
  if (host in DNS_CASES) return 'route-d-only-name';
  if (!ROUTED.has(host)) return 'not-a-mock-host';
  if (match[2] !== '443') return 'port-not-443';
  return null;
}

export function createRouter({ state, tlsPort }) {
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    // An ordinary proxy request ("GET http://…"): the router only tunnels.
    record(state, { kind: 'router', allowed: false, reason: 'not-connect', method: req.method, target: String(req.url).slice(0, 200) });
    res.writeHead(405, { 'content-type': 'text/plain', connection: 'close' });
    res.end('The JFox mock router only accepts CONNECT to its own hosts.\n');
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    // A client may reset its connection at any moment (for example after a refusal).
    // That must never take the mock down.
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('connect', (req, client, head) => {
    const target = String(req.url);
    const reason = refusalReason(target);
    const host = hostName(target.replace(/:\d+$/, ''));
    if (reason) {
      record(state, { kind: 'router', allowed: false, reason, target: target.slice(0, 200), host });
      client.end('HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nrefused by the JFox mock router\n');
      return;
    }
    record(state, { kind: 'router', allowed: true, target, host, label: labelOf(host), violation: host === HOSTS.other || undefined });
    const upstream = net.connect({ host: '127.0.0.1', port: tlsPort });
    sockets.add(upstream);
    upstream.on('close', () => sockets.delete(upstream));
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    const drop = () => {
      upstream.destroy();
      client.destroy();
    };
    upstream.on('error', drop);
    client.on('error', drop);
    client.on('close', drop);
  });
  server.on('clientError', (error, socket) => {
    record(state, { kind: 'router', allowed: false, reason: 'bad-request', error: error.code ?? error.message });
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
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
