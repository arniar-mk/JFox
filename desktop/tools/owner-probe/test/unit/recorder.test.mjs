import assert from 'node:assert/strict';
import test from 'node:test';

import recorderModule from '../../src/recorder.js';
import rules from '../../src/rules.js';

const { Recorder, OWNER_NAVIGATION_WINDOW_MS } = recorderModule;

function setup(options = {}) {
  const clock = { t: Date.UTC(2026, 11, 14, 1, 0, 0) };
  let changes = 0;
  const recorder = new Recorder({
    now: () => clock.t,
    isWidgetUrl: rules.makeWidgetMatcher(['widget.jfox-probe.test']),
    onChange: () => { changes += 1; },
    ...options,
  });
  const tab = recorder.tab(1, 'main');
  const tick = (ms) => { clock.t += ms; };
  /** The owner types an address; the page answers and finishes loading. */
  const open = (url, { status = 200, response = 120, load = 300 } = {}) => {
    tab.ownerNavigation('address');
    tab.navigationStarted({ url });
    tick(response);
    tab.mainResponse({ status, headers: {} });
    tab.committed({ url, status });
    tick(load - response);
    tab.finished();
    return recorder.records.at(-1);
  };
  return { recorder, tab, clock, tick, open, changes: () => changes };
}

test('a normal visit: status, times, counter label, nothing flagged', () => {
  const { recorder, open } = setup();
  const record = open('https://site-a.test/');
  assert.equal(recorder.records.length, 1);
  assert.deepEqual(
    { ...record, time: undefined },
    {
      seq: 1, attempt: 1, run: 1, time: undefined, site: '站点 1', hostRecorded: false, page: 'home', window: 'main',
      trigger: 'address', status: 200, error: null, redirects: 0, responseMs: 120, loadMs: 300,
      selfNavBeforeInput: false, selfNavAfterMs: null, ownerInput: false, widgetRequested: false, widgetRequests: 0,
      detector: null, ua: 'electron', network: 'system', outcome: null, note: '',
    },
  );
  assert.equal(record.time, '2026-12-14T01:00:00.000Z');
});

test('host names never enter a record unless the box is ticked', () => {
  const { recorder, open } = setup();
  open('https://www.private-site.test/watch/123?x=1');
  open('https://other.test/');
  open('https://private-site.test/');
  const text = JSON.stringify(recorder.snapshot());
  assert.equal(text.includes('private-site'), false);
  assert.equal(text.includes('other.test'), false);
  assert.equal(text.includes('watch'), false);
  assert.deepEqual(recorder.records.map((r) => r.site), ['站点 1', '站点 2', '站点 1']);
  assert.deepEqual(recorder.records.map((r) => r.page), ['inner', 'home', 'home']);

  recorder.setRecordHosts(true);
  const named = open('https://www.private-site.test:8443/watch/123');
  assert.equal(named.site, 'www.private-site.test:8443');
  assert.equal(named.hostRecorded, true);
  assert.equal(JSON.stringify(named).includes('watch'), false, 'the path is never stored');

  recorder.setRecordHosts(false);
  assert.equal(open('https://www.private-site.test/').site, '站点 1');
  assert.equal(recorder.records[0].site, '站点 1', 'earlier records are not rewritten');
});

test('a page that reloads itself before any input is flagged, and the reload is a second record of the same visit', () => {
  const { recorder, tab, tick, open } = setup();
  const first = open('https://site-a.test/gate');
  tick(700);
  tab.navigationStarted({ url: 'https://site-a.test/gate', pageInitiated: true });
  tick(100);
  tab.committed({ url: 'https://site-a.test/gate', status: 200 });
  tab.finished();
  const second = recorder.records[1];
  assert.equal(first.selfNavBeforeInput, true);
  assert.equal(first.selfNavAfterMs, 180 + 700);
  assert.equal(second.trigger, 'page-auto');
  assert.equal(second.attempt, first.attempt);
  assert.equal(second.selfNavBeforeInput, false);
});

test('self-navigation is recognised even when Electron names no initiating frame', () => {
  const { recorder, tab, tick, open } = setup();
  const first = open('https://site-a.test/gate');
  tick(OWNER_NAVIGATION_WINDOW_MS + 1); // long after the owner's own action
  tab.navigationStarted({ url: 'https://site-a.test/next' });
  assert.equal(first.selfNavBeforeInput, true);
  assert.equal(recorder.records[1].trigger, 'page-auto');
});

