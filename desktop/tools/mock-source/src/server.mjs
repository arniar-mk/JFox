// The mock's one TLS listener. It serves every mock host from 127.0.0.1 on a port
// chosen by the system; the host is picked by the Host header, which must agree with
// the TLS server name. Every connection and every request is logged.
import https from 'node:https';
import { DNS_CASES, HOSTS, hostName, labelOf } from './hosts.mjs';
import { createContext } from './http-util.mjs';
import { record } from './state.mjs';
import { createCdnHandler } from './sites/cdn.mjs';
import { createRepoHandler } from './sites/repo.mjs';
import { handleSite } from './sites/site.mjs';
import { handleDnsCase, handleImg, handleLogin, handleOther, handleWidget } from './sites/small-hosts.mjs';

export function createTlsServer({ state, certificates, media, repository }) {
  const cdn = createCdnHandler(media);
  const handlers = {
    site: handleSite,
    cdn,
    cdn2: cdn,
    img: handleImg,
    repo: createRepoHandler(repository, media.dir),
    login: handleLogin,
    widget: handleWidget,
    other: handleOther,
  };
  const sockets = new Set();

  const server = https.createServer({ key: certificates.serverKeyPem, cert: certificates.serverCertPem, minVersion: 'TLSv1.2' });
  server.on('connection', (socket) => {
    sockets.add(socket);
    // A client may reset its connection at any moment; that must not take the mock down.
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('secureConnection', (socket) => {
    socket.on('error', () => {});
    const sni = hostName(socket.servername);
    socket.mockSni = sni;
    record(state, { kind: 'tls', host: sni || null, label: labelOf(sni) ?? null, protocol: socket.getProtocol(), violation: sni === HOSTS.other || undefined });
  });
  server.on('tlsClientError', (error, socket) => {
    // For example a client that does not trust the throw-away CA.
    record(state, { kind: 'tls-error', host: hostName(socket?.servername) || null, error: error.code ?? error.message });
  });

  const handle = async (req, res) => {
    const host = hostName(String(req.headers.host ?? '').replace(/:443$/, ''));
    const label = labelOf(host);
    const entry = { kind: 'request', host, label: label ?? null, method: req.method, path: req.url, status: 0 };
    const started = Date.now();
    res.on('finish', () => {
      entry.status = res.statusCode;
      entry.ms = Date.now() - started;
      entry.headers = req.headers;
      record(state, entry);
    });
    res.on('close', () => {
      if (!res.writableFinished) record(state, { ...entry, status: res.statusCode, aborted: true, headers: req.headers });
    });
    const context = createContext(req, res, { state, host, label, entry });
    try {
      if (req.socket.mockSni !== host || (!label && !(host in DNS_CASES))) {
        entry.case = 'misdirected';
        context.json(421, { error: 'misdirected-request', host, sni: req.socket.mockSni ?? null });
        return;
      }
      const handled = label ? await handlers[label](context) : await handleDnsCase(context);
      if (!handled && !res.headersSent) context.json(404, { error: 'not-found', host, path: context.path });
    } catch (error) {
      entry.error = String(error?.message ?? error);
      if (error?.received) entry.bodyBytes = error.received;
      if (!res.headersSent) context.json(error?.statusCode ?? 500, { error: error?.statusCode === 413 ? 'body-too-large' : 'mock-error' });
      else res.destroy();
    }
  };
  server.on('request', (req, res) => void handle(req, res));
  // The mock has no WebSocket endpoint. An upgrade is logged (case 6) and dropped.
  server.on('upgrade', (req, socket) => {
    const host = hostName(String(req.headers.host ?? '').replace(/:443$/, ''));
    record(state, { kind: 'upgrade', host, label: labelOf(host) ?? null, path: req.url, violation: host === HOSTS.other || undefined, headers: req.headers });
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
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
