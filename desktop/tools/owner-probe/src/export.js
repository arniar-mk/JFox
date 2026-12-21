'use strict';

// Builds the two export texts (Markdown for reading, JSON for tools) from the records.
// Pure: no Electron, no file access. All visible text is Simplified Chinese.

const { WIDGET_HOST_RULES } = require('./rules');

const TEXT = Object.freeze({
  trigger: {
    address: '地址栏',
    back: '后退',
    forward: '前进',
    reload: '重新载入',
    'page-user': '页面内操作',
    'page-auto': '页面自行跳转',
    popup: '页面打开的新窗口',
  },
  outcome: {
    direct: '直接可用',
    manual: '需要手动验证后可用',
    blocked: '无法通过',
  },
  outcomeNone: '未填写',
  ua: { electron: 'Electron 默认', chrome: 'Chrome 格式' },
  network: { system: '系统设置', proxy: '代理' },
  page: { home: '首页', inner: '内页' },
  window: { main: '主窗口', popup: '新窗口' },
  detector: { header: '可识别（响应头）', title: '可识别（标题）' },
  detectorNone: '未识别',
  // shorter wording for the results panel, where sixteen columns have to fit one window
  triggerShort: { popup: '新窗口' },
  detectorShort: { header: '响应头', title: '标题' },
  uaShort: { electron: 'Electron', chrome: 'Chrome' },
  networkShort: { system: '系统', proxy: '代理' },
  yes: '是',
  no: '否',
});

function pad(number) {
  return String(number).padStart(2, '0');
}

function localTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function duration(ms) {
  if (typeof ms !== 'number') return '—';
  return ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} 秒`;
}

function statusText(record) {
  if (record.status !== null && record.error) return `${record.status}（${record.error}）`;
  if (record.status !== null) return String(record.status);
  if (record.error) return `失败：${record.error}`;
  return '—';
}

/** "3" for the first document of visit 3, "3·2" for the second document of the same visit. */
function sequenceLabels(records) {
  const seen = new Map();
  const labels = new Map();
  for (const record of records) {
    const index = (seen.get(record.attempt) ?? 0) + 1;
    seen.set(record.attempt, index);
    labels.set(record.seq, index === 1 ? String(record.attempt) : `${record.attempt}·${index}`);
  }
  return labels;
}

function cell(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function table(header, rows) {
  const lines = [
    `| ${header.map(cell).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ];
  return lines.join('\n');
}

/**
 * One line per site, start of the tool, user-agent setting and network setting: the table the
 * plan asks the owner for ("one table per source and toggle"). A visit that consists of several
 * documents (an interstitial and the page after it) counts once; its conclusion is the last one given.
 */
function summarise(records) {
  const attempts = new Map();
  for (const record of records) {
    let attempt = attempts.get(record.attempt);
    if (!attempt) {
      attempt = { first: record, records: [] };
      attempts.set(record.attempt, attempt);
    }
    attempt.records.push(record);
  }

  const groups = new Map();
  for (const attempt of attempts.values()) {
    const { first } = attempt;
    const key = JSON.stringify([first.run, first.site, first.ua, first.network]);
    let group = groups.get(key);
    if (!group) {
      group = {
        run: first.run,
        site: first.site,
        ua: first.ua,
        network: first.network,
        visits: 0,
        statuses: [],
        selfNav: false,
        widget: false,
        detector: false,
        outcomes: { direct: 0, manual: 0, blocked: 0, none: 0 },
      };
      groups.set(key, group);
    }
    group.visits += 1;
    let outcome = null;
    for (const record of attempt.records) {
      const status = record.status !== null ? String(record.status) : record.error ? '失败' : null;
      if (status && !group.statuses.includes(status)) group.statuses.push(status);
      if (record.selfNavBeforeInput) group.selfNav = true;
      if (record.widgetRequested) group.widget = true;
      if (record.detector) group.detector = true;
      if (record.outcome) outcome = record.outcome;
    }
    group.outcomes[outcome ?? 'none'] += 1;
  }
  return [...groups.values()];
}

