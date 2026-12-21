import assert from 'node:assert/strict';
import test from 'node:test';

import rules from '../../src/rules.js';

const { makeWidgetMatcher, normaliseAddress, parseProxy, chromeFormatUserAgent, passiveDetectorVerdict, isUserAction, WIDGET_HOST_RULES } = rules;

test('widget hosts are upstream\'s five and match by host and sub-host', () => {
  assert.deepEqual(
    WIDGET_HOST_RULES.map((rule) => rule.host),
    ['challenges.cloudflare.com', 'google.com', 'recaptcha.net', 'hcaptcha.com', 'newassets.hcaptcha.com'],
  );
  const match = makeWidgetMatcher();
  assert.equal(match('https://challenges.cloudflare.com/turnstile/v0/api.js'), 'challenges.cloudflare.com');
  assert.equal(match('https://js.hcaptcha.com/1/api.js'), 'js.hcaptcha.com');
  assert.equal(match('https://newassets.hcaptcha.com/c/x'), 'newassets.hcaptcha.com');
  assert.equal(match('https://www.recaptcha.net/recaptcha/api.js'), 'www.recaptcha.net');
  assert.equal(match('wss://challenges.cloudflare.com/x'), 'challenges.cloudflare.com');
});

test('google.com counts only for the recaptcha path; look-alike hosts do not count', () => {
  const match = makeWidgetMatcher();
  assert.equal(match('https://www.google.com/recaptcha/api2/anchor'), 'www.google.com');
  assert.equal(match('https://www.google.com/search?q=x'), null);
  assert.equal(match('https://nothcaptcha.com/x'), null);
  assert.equal(match('https://hcaptcha.com.example.test/x'), null);
  assert.equal(match('https://cloudflare.com/'), null);
  assert.equal(match('data:text/plain,challenges.cloudflare.com'), null);
  assert.equal(match('not a url'), null);
});

test('extra widget hosts are honoured (test harness only)', () => {
  const match = makeWidgetMatcher(['widget.jfox-probe.test']);
  assert.equal(match('http://widget.jfox-probe.test:1234/widget.js'), 'widget.jfox-probe.test');
  assert.equal(makeWidgetMatcher()('http://widget.jfox-probe.test:1234/widget.js'), null);
});

test('address: full URLs pass, bare hosts get https, local hosts get http', () => {
  assert.deepEqual(normaliseAddress(' https://example.com/a?b=1 '), { ok: true, url: 'https://example.com/a?b=1' });
  assert.deepEqual(normaliseAddress('example.com'), { ok: true, url: 'https://example.com/' });
  assert.deepEqual(normaliseAddress('example.com:8443/x'), { ok: true, url: 'https://example.com:8443/x' });
  assert.deepEqual(normaliseAddress('localhost:3000/x'), { ok: true, url: 'http://localhost:3000/x' });
  assert.deepEqual(normaliseAddress('127.0.0.1:8080'), { ok: true, url: 'http://127.0.0.1:8080/' });
  assert.deepEqual(normaliseAddress('HTTP://Example.com'), { ok: true, url: 'http://example.com/' });
});

test('address: never a search, never another scheme', () => {
  assert.deepEqual(normaliseAddress(''), { ok: false, reason: 'empty' });
  assert.deepEqual(normaliseAddress('   '), { ok: false, reason: 'empty' });
  assert.deepEqual(normaliseAddress('some words'), { ok: false, reason: 'not-a-url' });
  assert.deepEqual(normaliseAddress('word'), { ok: false, reason: 'not-a-url' });
  assert.deepEqual(normaliseAddress('javascript:alert(1)'), { ok: false, reason: 'scheme' });
  assert.deepEqual(normaliseAddress('file:///etc/hosts'), { ok: false, reason: 'scheme' });
  assert.deepEqual(normaliseAddress('ftp://example.com/'), { ok: false, reason: 'scheme' });
  assert.deepEqual(normaliseAddress('about:blank'), { ok: false, reason: 'scheme' });
  assert.deepEqual(normaliseAddress('data:text/html,x'), { ok: false, reason: 'scheme' });
  assert.deepEqual(normaliseAddress('chrome://gpu'), { ok: false, reason: 'scheme' });
});

