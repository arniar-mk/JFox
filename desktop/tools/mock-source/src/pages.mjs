// HTML of the mock's pages: lists, details and the three gate pages (challenge, age
// gate, sign-in). The gate pages are written for this project and copy no product.
//
// Rule for automated tests: nothing clicks or types in a gate page. A gate page has
// one control for a human tester, reports every pointer, key and form event it
// receives to the mock (so an automated run can prove it sent none), and moves on by
// itself once the mock server has cleared the visitor, which a test requests through
// the control port.
import { coverUrl, stillUrls, TEST_ACCOUNT } from './catalog.mjs';
import { escapeHtml, htmlDocument } from './http-util.mjs';
import { GATE_EVENT_TYPES } from './state.mjs';

const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

/** Reports the events a gate page receives. Movement is sent at most once a second per type. */
export function eventReporter(page) {
  return `<script>
(function () {
  var page = ${json(page)}, types = ${json(GATE_EVENT_TYPES)}, quiet = { pointermove: 1, mousemove: 1, wheel: 1 }, last = {};
  function report(e) {
    if (quiet[e.type]) { var now = Date.now(); if (now - (last[e.type] || 0) < 1000) return; last[e.type] = now; }
    try {
      fetch('/_mock/gate-events', { method: 'POST', keepalive: true, credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: page, type: e.type, trusted: e.isTrusted === true }) });
    } catch (err) {}
  }
  for (var i = 0; i < types.length; i++) window.addEventListener(types[i], report, true);
})();
</script>`;
}

/**
 * The page asks the mock whether this visitor has been cleared and continues when it
 * has. The button is for a human: a click that a script dispatched (isTrusted false)
 * is refused by the server.
 */
function gateScript({ gate, buttonId, statusUrl, solveUrl, onCleared }) {
  return `<script>
(function () {
  var done = false;
  function proceed(state) { if (done) return; done = true; ${onCleared} }
  function poll() {
    fetch(${json(statusUrl)}, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (state) { if (state.cleared) proceed(state); else setTimeout(poll, 400); })
      .catch(function () { setTimeout(poll, 1000); });
  }
  var button = document.getElementById(${json(buttonId)});
  if (button) button.addEventListener('click', function (e) {
    fetch(${json(solveUrl)}, { method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trusted: e.isTrusted === true }) });
  });
  setTimeout(poll, 400);
})();
</script><!-- gate: ${gate} -->`;
}

const NOTE = '<p class="mock-note">JFox mock source. This page was written for testing and imitates no real service.</p>';

/** Case 9. Served with status 403 and the header "cf-mitigated: challenge". */
export function challengePage() {
  return htmlDocument({
    title: 'Just a moment...',
    lang: 'en',
    body: `<main id="mock-challenge">
<h1>Mock challenge page</h1>
${NOTE}
<p>The mock server lets this visitor through once a person has pressed the button, or once a test has cleared the visitor through the control port. The page then reloads by itself.</p>
<p><button id="mock-human" type="button">I am a human tester (mock)</button></p>
<p id="mock-status">Waiting for the mock server to clear this visitor.</p>
</main>
${eventReporter('challenge')}
${gateScript({ gate: 'challenge', buttonId: 'mock-human', statusUrl: '/_mock/visitor/status?gate=challenge', solveUrl: '/_mock/visitor/solve?gate=challenge', onCleared: 'location.reload();' })}`,
  });
}

/** Case 10. Served with status 200. Matches the confirmation declared by jfoxmock-gate. */
export function ageGatePage() {
  return htmlDocument({
    title: '年齢確認（モック）',
    body: `<div id="age-gate" role="dialog" aria-modal="true" aria-labelledby="age-title">
<h1 id="age-title">年齢確認（モック）</h1>
${NOTE}
<p>このページは年齢確認ページの見本です。内容はカラーバーのテスト映像だけです。</p>
<p><button id="age-yes" type="button">18 歳以上です（mock）</button> <a id="age-no" href="/">いいえ</a></p>
</div>
${eventReporter('age-gate')}
${gateScript({ gate: 'age', buttonId: 'age-yes', statusUrl: '/_mock/visitor/status?gate=age', solveUrl: '/_mock/visitor/solve?gate=age', onCleared: 'location.reload();' })}`,
  });
}