function buildMarkdown(records, meta) {
  const labels = sequenceLabels(records);
  const yesNo = (value) => (value ? TEXT.yes : TEXT.no);

  const summaryRows = summarise(records).map((group) => [
    group.site,
    group.run,
    TEXT.ua[group.ua] ?? group.ua,
    TEXT.network[group.network] ?? group.network,
    group.visits,
    group.statuses.join('、') || '—',
    yesNo(group.selfNav),
    yesNo(group.widget),
    yesNo(group.detector),
    group.outcomes.direct,
    group.outcomes.manual,
    group.outcomes.blocked,
    group.outcomes.none,
  ]);

  const recordRows = records.map((record) => [
    labels.get(record.seq),
    record.run,
    localTime(record.time),
    record.site,
    TEXT.page[record.page] ?? record.page,
    (TEXT.trigger[record.trigger] ?? record.trigger) + (record.window === 'popup' && record.trigger !== 'popup' ? '（新窗口）' : ''),
    statusText(record),
    duration(record.responseMs),
    duration(record.loadMs),
    record.redirects,
    record.selfNavBeforeInput
      ? `${TEXT.yes}${typeof record.selfNavAfterMs === 'number' ? `（${duration(record.selfNavAfterMs)}后）` : ''}`
      : TEXT.no,
    yesNo(record.ownerInput),
    record.widgetRequested
      ? `${TEXT.yes}（${record.widgetRequests} 次${record.widgetHosts?.length ? `：${record.widgetHosts.join('、')}` : ''}）`
      : TEXT.no,
    record.detector ? TEXT.detector[record.detector] : TEXT.detectorNone,
    TEXT.ua[record.ua] ?? record.ua,
    TEXT.network[record.network] ?? record.network,
    record.outcome ? TEXT.outcome[record.outcome] : TEXT.outcomeNone,
    record.note,
  ]);

  return [
    '# JFox 站点探测记录',
    '',
    `- 导出时间：${localTime(meta.exportedAt)}`,
    `- 工具版本：${meta.toolVersion}（Electron ${meta.electron}，Chromium ${meta.chrome}，${meta.platform}）`,
    `- 浏览器标识「Electron 默认」：\`${meta.userAgents.electron}\``,
    `- 浏览器标识「Chrome 格式」：\`${meta.userAgents.chrome}\``,
    '- 请求拦截开关：本版本没有（JFox 的请求拦截尚未完成，所有记录都是在未挂接拦截的情况下得到的）',
    '- 主机名：只有勾选「记录主机名」期间的访问才写入主机名，其余访问写成「站点 N」。编号在每次启动后从 1 重新开始。',
    '- 「上游检测器」一列只依据响应头和页面标题判断；上游还会检查页面内容，本工具不读取页面内容，所以「未识别」不等于上游一定识别不了。',
    '',
    '## 汇总（按站点、启动次数、浏览器标识、网络）',
    '',
    summaryRows.length
      ? table(
          ['站点', '第几次启动', '浏览器标识', '网络', '访问次数', '状态码', '未操作时自行跳转', '请求过验证组件', '上游检测器可识别', '直接可用', '需要手动验证后可用', '无法通过', '未填写'],
          summaryRows,
        )
      : '（没有记录）',
    '',
    '## 全部记录',
    '',
    recordRows.length
      ? table(
          ['序号', '第几次启动', '时间', '站点', '页面', '打开方式', '状态码', '响应用时', '加载用时', '重定向次数', '未操作时自行跳转', '操作过页面', '请求过验证组件', '上游检测器', '浏览器标识', '网络', '结论', '备注'],
          recordRows,
        )
      : '（没有记录）',
    '',
  ].join('\n');
}

/**
 * @param {object[]} records
 * @param {{exportedAt: string, toolVersion: string, electron: string, chrome: string, platform: string, userAgents: {electron: string, chrome: string}}} meta
 * @returns {{markdown: string, json: string}}
 */
function buildExport(records, meta) {
  const document = {
    tool: 'jfox-owner-probe',
    toolVersion: meta.toolVersion,
    exportedAt: meta.exportedAt,
    electron: meta.electron,
    chrome: meta.chrome,
    platform: meta.platform,
    userAgents: meta.userAgents,
    requestInterceptionToggle: 'not-available',
    hostNames: 'only-in-records-with-hostRecorded-true',
    detector: 'header-and-title-only',
    widgetHostRules: WIDGET_HOST_RULES.map((rule) => ({ ...rule })),
    records,
  };
  return {
    markdown: buildMarkdown(records, meta),
    json: JSON.stringify(document, null, 2) + '\n',
  };
}

/** Ready-to-show strings for the results panel, so the window and the export never disagree. */
function viewRows(records) {
  const labels = sequenceLabels(records);
  return records.map((record) => ({
    seq: record.seq,
    label: labels.get(record.seq),
    run: record.run,
    time: localTime(record.time).slice(11),
    fullTime: localTime(record.time),
    site: record.site,
    page: TEXT.page[record.page] ?? record.page,
    trigger:
      (TEXT.triggerShort[record.trigger] ?? TEXT.trigger[record.trigger] ?? record.trigger) +
      (record.window === 'popup' && record.trigger !== 'popup' ? '（新窗口）' : ''),
    status: statusText(record),
    statusKind:
      record.error || (record.status !== null && record.status >= 400)
        ? 'bad'
        : record.status === null
          ? 'pending'
          : 'ok',
    response: duration(record.responseMs),
    load: duration(record.loadMs),
    selfNav: record.selfNavBeforeInput,
    selfNavText: record.selfNavBeforeInput
      ? `${TEXT.yes}${typeof record.selfNavAfterMs === 'number' ? `（${duration(record.selfNavAfterMs)}后）` : ''}`
      : TEXT.no,
    ownerInput: record.ownerInput ? TEXT.yes : TEXT.no,
    widget: record.widgetRequested,
    widgetText: record.widgetRequested ? `${TEXT.yes}（${record.widgetRequests} 次）` : TEXT.no,
    detector: Boolean(record.detector),
    detectorText: record.detector ? TEXT.detectorShort[record.detector] : TEXT.detectorNone,
    settings: `${TEXT.uaShort[record.ua] ?? record.ua} · ${TEXT.networkShort[record.network] ?? record.network}`,
    outcome: record.outcome,
    note: record.note,
  }));
}

module.exports = { buildExport, summarise, sequenceLabels, viewRows, localTime, duration, statusText, TEXT };