test('proxy address', () => {
  assert.deepEqual(parseProxy('127.0.0.1:7890'), { ok: true, rules: 'http://127.0.0.1:7890' });
  assert.deepEqual(parseProxy(' http://Proxy.Local:8080/ '), { ok: true, rules: 'http://proxy.local:8080' });
  assert.deepEqual(parseProxy('socks5://127.0.0.1:1080'), { ok: true, rules: 'socks5://127.0.0.1:1080' });
  assert.deepEqual(parseProxy('socks5h://127.0.0.1:1080'), { ok: true, rules: 'socks5://127.0.0.1:1080' });
  assert.deepEqual(parseProxy('[::1]:8080'), { ok: true, rules: 'http://[::1]:8080' });
  assert.deepEqual(parseProxy(''), { ok: false, reason: 'empty' });
  assert.deepEqual(parseProxy('127.0.0.1'), { ok: false, reason: 'format' });
  assert.deepEqual(parseProxy('127.0.0.1:0'), { ok: false, reason: 'port' });
  assert.deepEqual(parseProxy('127.0.0.1:70000'), { ok: false, reason: 'port' });
  assert.deepEqual(parseProxy('999.0.0.1:80'), { ok: false, reason: 'format' });
  assert.deepEqual(parseProxy('user:secret@127.0.0.1:80'), { ok: false, reason: 'credentials' });
  assert.deepEqual(parseProxy('ftp://127.0.0.1:21'), { ok: false, reason: 'scheme' });
  assert.deepEqual(parseProxy('a b:80'), { ok: false, reason: 'format' });
  assert.deepEqual(parseProxy('host:80;other:81'), { ok: false, reason: 'format' });
});

test('Chrome-format user agent has no Electron or application token', () => {
  const ua = chromeFormatUserAgent('darwin', '156.0.8078.129');
  assert.equal(ua, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36');
  assert.match(chromeFormatUserAgent('win32', '1.2.3.4'), /Windows NT 10\.0; Win64; x64/);
  assert.match(chromeFormatUserAgent('linux', '1.2.3.4'), /X11; Linux x86_64/);
});

test('passive detector: header and title, as far as upstream\'s rule can be checked without the body', () => {
  assert.equal(passiveDetectorVerdict({ status: 403, headers: { 'cf-mitigated': 'challenge' } }), 'header');
  assert.equal(passiveDetectorVerdict({ status: 200, headers: { 'cf-mitigated': 'challenge' } }), 'header');
  assert.equal(passiveDetectorVerdict({ status: 403, title: 'Just a moment...' }), 'title');
  assert.equal(passiveDetectorVerdict({ status: 403, title: ' Attention Required! | x' }), 'title');
  assert.equal(passiveDetectorVerdict({ status: 403, title: 'Forbidden' }), null);
  assert.equal(passiveDetectorVerdict({ status: 503, headers: {}, title: '' }), null);
  // upstream leaves 401 and 402 to the site's own logic
  assert.equal(passiveDetectorVerdict({ status: 401, headers: { 'cf-mitigated': 'challenge' } }), null);
  assert.equal(passiveDetectorVerdict({ status: 402, title: 'Just a moment...' }), null);
});

test('what counts as the owner acting on a page', () => {
  for (const type of ['mouseDown', 'keyDown', 'rawKeyDown', 'char', 'touchStart', 'gestureTap']) assert.equal(isUserAction(type), true, type);
  for (const type of ['mouseMove', 'mouseEnter', 'mouseLeave', 'mouseWheel', 'gestureScrollBegin', 'keyUp', 'mouseUp', undefined]) assert.equal(isUserAction(type), false, String(type));
});