test('after the owner acted on the page, a navigation is the owner\'s and nothing is flagged', () => {
  const { recorder, tab, tick, open } = setup();
  const first = open('https://site-a.test/');
  tick(2000);
  tab.userInput();
  tick(50);
  tab.navigationStarted({ url: 'https://site-a.test/detail/1', pageInitiated: true });
  tab.committed({ url: 'https://site-a.test/detail/1', status: 200 });
  assert.equal(first.selfNavBeforeInput, false);
  assert.equal(first.ownerInput, true);
  assert.equal(recorder.records[1].trigger, 'page-user');
  assert.equal(recorder.records[1].ownerInput, false, 'input is counted per document');
  // ... and the new document leaving by itself is flagged again
  tick(500);
  tab.navigationStarted({ url: 'https://site-a.test/elsewhere', pageInitiated: true });
  assert.equal(recorder.records[1].selfNavBeforeInput, true);
  assert.equal(recorder.records[2].trigger, 'page-auto');
});

test('toolbar navigation is the owner\'s: reload, back, forward, a new address', () => {
  const { recorder, tab, tick, open } = setup();
  open('https://site-a.test/');
  for (const kind of ['reload', 'back', 'forward']) {
    tick(1000);
    tab.ownerNavigation(kind);
    tab.navigationStarted({ url: 'https://site-a.test/' });
    tab.committed({ url: 'https://site-a.test/', status: 200 });
  }
  assert.deepEqual(recorder.records.map((r) => r.trigger), ['address', 'reload', 'back', 'forward']);
  assert.deepEqual(recorder.records.map((r) => r.attempt), [1, 2, 3, 4]);
  assert.equal(recorder.records.some((r) => r.selfNavBeforeInput), false);
});

test('an owner action is not credited with a page navigation that Electron attributes to a frame', () => {
  const { recorder, tab, open } = setup();
  const first = open('https://site-a.test/');
  tab.ownerNavigation('reload');
  tab.navigationStarted({ url: 'https://site-a.test/auto', pageInitiated: true });
  assert.equal(recorder.records[1].trigger, 'page-auto');
  assert.equal(first.selfNavBeforeInput, true);
  tab.navigationStarted({ url: 'https://site-a.test/' });
  assert.equal(recorder.records[2].trigger, 'reload', 'the owner\'s reload follows');
});

test('same-document navigations and non-http addresses create no record', () => {
  const { recorder, tab, open } = setup();
  open('https://site-a.test/');
  assert.equal(tab.navigationStarted({ url: 'https://site-a.test/#x', sameDocument: true, pageInitiated: true }), null);
  assert.equal(tab.navigationStarted({ url: 'about:blank' }), null);
  tab.committed({ url: 'about:blank', status: -1 });
  assert.equal(recorder.records.length, 1);
  assert.equal(tab.currentSeq(), null, 'nothing on screen after about:blank');
});

test('server redirects stay one visit and are counted; the label follows the final host', () => {
  const { recorder, tab } = setup();
  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://short.test/x' });
  tab.redirected({ url: 'https://www.final.test/landing' });
  tab.mainResponse({ status: 302, headers: {} });
  tab.mainResponse({ status: 200, headers: {} });
  tab.committed({ url: 'https://www.final.test/landing', status: 200 });
  assert.equal(recorder.records.length, 1);
  assert.equal(recorder.records[0].redirects, 1);
  assert.equal(recorder.records[0].status, 200);
  assert.equal(recorder.records[0].selfNavBeforeInput, false);
  assert.equal(recorder.records[0].site, '站点 2');
});

test('403 and the detector verdict from header or title', () => {
  const { recorder, tab } = setup();
  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://site-a.test/' });
  tab.mainResponse({ status: 403, headers: { 'cf-mitigated': 'challenge' } });
  tab.committed({ url: 'https://site-a.test/', status: 403 });
  tab.title('Just a moment...');
  assert.equal(recorder.records[0].status, 403);
  assert.equal(recorder.records[0].detector, 'header');

  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://site-b.test/' });
  tab.mainResponse({ status: 403, headers: {} });
  tab.committed({ url: 'https://site-b.test/', status: 403 });
  assert.equal(recorder.records[1].detector, null);
  tab.title('Just a moment...');
  assert.equal(recorder.records[1].detector, 'title');
  assert.equal(JSON.stringify(recorder.snapshot()).includes('Just a moment'), false, 'titles are not stored');
});

test('requests to a widget host are counted on the page that made them; other requests leave no trace', () => {
  const { recorder, tab, open } = setup();
  const record = open('https://site-a.test/');
  assert.equal(tab.request({ url: 'https://cdn.site-a.test/app.js' }), false);
  assert.equal(tab.request({ url: 'https://challenges.cloudflare.com/turnstile/v0/api.js' }), true);
  assert.equal(tab.request({ url: 'http://widget.jfox-probe.test:1/frame' }), true);
  assert.equal(record.widgetRequested, true);
  assert.equal(record.widgetRequests, 2);
  assert.equal('widgetHosts' in record, false, 'no host names without the box');
  assert.equal(JSON.stringify(recorder.snapshot()).includes('cloudflare'), false);

  recorder.setRecordHosts(true);
  const named = open('https://site-a.test/');
  tab.request({ url: 'https://challenges.cloudflare.com/a' });
  tab.request({ url: 'https://challenges.cloudflare.com/b' });
  assert.deepEqual(named.widgetHosts, ['challenges.cloudflare.com']);
  assert.equal(named.widgetRequests, 2);
});

