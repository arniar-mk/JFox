'use strict';

// A tiny local page server for testing the owner probe, and a tiny forward proxy in front of it.
// Everything here is fictional and harmless: plain pages written for this test, served on
// 127.0.0.1. Two made-up host names under the reserved .test domain stand for "a widget host"
// and "a site reached through a proxy"; they exist only inside the test.
//
// Run it by hand for a look:   node test/e2e/page-server.js

const http = require('node:http');

const WIDGET_HOST = 'widget.jfox-probe.test';
const PROXIED_HOST = 'proxied.jfox-probe.test';

function html(title, body = '', head = '') {
  return (
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>${head}</head>` +
    `<body style="font:16px system-ui;margin:40px;line-height:1.6"><h1>${title}</h1>${body}` +
    '<p style="color:#777">JFox 站点探测的本地测试页，内容为虚构。</p></body></html>'
  );
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

/** @returns {Promise<{port: number, origin: string, log: object[], hits: (path: string) => object[], close: () => Promise<void>}>} */
async function startPageServer() {
  const log = [];
  let port = 0;

  const routes = {
    '/normal': () => ({
      body: html('普通页面', '<p>这是一张普通页面。</p><p><a href="/normal?from=link">页面内的链接</a></p>'),
    }),

    // Reloads itself once per key, without any input. ?k= names the key, ?d= the delay in ms.
    '/reload-once': (url) => {
      const key = JSON.stringify(`jfox-reload-${url.searchParams.get('k') ?? '0'}`);
      const delay = Number(url.searchParams.get('d') ?? 300);
      return {
        body: html(
          '自行重新载入一次的页面',
          '<p id="s"></p>',
          `<script>if(!sessionStorage.getItem(${key})){sessionStorage.setItem(${key},'1');setTimeout(function(){location.reload()},${delay});}</script>`,
        ),
      };
    },

    '/replace': () => ({
      body: html('自行跳到别处的页面', '', "<script>setTimeout(function(){location.replace('/normal?from=replace')},300)</script>"),
    }),

    '/meta-refresh': () => ({
      body: html('用 meta 自行跳转的页面', '', '<meta http-equiv="refresh" content="1;url=/normal?from=meta">'),
    }),

    // Plan mock case 13: an unrecognised interstitial. 503, sets a cookie by script, reloads.
    '/interstitial': (_url, request) => {
      if (/(?:^|;\s*)jfox_pass=1/.test(request.headers.cookie ?? '')) {
        return { body: html('中间页之后的页面', '<p>已带着 Cookie 回来。</p>') };
      }
      return {
        status: 503,
        body: html('请稍等的中间页（虚构）', '', "<script>document.cookie='jfox_pass=1; path=/';setTimeout(function(){location.reload()},500)</script>"),
      };
    },

    // Plan mock case 15: a page that loads a script and a frame from the (fictional) widget host.
    '/with-widget': () => ({
      body: html(
        '带验证组件的页面（虚构）',
        `<script src="http://${WIDGET_HOST}:${port}/widget.js"></script>` +
          `<iframe src="http://${WIDGET_HOST}:${port}/frame" width="300" height="80" title="widget"></iframe>`,
      ),
    }),
    '/widget.js': () => ({ type: 'text/javascript; charset=utf-8', body: 'window.__jfoxProbeTestWidget = true;\n' }),
    '/frame': () => ({ body: html('虚构的验证组件', '<p>仅用于测试，没有任何功能。</p>') }),

    '/forbidden': () => ({ status: 403, body: html('403 拒绝访问（虚构）') }),

    // Plan mock case 9: shaped for upstream's detector (source-host/src/challenge.ts), nothing more.
    '/recognised': () => ({
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
      body: '<!doctype html><html><head><meta charset="utf-8"><title>Just a moment...</title></head><body><p>虚构的测试页：只为触发上游检测器的响应头和标题规则。</p></body></html>',
    }),
    '/title-only': () => ({
      status: 403,
      body: '<!doctype html><html><head><meta charset="utf-8"><title>Just a moment...</title></head><body><p>虚构的测试页：只有标题符合规则。</p></body></html>',
    }),

    '/cookie': (_url, request) => ({
      headers: { 'set-cookie': 'jfox_test=1; Path=/' },
      body: html('Cookie 测试页', `<p>这次请求带来的 Cookie：${request.headers.cookie ? '有' : '无'}</p>`),
    }),

    '/redirect': () => ({ status: 302, headers: { location: '/normal?from=redirect' }, body: '' }),

    '/hash': () => ({
      body: html('只改变地址片段的页面', '', "<script>setTimeout(function(){location.hash='a';history.pushState({},'','/hash?pushed=1')},200)</script>"),
    }),

    '/slow': () => ({ delay: 2500, body: html('很慢的页面') }),

    '/opens-window': () => ({
      body: html('自行打开新窗口的页面', '', "<script>window.open('/normal?from=window')</script>"),
    }),

    '/permission': () => ({
      body: html(
        '请求权限的页面',
        '<p id="s"></p>',
        '<script>' +
          "Notification.requestPermission().then(function(p){return fetch('/report?notification='+p)});" +
          "navigator.permissions.query({name:'geolocation'}).then(function(s){return fetch('/report?geolocation='+s.state)});" +
          '</script>',
      ),
    }),
    // Tells the server which user agent the page's own script sees.
    '/whoami': () => ({
      body: html('报告浏览器标识的页面', '', "<script>fetch('/report?seen=' + encodeURIComponent(navigator.userAgent))</script>"),
    }),
    '/report': () => ({ status: 204, body: '' }),
    '/favicon.ico': () => ({ status: 204, body: '' }),
  };

  const server = http.createServer((request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const entry = {
      host: request.headers.host,
      method: request.method,
      path: url.pathname,
      query: url.search,
      userAgent: request.headers['user-agent'] ?? '',
      cookie: request.headers.cookie ?? '',
      status: 0,
    };
    if (url.pathname !== '/favicon.ico') log.push(entry);
    const route = routes[url.pathname];
    const answer = route ? route(url, request) : { status: 404, body: html('404（虚构）') };
    const send = () => {
      entry.status = answer.status ?? 200;
      response.writeHead(entry.status, {
        'content-type': answer.type ?? 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        ...answer.headers,
      });
      response.end(answer.body);
    };
    if (answer.delay) setTimeout(send, answer.delay);
    else send();
  });

  port = await listen(server);
  return {
    port,
    origin: `http://127.0.0.1:${port}`,
    log,
    hits: (path) => log.filter((entry) => entry.path === path),
    close: () => closeServer(server),
  };
}

