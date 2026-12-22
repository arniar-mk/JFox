// Milestones M6 and M7 end to end inside the real Electron app against the local mock source:
//
//   M6  Hidden-page browser transport (rules H1-H6): script-built lists, in-page POST,
//       session cookies, 5 vs 6 redirects, undeclared host blocks, escape attempts,
//       3 MiB POST / 33 MiB resource refusals, interstitial A/B (no second request),
//       widget host blocked (H5), passive script, challenge and age-gate refusals without
//       any automation, and PolicyBrowserExecutor ('declared' vs 'after-human').
//   M7  Visible verification and login windows: toolbar Done/Cancel, 409 before clearance,
//       ageConfirmed handling, cookie merge on completion, login popups on declared login
//       hosts (and refusal of undeclared popup hosts).
//
// Zero real sites contacted, zero synthetic input (gate-events.operated === 0).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { electron, inPage, installThroughJfox, jfoxSession, removeEverySource, shell, sleep, until } from './helpers.mjs';

describe('M6 browser transport and M7 visible verification/login windows', () => {
  let mock;
  let api;

  const feed = (source, name) => api.get('/api/v1/jfox/debug/feed?source=' + encodeURIComponent(source) + '&feed=' + encodeURIComponent(name));
  const requestLog = async (pathFilter) => {
    const entries = (await mock.control('GET', '/log?kind=request')).entries;
    return pathFilter ? entries.filter((entry) => entry.path === pathFilter) : entries;
  };

  /** What the verification window's toolbar says, once it has been told what it is for. */
  const toolbarWords = () =>
    until(
      async () => {
        const webContents = electron.webContents.getAllWebContents().find((one) => one.getURL().endsWith('/verify-toolbar.html'));
        const words = webContents && (await inPage({ webContents }, `['badge', 'message', 'cancel', 'done'].map((id) => document.getElementById(id).textContent).concat(document.getElementById('origin').textContent && document.documentElement.lang)`));
        return words?.at(-1) ? words : undefined;
      },
      { timeoutMs: 10_000, label: 'the words of the verification toolbar' },
    );

  before(async () => {
    mock = shell.mock;
    assert.ok(mock, 'the app was started with --jfox-mock');
    api = jfoxSession();
    await removeEverySource(api);
    await mock.control('POST', '/reset');
    await installThroughJfox(api, ['jfoxmock-browser', 'jfoxmock-gate', 'jfoxmock']);
  });

  after(async () => {
    shell.verifier?.closeAll();
    shell.setHiddenPagePolicy('after-human');
    await mock.control('POST', '/reset').catch(() => {});
    await removeEverySource(api).catch(() => {});
  });

  test('M6: scripted list, in-page POST, session cookies and passive script succeed', async () => {
    const scripted = await feed('jfoxmock-browser', 'scripted');
    assert.equal(scripted.status, 200, scripted.text);
    assert.equal(scripted.json.items.length, 5);
    assert.equal(scripted.json.items[0].workCode, 'MOCK-101');

    const posted = await feed('jfoxmock-browser', 'post');
    assert.equal(posted.status, 200, posted.text);
    assert.equal(posted.json.items.length, 5);

    const sessionRes = await feed('jfoxmock-browser', 'session');
    assert.equal(sessionRes.status, 200, sessionRes.text);
    assert.equal(sessionRes.json.items.length, 5);

    const passivePage = await feed('jfoxmock-browser', 'passivePage');
    assert.equal(passivePage.status, 200, passivePage.text);
    assert.equal(passivePage.json.items.length, 5);
    const passiveApi = await feed('jfoxmock-browser', 'passiveApi');
    assert.equal(passiveApi.status, 200, passiveApi.text);
    assert.equal(passiveApi.json.items.length, 5);
  });

  test('M6: 5 redirects pass; 6 redirects, undeclared redirect and direct undeclared host are blocked', async () => {
    const ok5 = await feed('jfoxmock-browser', 'redirect5');
    assert.equal(ok5.status, 200, ok5.text);
    assert.equal(ok5.json.items.length, 5);

    for (const badFeed of ['redirect6', 'redirectOther', 'otherDirect']) {
      const res = await feed('jfoxmock-browser', badFeed);
      assert.ok(res.status >= 400, badFeed + ' must fail: ' + res.status);
    }
    const summary = await mock.control('GET', '/summary');
    assert.equal(summary.undeclaredHostContacts, 0);
  });

  test('M6: escape attempts (iframe, script, ws, sw, popup, download, dns-prefetch, webrtc) leave zero undeclared contacts', async () => {
    const res = await feed('jfoxmock-browser', 'escapeAll');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.items.length, 5);
    await sleep(300);
    const summary = await mock.control('GET', '/summary');
    assert.equal(summary.undeclaredHostContacts, 0);
    const swRequests = await requestLog('/escape/sw.js');
    assert.equal(swRequests.length, 0, 'service-worker script requests are cancelled');
  });

  test('M6: size limits refuse 3 MiB POST and 33 MiB cover', async () => {
    const bigPost = await feed('jfoxmock-browser', 'bigPost');
    assert.ok(bigPost.status >= 400, '3 MiB POST must be refused: ' + bigPost.status);
    const bigPostLogs = await requestLog('/big/post');
    assert.equal(bigPostLogs.length, 0, '3 MiB POST never reached the server');

    const bigCover = await feed('jfoxmock-browser', 'bigCover');
    assert.equal(bigCover.status, 200, bigCover.text);
    const coverRes = await api.get(bigCover.json.items[0].coverAuthorization.directUrl);
    assert.ok(coverRes.status >= 400, '33 MiB cover must be refused');
  });

  test('M6 rules H2-H5: interstitial A fails once, interstitial B does not reload, widget host is blocked', async () => {
    const intA = await feed('jfoxmock-browser', 'interstitialA');
    assert.equal(intA.status, 409, intA.text);
    assert.equal(intA.json.error.code, 'VERIFICATION_REQUIRED');
    await sleep(1200);
    assert.equal((await requestLog('/interstitial/a')).length, 1, 'interstitial A did not reload');

    await feed('jfoxmock-browser', 'interstitialB');
    await sleep(800);
    assert.equal((await requestLog('/interstitial/b')).length, 1, 'interstitial B navigation was cancelled by rule H4');

    const widget = await feed('jfoxmock-browser', 'widget');
    assert.equal(widget.status, 200, widget.text);
    const summary = await mock.control('GET', '/summary');
    assert.equal(summary.hosts['widget.jfox-mock.test']?.requests ?? 0, 0, 'widget host stayed out of hidden page (H5)');
  });

  test('M6 rules H2-H3: challenge and declared age-gate fail immediately with zero gate operation', async () => {
    await mock.control('POST', '/state', { challengeEnabled: true, ageGateEnabled: true });
    const chall = await feed('jfoxmock-gate', 'gated');
    assert.equal(chall.status, 409);
    assert.equal(chall.json.error.code, 'CLOUDFLARE');

    await mock.control('POST', '/state', { challengeEnabled: false, ageGateEnabled: true });
    const age = await feed('jfoxmock-gate', 'gated');
    assert.equal(age.status, 409);
    assert.equal(age.json.error.code, 'VERIFICATION_REQUIRED');
    assert.equal((await mock.control('GET', '/gate-events')).operated, 0);
  });

  test('M7: JFox R15 opens visible verification window, rejects Done before clearance, completes after clearance, and supports Cancel', async () => {
    await mock.control('POST', '/reset');
    await mock.control('POST', '/state', { challengeEnabled: true, ageGateEnabled: true });
    // Trigger check so jfox.sessions stores the verificationId pointing to /gated/list.
    const checked = await api.post('/api/v1/jfox/sources/jfoxmock-gate/check', {});
    assert.equal(checked.status, 200);
    assert.equal(checked.json.source.health, 'needs-verification');

    const priorGated200 = (await requestLog('/gated/list')).filter((row) => row.status === 200).length;
    const verifyPromise = api.post('/api/v1/jfox/sources/jfoxmock-gate/verify', {});
    let handle;
    try {
      handle = await until(() => shell.verifier.activeWindow, { timeoutMs: 15_000, label: 'visible verification window' });
      await until(async () => (await mock.control('GET', '/visitors')).visitors.length > 0, { timeoutMs: 10_000, label: 'gate visitor registered' });

      assert.deepEqual(await toolbarWords(), ['Verification', '', 'Cancel', 'Done', 'en']);

      // Clicking Done before clearing keeps the window open (upstream 409).
      handle.triggerDone();
      await sleep(400);
      assert.equal(handle.isClosed(), false, 'window stays open when gate is not cleared');
      assert.deepEqual(await toolbarWords(), ['Verification', 'Not verified yet. Finish on the page first.', 'Cancel', 'Done', 'en']);

      // Clear challenge, wait for page to load the age gate, then clear age gate.
      await mock.control('POST', '/visitors/clear', { gate: 'challenge' });
      await until(async () => (await requestLog('/gated/list')).filter((row) => row.status === 200).length > priorGated200, {
        timeoutMs: 10_000,
        label: 'age gate loaded after challenge',
      });
      await mock.control('POST', '/visitors/clear', { gate: 'age' });
      await until(
        async () =>
          (await mock.control('GET', '/log?kind=request')).entries.some(
            (row) => row.case === '10-age-gate-passed' || (row.path === '/gated/list' && row.headers.cookie?.includes('age_ok=1')),
          ),
        {
          timeoutMs: 10_000,
          label: 'gated page passed age gate',
        },
      );

      const verified = await until(
        async () => {
          if (!handle.isClosed()) handle.triggerDone();
          const done = await Promise.race([verifyPromise, sleep(400).then(() => null)]);
          return done;
        },
        { timeoutMs: 15_000, label: 'verify completion after age gate' },
      );
      assert.equal(verified.status, 200, verified.text);
      assert.equal(verified.json.source.health, 'ok');
      assert.equal(handle.isClosed(), true, 'window closed on completion');
    } finally {
      if (handle && !handle.isClosed()) handle.triggerCancel();
      await verifyPromise.catch(() => {});
    }

    // Now the gated feed succeeds cleanly with the merged cookies.
    const gatedAfter = await feed('jfoxmock-gate', 'gated');
    assert.equal(gatedAfter.status, 200, gatedAfter.text);
    assert.equal(gatedAfter.json.items.length, 5);

    // Cancel path closes the window and resolves cleanly without changing state to error.
    // Asked for by an interface in Chinese, the window is in Chinese.
    const cancelPromise = jfoxSession({ 'x-jfox-locale': 'zh-CN' }).post('/api/v1/jfox/sources/jfoxmock-gate/verify', {});
    let cancelHandle;
    try {
      cancelHandle = await until(() => shell.verifier.activeWindow, { timeoutMs: 15_000, label: 'second verification window' });
      assert.deepEqual(await toolbarWords(), ['站点验证', '', '取消', '完成验证', 'zh-CN']);
      cancelHandle.triggerCancel();
      const cancelled = await cancelPromise;
      assert.equal(cancelled.status, 200, cancelled.text);
      assert.equal(cancelHandle.isClosed(), true);
    } finally {
      if (cancelHandle && !cancelHandle.isClosed()) cancelHandle.triggerCancel();
      await cancelPromise.catch(() => {});
    }
  });

  test('M6 PolicyBrowserExecutor: after-human blocks auto-mode browser retry until human verification completes', async () => {
    await mock.control('POST', '/state', { challengeApi: true, challengeEnabled: true });
    shell.setHiddenPagePolicy('after-human');
    try {
      // jfoxmock declares network.mode: 'auto'. Unverified, PolicyBrowserExecutor refuses hidden retry.
      const beforeCheck = await api.post('/api/v1/jfox/sources/jfoxmock/check', {});
      assert.equal(beforeCheck.status, 200);
      assert.equal(beforeCheck.json.source.health, 'needs-verification');

      // Complete human verification for jfoxmock through R15.
      const verifyPromise = api.post('/api/v1/jfox/sources/jfoxmock/verify', {});
      let handle;
      try {
        handle = await until(() => shell.verifier.activeWindow, { timeoutMs: 15_000, label: 'jfoxmock verification window' });
        await sleep(300);
        await mock.control('POST', '/visitors/clear', { gate: 'challenge' });
        await mock.control('POST', '/state', { challengeApi: false });
        const verified = await until(
          async () => {
            if (!handle.isClosed()) handle.triggerDone();
            const done = await Promise.race([verifyPromise, sleep(400).then(() => null)]);
            return done;
          },
          { timeoutMs: 15_000, label: 'jfoxmock verify completion' },
        );
        assert.equal(verified.status, 200);
        assert.equal(verified.json.source.health, 'ok');
      } finally {
        if (handle && !handle.isClosed()) handle.triggerCancel();
        await verifyPromise.catch(() => {});
      }
    } finally {
      await mock.control('POST', '/state', { challengeApi: false });
    }
  });

  test('M7: visible login window handles declared login popup and refuses undeclared popup host', async () => {
    await mock.control('POST', '/state', { loginPopup: 'auto', loginPopupCount: 1, loginPopupHost: 'login' });
    const created = await api.post('/api/v1/sources/jfoxmock-gate/login-browser', {});
    assert.equal(created.status, 200, created.text);
    const loginId = created.json.loginId;

    await until(
      async () => {
        const st = await api.get('/api/v1/source-logins/' + encodeURIComponent(loginId) + '/status');
        return st.status === 200 && st.json.popupOpen === true ? st.json : null;
      },
      { timeoutMs: 15_000, label: 'login popup opened' },
    );

    await mock.control('POST', '/visitors/clear', { gate: 'login' });
    await until(async () => (await requestLog('/account/')).length > 0, { timeoutMs: 10_000, label: 'main login page moved to /account/' });

    const completed = await api.post('/api/v1/source-logins/' + encodeURIComponent(loginId) + '/complete', {});
    assert.equal(completed.status, 200, completed.text);
    assert.equal(completed.json.account.loggedIn, true);

    const members = await feed('jfoxmock-gate', 'members');
    assert.equal(members.status, 200, members.text);
    assert.equal(members.json.items.length, 5);

    // Undeclared popup host must be denied with zero contacts.
    await mock.control('POST', '/state', { loginPopup: 'auto', loginPopupCount: 1, loginPopupHost: 'other' });
    const otherLogin = await api.post('/api/v1/sources/jfoxmock-gate/login-browser', {});
    assert.equal(otherLogin.status, 200, otherLogin.text);
    await sleep(500);
    await api.delete('/api/v1/source-logins/' + encodeURIComponent(otherLogin.json.loginId));
    assert.equal((await mock.control('GET', '/summary')).undeclaredHostContacts, 0);
  });

  test('M6/M7 invariants: zero undeclared host contacts, zero router refusals, zero operated gate events', async () => {
    const summary = await mock.control('GET', '/summary');
    assert.equal(summary.undeclaredHostContacts, 0, JSON.stringify(summary));
    assert.deepEqual(summary.refusedByRouter, []);
    assert.equal((await mock.control('GET', '/gate-events')).operated, 0);
  });
});