test('failed loads: refused connection is recorded, a replaced navigation is marked aborted', () => {
  const { recorder, tab, tick } = setup();
  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://down.test/' });
  tick(40);
  tab.failed({ code: -102, description: 'ERR_CONNECTION_REFUSED' });
  tab.committed({ url: 'chrome-error://chromewebdata/', status: -1 });
  const refused = recorder.records[0];
  assert.equal(refused.status, null);
  assert.equal(refused.error, 'ERR_CONNECTION_REFUSED');
  assert.equal(tab.currentSeq(), refused.seq, 'the three buttons apply to the failed visit');

  // the owner stops a slow load
  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://slow.test/' });
  tab.failed({ code: -3, description: 'ERR_ABORTED', url: 'https://slow.test/' });
  assert.equal(recorder.records[1].error, 'ERR_ABORTED');
  assert.equal(tab.currentSeq(), refused.seq, 'the page on screen is still the earlier one');

  // a slow load is replaced by a new address; the "stopped" report for the old one arrives late
  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://slow.test/again' });
  tab.ownerNavigation('address');
  tab.navigationStarted({ url: 'https://site-a.test/' });
  tab.failed({ code: -3, description: 'ERR_ABORTED', url: 'https://slow.test/again' });
  tab.committed({ url: 'https://site-a.test/', status: 200 });
  assert.equal(recorder.records[2].error, 'ERR_ABORTED');
  assert.equal(recorder.records[3].error, null, 'the late report is not pinned on the new visit');
  assert.equal(recorder.records[3].status, 200);
  assert.equal(recorder.records.length, 4);
  assert.equal(JSON.stringify(recorder.snapshot()).includes('slow.test'), false, 'addresses stay out of the records');
});

test('settings in force are stamped on each visit', () => {
  const { recorder, open } = setup();
  open('https://site-a.test/');
  recorder.setUa('chrome');
  recorder.setNetwork('proxy');
  open('https://site-a.test/');
  assert.deepEqual(recorder.records.map((r) => [r.ua, r.network]), [['electron', 'system'], ['chrome', 'proxy']]);
});

test('conclusions and notes', () => {
  const { recorder, tab, open } = setup();
  const record = open('https://site-a.test/');
  assert.equal(recorder.setOutcome(tab.currentSeq(), 'manual'), true);
  assert.equal(record.outcome, 'manual');
  assert.equal(recorder.setOutcome(record.seq, 'bogus'), false);
  assert.equal(recorder.setOutcome(record.seq, null), true);
  assert.equal(record.outcome, null);
  assert.equal(recorder.setOutcome(999, 'direct'), false);
  assert.equal(recorder.setNote(record.seq, 'line one\nline two\t' + 'x'.repeat(600)), true);
  assert.equal(record.note.includes('\n'), false);
  assert.equal(record.note.length, 500);
});

test('a window opened by a page is recorded as such, with its own input state', () => {
  const { recorder, open } = setup();
  open('https://site-a.test/');
  const popup = recorder.tab(2, 'popup');
  popup.navigationStarted({ url: 'https://site-a.test/detail/9', pageInitiated: true });
  popup.committed({ url: 'https://site-a.test/detail/9', status: 200 });
  const record = recorder.records[1];
  assert.equal(record.trigger, 'popup');
  assert.equal(record.window, 'popup');
  assert.equal(record.attempt, 2);
  assert.equal(recorder.records[0].selfNavBeforeInput, false, 'opening a window is not leaving the page');
  // a window that commits without a start event still gets a record
  const late = recorder.tab(3, 'popup');
  late.committed({ url: 'https://site-a.test/detail/10', status: 200 });
  assert.equal(recorder.records[2].trigger, 'popup');
});

test('a later run continues the numbering and starts its labels again at 1', () => {
  const first = setup();
  first.open('https://site-a.test/');
  first.open('https://site-b.test/');
  const second = setup({ run: 2, records: first.recorder.snapshot() });
  const record = second.open('https://site-b.test/');
  assert.equal(record.seq, 3);
  assert.equal(record.attempt, 3);
  assert.equal(record.run, 2);
  assert.equal(record.site, '站点 1');
  second.recorder.clear();
  assert.equal(second.recorder.records.length, 0);
  assert.equal(second.open('https://site-c.test/').seq, 1);
});