/**
 * A forward proxy that passes plain-HTTP requests for *.jfox-probe.test to the page server and
 * refuses everything else. Its log shows what was asked of it.
 */
async function startForwardProxy(pagePort) {
  const log = [];
  const server = http.createServer((request, response) => {
    let target;
    try {
      target = new URL(request.url);
    } catch {
      response.writeHead(400).end();
      return;
    }
    const allowed = target.hostname.endsWith('.jfox-probe.test');
    log.push({ kind: 'request', host: target.hostname, path: target.pathname, allowed });
    if (!allowed) {
      response.writeHead(502).end();
      return;
    }
    const upstream = http.request(
      { host: '127.0.0.1', port: pagePort, method: request.method, path: target.pathname + target.search, headers: request.headers },
      (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end());
    request.pipe(upstream);
  });
  server.on('connect', (request, socket) => {
    log.push({ kind: 'connect', host: request.url, allowed: false });
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  const port = await listen(server);
  return { port, address: `127.0.0.1:${port}`, log, close: () => closeServer(server) };
}

/** A port on which nothing listens, for the "connection refused" case. */
async function closedPort() {
  const server = http.createServer();
  const port = await listen(server);
  await closeServer(server);
  return port;
}

module.exports = { startPageServer, startForwardProxy, closedPort, WIDGET_HOST, PROXIED_HOST };

if (require.main === module) {
  startPageServer().then((pages) => {
    console.log('本地测试页（按 Ctrl+C 结束）：');
    for (const path of ['/normal', '/reload-once', '/replace', '/meta-refresh', '/interstitial', '/forbidden', '/recognised', '/redirect', '/cookie', '/permission']) {
      console.log(`  ${pages.origin}${path}`);
    }
    console.log('  /with-widget 需要把虚构的组件主机名指到本机，只在自动测试里可用。');
  });
}