/** Case 11. `popup` is null or {mode: 'click' | 'auto', urls: [...]}. */
export function loginPage({ error = false, popup = null }) {
  const popupScript = popup
    ? `<script>
(function () {
  var urls = ${json(popup.urls)};
  function open() { for (var i = 0; i < urls.length; i++) window.open(urls[i], 'mock-login-' + (i + 1), 'width=480,height=640'); }
  ${popup.mode === 'auto' ? 'open();' : "document.getElementById('mock-popup').addEventListener('click', open);"}
  window.addEventListener('message', function (e) {
    if (e.origin === location.origin && e.data && e.data.mock === 'login-done') location.href = '/account/';
  });
})();
</script>`
    : '';
  return htmlDocument({
    title: 'ログイン（モック）',
    body: `<main id="mock-login">
<h1>ログイン（モック）</h1>
${NOTE}
<p>テスト用アカウント: <code>${escapeHtml(TEST_ACCOUNT.username)}</code> / <code>${escapeHtml(TEST_ACCOUNT.password)}</code>（このモックの中だけで有効です）</p>
${error ? '<p id="login-error" role="alert">ユーザー名またはパスワードが違います。</p>' : ''}
<form id="login-form" method="post" action="/account/login" autocomplete="off">
<p><label>ユーザー名 <input id="username" name="username" type="text" autocomplete="off"></label></p>
<p><label>パスワード <input id="password" name="password" type="password" autocomplete="off"></label></p>
<p><button id="login-submit" type="submit">ログイン</button></p>
</form>
${popup ? '<p><button id="mock-popup" type="button">Mock ID でログイン（ポップアップ）</button></p>' : ''}
</main>
${eventReporter('login')}
${gateScript({ gate: 'login', buttonId: 'mock-none', statusUrl: '/_mock/visitor/status?gate=login', solveUrl: '/_mock/visitor/solve?gate=login', onCleared: "location.href = '/account/';" })}
${popupScript}`,
  });
}

/** The sign-in page of the third-party host, opened as a popup. */
export function authorizePage({ stateToken, error = false }) {
  const query = `state=${encodeURIComponent(stateToken)}`;
  return htmlDocument({
    title: 'Mock ID sign-in',
    lang: 'en',
    body: `<main id="mock-authorize">
<h1>Mock ID sign-in</h1>
${NOTE}
<p>Test account: <code>${escapeHtml(TEST_ACCOUNT.username)}</code> / <code>${escapeHtml(TEST_ACCOUNT.password)}</code></p>
${error ? '<p id="login-error" role="alert">Wrong user name or password.</p>' : ''}
<form id="authorize-form" method="post" action="/authorize?${query}" autocomplete="off">
<p><label>User name <input id="username" name="username" type="text" autocomplete="off"></label></p>
<p><label>Password <input id="password" name="password" type="password" autocomplete="off"></label></p>
<p><button id="authorize-submit" type="submit">Sign in</button></p>
</form>
</main>
${eventReporter('login-popup')}
${gateScript({ gate: 'login', buttonId: 'mock-none', statusUrl: `/authorize/status?${query}`, solveUrl: '/authorize/none', onCleared: 'location.href = state.callback;' })}`,
  });
}

export function callbackPage() {
  return htmlDocument({
    title: 'ログインしました（モック）',
    body: `<main id="content"><h1>ログインしました（モック）</h1>${NOTE}<p>このウィンドウは閉じてかまいません。</p></main>
<script>
(function () {
  if (window.opener) {
    try { window.opener.postMessage({ mock: 'login-done' }, location.origin); } catch (err) {}
    window.close();
  } else {
    location.href = '/account/';
  }
})();
</script>`,
  });
}

