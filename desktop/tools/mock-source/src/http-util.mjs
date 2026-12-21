// Small HTTP helpers shared by the mock's hosts. Standard library only.
import { createHash } from 'node:crypto';
import fs from 'node:fs';

export const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

export function parseCookies(header) {
  const cookies = {};
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    if (name && !(name in cookies)) cookies[name] = part.slice(at + 1).trim();
  }
  return cookies;
}

export function cookieHeader(name, value, { httpOnly = false, maxAge, sameSite = 'Lax', path = '/', domain } = {}) {
  return [
    `${name}=${value}`,
    `Path=${path}`,
    'Secure',
    ...(httpOnly ? ['HttpOnly'] : []),
    ...(maxAge !== undefined ? [`Max-Age=${maxAge}`] : []),
    ...(domain ? [`Domain=${domain}`] : []),
    `SameSite=${sameSite}`,
  ].join('; ');
}

export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Past the limit the rest is read and dropped, so that the answer (413) still
      // reaches the client instead of a reset connection.
      if (size <= limit) chunks.push(chunk);
      else chunks.length = 0;
    });
    req.on('end', () => {
      if (size > limit) reject(Object.assign(new Error('body too large'), { statusCode: 413, received: size }));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

/**
 * A complete HTML document. Upstream's completion check refuses documents shorter
 * than 200 characters, so short pages are padded with a comment.
 */
export function htmlDocument({ title, head = '', body, lang = 'ja' }) {
  let html =
    `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>${escapeHtml(title)}</title>\n${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
  if (html.length < 400) html += `<!-- ${'JFox mock source page. '.repeat(10)}-->\n`;
  return html;
}

/** Wraps one request: parsed URL, cookies, response helpers that record what was sent. */
export function createContext(req, res, { state, host, label, entry }) {
  const url = new URL(req.url, `https://${host}`);
  const setCookies = [];
  const context = {
    req,
    res,
    state,
    host,
    label,
    url,
    method: req.method === 'HEAD' ? 'GET' : req.method,
    head: req.method === 'HEAD',
    path: url.pathname,
    query: url.searchParams,
    cookies: parseCookies(req.headers.cookie),
    userAgent: String(req.headers['user-agent'] ?? ''),
    /** Tags the log entry with the case this request belongs to. */
    mark(caseLabel, extra) {
      entry.case = caseLabel;
      if (extra) Object.assign(entry, extra);
    },
    setCookie(name, value, options) {
      setCookies.push(cookieHeader(name, value, options));
    },
    send(status, headers, body) {
      const bytes = body === undefined || body === null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
      const out = { 'cache-control': 'no-store', ...headers, 'content-length': String(bytes.length) };
      if (setCookies.length) out['set-cookie'] = setCookies;
      res.writeHead(status, out);
      res.end(context.head ? undefined : bytes);
    },
    json(status, value, headers = {}) {
      context.send(status, { 'content-type': 'application/json; charset=utf-8', ...headers }, JSON.stringify(value));
    },
    html(status, html, headers = {}) {
      context.send(status, { 'content-type': 'text/html; charset=utf-8', ...headers }, html);
    },
    text(status, text, headers = {}) {
      context.send(status, { 'content-type': 'text/plain; charset=utf-8', ...headers }, text);
    },
    redirect(status, location) {
      context.send(status, { location, 'content-type': 'text/plain; charset=utf-8' }, `redirect to ${location}\n`);
    },
    body(limit = 1024 * 1024) {
      return readBody(req, limit);
    },
  };
  return context;
}

/** Tiny route table: exact strings or regular expressions on the path. */
export function createRoutes() {
  const routes = [];
  const add = (method, pattern, handler) => routes.push({ method, pattern, handler });
  const dispatch = async (context) => {
    for (const route of routes) {
      if (route.method !== '*' && route.method !== context.method) continue;
      const match = typeof route.pattern === 'string' ? (context.path === route.pattern ? [] : null) : route.pattern.exec(context.path);
      if (!match) continue;
      await route.handler(context, match);
      return true;
    }
    return false;
  };
  return { get: (p, h) => add('GET', p, h), post: (p, h) => add('POST', p, h), any: (p, h) => add('*', p, h), dispatch };
}

/** Serves one file with single-range support (what a video element and Node's client send). */
export function sendFile(context, file, contentType, extraHeaders = {}) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    context.json(404, { error: 'not-found' });
    return;
  }
  const size = stat.size;
  const headers = {
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    etag: `"${createHash('sha256').update(`${file}:${size}:${stat.mtimeMs}`).digest('hex').slice(0, 20)}"`,
    ...extraHeaders,
  };
  const range = context.req.headers.range;
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range !== undefined) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    const from = match?.[1] ?? '';
    const to = match?.[2] ?? '';
    if (!match || (from === '' && to === '')) {
      context.send(416, { ...headers, 'content-range': `bytes */${size}` });
      return;
    }
    if (from === '') {
      start = Math.max(0, size - Number(to));
    } else {
      start = Number(from);
      if (to !== '') end = Math.min(Number(to), size - 1);
    }
    if (start >= size || start > end) {
      context.send(416, { ...headers, 'content-range': `bytes */${size}` });
      return;
    }
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['content-length'] = String(end - start + 1);
  context.res.writeHead(status, headers);
  if (context.head) {
    context.res.end();
    return;
  }
  const stream = fs.createReadStream(file, { start, end });
  stream.on('error', () => context.res.destroy());
  context.res.on('close', () => stream.destroy());
  stream.pipe(context.res);
}

/** Streams `size` bytes of a repeating pattern without holding them in memory. */
export function sendPattern(context, size, contentType = 'application/octet-stream') {
  context.res.writeHead(200, { 'content-type': contentType, 'content-length': String(size), 'cache-control': 'no-store' });
  if (context.head) {
    context.res.end();
    return;
  }
  const block = Buffer.alloc(64 * 1024);
  for (let i = 0; i < block.length; i++) block[i] = (i * 31 + 7) & 0xff;
  let sent = 0;
  let closed = false;
  context.res.on('close', () => {
    closed = true;
  });
  const pump = () => {
    while (!closed && sent < size) {
      const chunk = sent + block.length <= size ? block : block.subarray(0, size - sent);
      sent += chunk.length;
      if (!context.res.write(chunk)) {
        context.res.once('drain', pump);
        return;
      }
    }
    if (!closed) context.res.end();
  };
  pump();
}
