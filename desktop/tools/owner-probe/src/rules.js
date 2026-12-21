'use strict';

// Pure rules of the owner probe. No Electron, no I/O: everything here is unit-tested with plain Node.

/**
 * Hosts that serve human-verification widgets. The list is upstream's CAPTCHA_FRAME_DOMAINS
 * (clients/web/apps/api/src/source-login.ts:43-49 at 5b382d3). The probe only notes that a
 * request went there; it never blocks, delays or changes one.
 *
 * `google.com` is narrowed to the /recaptcha/ path: upstream allows the whole domain as a frame
 * host, but a probe that flagged every request to google.com would report widgets that are not there.
 */
const WIDGET_HOST_RULES = Object.freeze([
  Object.freeze({ host: 'challenges.cloudflare.com' }),
  Object.freeze({ host: 'google.com', pathPrefix: '/recaptcha/' }),
  Object.freeze({ host: 'recaptcha.net' }),
  Object.freeze({ host: 'hcaptcha.com' }),
  Object.freeze({ host: 'newassets.hcaptcha.com' }),
]);

function hostMatches(hostname, ruleHost) {
  return hostname === ruleHost || hostname.endsWith('.' + ruleHost);
}

/**
 * @param {string[]} extraHosts extra widget hosts. Only the test harness passes any (a fictional .test name).
 * @returns {(url: string) => string | null} the widget host a URL belongs to, or null
 */
function makeWidgetMatcher(extraHosts = []) {
  const rules = [
    ...WIDGET_HOST_RULES,
    ...extraHosts.map((host) => ({ host: String(host).toLowerCase() })),
  ];
  return (url) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol)) return null;
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
    for (const rule of rules) {
      if (!hostMatches(hostname, rule.host)) continue;
      if (rule.pathPrefix && !parsed.pathname.startsWith(rule.pathPrefix)) continue;
      return hostname;
    }
    return null;
  };
}

const LOCAL_HOST = /^(?:localhost|[^/]*\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Turns what the owner typed into a URL. It never turns text into a search: anything that is not
 * an http(s) address is refused, so the tool cannot contact a site the owner did not name.
 * @returns {{ok: true, url: string} | {ok: false, reason: 'empty'|'scheme'|'not-a-url'}}
 */
function normaliseAddress(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  if (/\s/.test(raw)) return { ok: false, reason: 'not-a-url' };

  let candidate = raw;
  const explicit = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw);
  if (explicit) {
    if (!/^https?$/i.test(explicit[1])) return { ok: false, reason: 'scheme' };
  } else if (/^(?:about|blob|chrome|data|devtools|file|javascript|mailto|tel|view-source):/i.test(raw)) {
    return { ok: false, reason: 'scheme' };
  } else {
    const hostPart = raw.split(/[/?#]/, 1)[0].replace(/:\d+$/, '');
    candidate = (LOCAL_HOST.test(hostPart) ? 'http://' : 'https://') + raw;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, reason: 'not-a-url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  const hostname = url.hostname;
  const looksLikeHost =
    hostname.includes('.') || LOCAL_HOST.test(hostname) || hostname.startsWith('[');
  if (!hostname || !looksLikeHost) return { ok: false, reason: 'not-a-url' };
  return { ok: true, url: url.href };
}

const PROXY_SCHEMES = new Map([
  ['http', 'http'],
  ['https', 'https'],
  ['socks4', 'socks4'],
  ['socks5', 'socks5'],
  ['socks5h', 'socks5'], // Chromium's socks5 already resolves names at the proxy
]);

/**
 * Parses a proxy address typed by the owner: [scheme://]host:port, scheme one of http, https,
 * socks4, socks5. Credentials are refused (the probe never handles passwords).
 * @returns {{ok: true, rules: string} | {ok: false, reason: 'empty'|'format'|'scheme'|'credentials'|'port'}}
 */
function parseProxy(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  if (/\s/.test(raw)) return { ok: false, reason: 'format' };

  let scheme = 'http';
  let rest = raw;
  const explicit = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(raw);
  if (explicit) {
    const mapped = PROXY_SCHEMES.get(explicit[1].toLowerCase());
    if (!mapped) return { ok: false, reason: 'scheme' };
    scheme = mapped;
    rest = explicit[2];
  }
  rest = rest.replace(/\/$/, '');
  if (rest.includes('@')) return { ok: false, reason: 'credentials' };

  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?):(\d{1,5})$/i.exec(rest);
  if (!match) return { ok: false, reason: 'format' };
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: 'port' };
  if (IPV4.test(match[1]) && match[1].split('.').some((part) => Number(part) > 255)) {
    return { ok: false, reason: 'format' };
  }
  return { ok: true, rules: `${scheme}://${match[1].toLowerCase()}:${port}` };
}

/**
 * The Chrome-format string JFox plans to send on both its Node and Chromium paths
 * (plan, browser transport section 7; upstream's format in browser-worker/src/user-agent.ts):
 * the embedded Chromium version, no Electron token and no application token.
 */
function chromeFormatUserAgent(platform, chromeVersion) {
  const os =
    platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : platform === 'darwin'
        ? 'Macintosh; Intel Mac OS X 10_15_7'
        : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

/**
 * The part of upstream's detector (source-host/src/challenge.ts:14-26, browser branch) that can be
 * evaluated without reading the page: the response header and the document title. The body markers
 * upstream also checks would need a script in the page or a protocol client attached to it, which
 * this tool does not have by design. So `null` means "not recognised by header or title", not
 * "upstream would certainly not recognise it".
 * @returns {'header' | 'title' | null}
 */
function passiveDetectorVerdict({ status, headers = {}, title = '' }) {
  if (status === 401 || status === 402) return null;
  if (String(headers['cf-mitigated'] ?? '').toLowerCase() === 'challenge') return 'header';
  if (/^\s*(?:Just a moment|Attention Required)\b/i.test(String(title))) return 'title';
  return null;
}

// Input that a person performs on purpose. Pointer movement, wheel and scroll gestures do not
// count: a page that leaves while the owner only moved the pointer still left by itself.
const USER_ACTION_TYPES = new Set([
  'mouseDown',
  'contextMenu',
  'rawKeyDown',
  'keyDown',
  'char',
  'touchStart',
  'pointerDown',
  'gestureTapDown',
  'gestureTap',
  'gestureDoubleTap',
  'gestureTwoFingerTap',
  'gestureShortPress',
  'gestureLongPress',
  'gestureLongTap',
]);

function isUserAction(type) {
  return USER_ACTION_TYPES.has(type);
}

module.exports = {
  WIDGET_HOST_RULES,
  makeWidgetMatcher,
  normaliseAddress,
  parseProxy,
  chromeFormatUserAgent,
  passiveDetectorVerdict,
  isUserAction,
};
