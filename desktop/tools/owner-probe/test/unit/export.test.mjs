import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import exportModule from '../../src/export.js';
import recorderModule from '../../src/recorder.js';
import rules from '../../src/rules.js';
import store from '../../src/store.js';

const { buildExport, summarise, sequenceLabels, viewRows } = exportModule;
const { Recorder } = recorderModule;

const meta = {
  exportedAt: '2026-12-14T02:00:00.000Z',
  toolVersion: '0.1.0',
  electron: '45.7.0',
  chrome: '156.0.8078.129',
  platform: 'darwin arm64',
  userAgents: { electron: 'UA-ELECTRON', chrome: 'UA-CHROME' },
};

function sample() {
  let t = Date.UTC(2026, 11, 14, 1, 0, 0);
  const recorder = new Recorder({ now: () => t, isWidgetUrl: rules.makeWidgetMatcher() });
  const tab = recorder.tab(1);
  const open = (url, status) => {
    tab.ownerNavigation('address');
    tab.navigationStarted({ url });
    t += 200;
    tab.committed({ url, status });
    t += 300;
    tab.finished();
  };
  open('https://site-a.test/', 503);
  t += 1000;
  tab.navigationStarted({ url: 'https://site-a.test/', pageInitiated: true });
  tab.committed({ url: 'https://site-a.test/', status: 200 });
  tab.request({ url: 'https://challenges.cloudflare.com/x' });
  recorder.setOutcome(2, 'manual');
  recorder.setNote(2, 'took | about 20 s');
  open('https://site-b.test/detail', 403);
  recorder.setOutcome(3, 'blocked');
  recorder.setUa('chrome');
  open('https://site-a.test/', 200);
  recorder.setOutcome(4, 'direct');
  return recorder.snapshot();
}

test('sequence labels group the documents of one visit', () => {
  const labels = sequenceLabels(sample());
  assert.deepEqual([...labels.values()], ['1', '1·2', '2', '3']);
});

test('summary: one line per site and setting, one conclusion per visit', () => {
  const groups = summarise(sample());
  assert.equal(groups.length, 3);
  const [a, b, aChrome] = groups;
  assert.deepEqual([a.site, a.ua, a.visits, a.statuses, a.selfNav, a.widget], ['站点 1', 'electron', 1, ['503', '200'], true, true]);
  assert.deepEqual(a.outcomes, { direct: 0, manual: 1, blocked: 0, none: 0 });
  assert.deepEqual([b.site, b.outcomes.blocked], ['站点 2', 1]);
  assert.deepEqual([aChrome.ua, aChrome.outcomes.direct], ['chrome', 1]);
});

test('Markdown is Chinese, complete and safe for table cells; JSON carries the same records', () => {
  const records = sample();
  const { markdown, json } = buildExport(records, meta);
  for (const text of ['# JFox 站点探测记录', '## 汇总', '## 全部记录', '需要手动验证后可用', '无法通过', '直接可用', '页面自行跳转', 'UA-ELECTRON', 'UA-CHROME', '请求拦截开关：本版本没有']) {
    assert.ok(markdown.includes(text), text);
  }
  assert.ok(markdown.includes('took \\| about 20 s'), 'a pipe in a note is escaped');
  const lines = markdown.split('\n').filter((line) => line.startsWith('|'));
  const widths = new Set(lines.slice(-records.length - 2).map((line) => line.replace(/\\\|/g, '').split('|').length));
  assert.equal(widths.size, 1, 'every row of the record table has the same number of cells');
  assert.equal(/site-a|site-b|cloudflare/.test(markdown), false, 'no host name without the box');

  const parsed = JSON.parse(json);
  assert.equal(parsed.tool, 'jfox-owner-probe');
  assert.equal(parsed.requestInterceptionToggle, 'not-available');
  assert.deepEqual(parsed.records, records);
  assert.equal(parsed.widgetHostRules.length, 5);
});

test('an empty export is still a valid document', () => {
  const { markdown, json } = buildExport([], meta);
  assert.ok(markdown.includes('（没有记录）'));
  assert.deepEqual(JSON.parse(json).records, []);
});

test('view rows carry ready-to-show Chinese text', () => {
  const rows = viewRows(sample());
  assert.equal(rows[0].statusKind, 'bad');
  assert.equal(rows[0].selfNavText.startsWith('是'), true);
  assert.equal(rows[1].trigger, '页面自行跳转');
  assert.equal(rows[1].widgetText, '是（1 次）');
  assert.equal(rows[3].settings, 'Chrome · 系统');
  assert.equal(rows[0].settings, 'Electron · 系统');
});

test('store: round trip, private file mode, unreadable file kept aside', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jfox-owner-probe-unit-'));
  try {
    const file = path.join(dir, 'records.json');
    assert.deepEqual(store.loadStore(file), { runs: 0, records: [] });
    const records = sample();
    store.saveStore(file, { runs: 2, records });
    assert.deepEqual(store.loadStore(file), { runs: 2, records });
    assert.equal(fs.statSync(file).mode & 0o077, 0, 'readable by the owner only');
    assert.equal(fs.existsSync(`${file}.tmp`), false);

    fs.writeFileSync(file, '{ not json');
    assert.deepEqual(store.loadStore(file), { runs: 0, records: [] });
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.readdirSync(dir).filter((name) => name.includes('.unreadable-')).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