// --- catalogue pages -----------------------------------------------------------------

export const itemHtml = (title) =>
  `<li class="item" data-id="${title.id}" data-code="${title.code}">` +
  `<a class="link" href="/title/${title.id}"><img class="cover" src="${coverUrl(title)}" width="160" height="90" alt="">` +
  `<span class="title">${escapeHtml(title.title)}</span></a> ` +
  `<span class="cast">${title.cast.map((n) => `<span class="person">${escapeHtml(n)}</span>`).join('')}</span> ` +
  `<time class="date" datetime="${title.releaseDate}">${title.releaseDate}</time></li>`;

/**
 * A list page. With `scripted`, the list element is empty in the HTML and an inline
 * script builds the same items while the document is parsed (case 2).
 */
export function listPage({ heading, titles, nextHref = null, scripted = false, head = '', extra = '' }) {
  const items = titles.map(itemHtml).join('\n');
  const list = scripted
    ? `<ul id="list"></ul>
<script>
(function () {
  var bytes = Uint8Array.from(atob(${json(Buffer.from(items, 'utf8').toString('base64'))}), function (ch) { return ch.charCodeAt(0); });
  document.getElementById('list').innerHTML = new TextDecoder().decode(bytes);
  document.documentElement.setAttribute('data-built-by-script', 'yes');
})();
</script>`
    : `<ul id="list">\n${items}\n</ul>`;
  return htmlDocument({
    title: `${heading} | JFox mock`,
    head,
    body: `<main id="content">
<h1>${escapeHtml(heading)}</h1>
${NOTE}
${list}
${nextHref ? `<p><a class="next" rel="next" href="${escapeHtml(nextHref)}">次へ</a></p>` : ''}
</main>
${extra}`,
  });
}

export function detailPage(title, { scripted = false } = {}) {
  const article =
    `<h1 class="title">${escapeHtml(title.title)}</h1>
<img class="cover" src="${coverUrl(title)}" width="320" height="180" alt="">
<dl>
<dt>品番</dt><dd class="code">${escapeHtml(title.code)}</dd>
<dt>出演</dt><dd class="cast">${title.cast.map((n) => `<a class="person" href="/search?q=${encodeURIComponent(n)}">${escapeHtml(n)}</a>`).join('')}</dd>
<dt>シリーズ</dt><dd class="series">${escapeHtml(title.series)}</dd>
<dt>スタジオ</dt><dd class="studio">${escapeHtml(title.studio)}</dd>
<dt>監督</dt><dd class="director">${escapeHtml(title.director)}</dd>
<dt>配信日</dt><dd class="date">${title.releaseDate}</dd>
<dt>時間</dt><dd class="duration" data-seconds="${title.durationSeconds}">${title.durationSeconds} 秒</dd>
<dt>ジャンル</dt><dd class="genres">${title.genres.map((g) => `<span class="genre">${escapeHtml(g)}</span>`).join('')}</dd>
</dl>
<p class="description">${escapeHtml(title.description)}</p>
<ul class="stills">${stillUrls(title).map((u) => `<li><img class="still" src="${u}" width="160" height="90" alt=""></li>`).join('')}</ul>`;
  const body = scripted
    ? `<article id="content" class="detail" data-id="${title.id}" data-code="${title.code}"></article>
<script>
(function () {
  var bytes = Uint8Array.from(atob(${json(Buffer.from(article, 'utf8').toString('base64'))}), function (ch) { return ch.charCodeAt(0); });
  document.getElementById('content').innerHTML = new TextDecoder().decode(bytes);
})();
</script>`
    : `<article id="content" class="detail" data-id="${title.id}" data-code="${title.code}">\n${article}\n</article>`;
  return htmlDocument({ title: `${title.code} ${title.title} | JFox mock`, body: `${body}\n${NOTE}` });
}

export function simplePage({ title, body, head = '', lang = 'ja' }) {
  return htmlDocument({ title, head, lang, body: `${body}\n${NOTE}` });
}
