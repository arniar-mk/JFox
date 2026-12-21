'use strict';

// Script of the probe's own toolbar page. It talks to the main process through window.probe
// (see preload.js) and never sees site content: values that come from a site (address, host name)
// are written with textContent or into input values, never as markup.

(() => {
  const probe = window.probe;
  const $ = (id) => document.getElementById(id);

  const el = {
    form: $('address-form'),
    address: $('address'),
    addressError: $('address-error'),
    back: $('back'),
    forward: $('forward'),
    reload: $('reload'),
    proxy: $('proxy'),
    proxyApply: $('proxy-apply'),
    recordHosts: $('record-hosts'),
    clearSession: $('clear-session'),
    settingsNote: $('settings-note'),
    summary: $('current-summary'),
    currentNote: $('current-note'),
    slot: $('site-slot'),
    results: $('results'),
    count: $('count'),
    runNote: $('run-note'),
    resultsMessage: $('results-message'),
    exportButton: $('export'),
    clearRecords: $('clear-records'),
    toggleResults: $('toggle-results'),
    tableWrap: $('table-wrap'),
    rows: $('rows'),
    noRows: $('no-rows'),
  };
  const outcomeButtons = [...document.querySelectorAll('button.outcome')];
  const uaRadios = [...document.querySelectorAll('input[name="ua"]')];
  const networkRadios = [...document.querySelectorAll('input[name="network"]')];

  const ADDRESS_ERRORS = {
    empty: '请输入网址。',
    scheme: '只能打开 http:// 或 https:// 开头的网址。',
    'not-a-url': '这不是一个完整的网址。本工具不做搜索，请输入完整网址，例如 https://example.com',
  };
  const PROXY_ERRORS = {
    empty: '请先填写代理地址，例如 127.0.0.1:7890',
    format: '代理地址的写法是 主机:端口，例如 127.0.0.1:7890 或 socks5://127.0.0.1:1080',
    scheme: '代理类型只支持 http、https、socks4、socks5。',
    credentials: '不支持带用户名和密码的代理。',
    port: '端口应在 1 到 65535 之间。',
  };
  const OUTCOME_OPTIONS = [
    ['', '未填写'],
    ['direct', '直接可用'],
    ['manual', '需要手动验证后可用'],
    ['blocked', '无法通过'],
  ];

  let state = null;
  let shownUrl = null;
  let settingsMessage = null; // { text, error }: shown for a few seconds instead of the status line
  let settingsTimer = null;
  const rowViews = new Map(); // seq -> { tr, cells, select, note }
  const COLUMNS = 14;
  let lastRunShown = null;

  function say(text, error = false) {
    settingsMessage = { text, error };
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(
      () => {
        settingsMessage = null;
        render();
      },
      error ? 12000 : 6000,
    );
    render();
  }

  function send(name, payload) {
    return probe.command(name, payload).catch((error) => ({ ok: false, reason: 'failed', detail: String(error) }));
  }

  // ---- layout: tell the main process where the site view goes ----
  function reportSlot() {
    const rect = el.slot.getBoundingClientRect();
    send('layout', { x: rect.left, y: rect.top, width: rect.width, height: rect.height });
  }
  new ResizeObserver(reportSlot).observe(el.slot);
  new ResizeObserver(reportSlot).observe(document.querySelector('.bar'));
  window.addEventListener('resize', reportSlot);

  // ---- address bar ----
  function showAddressError(reason) {
    el.addressError.textContent = reason ? (ADDRESS_ERRORS[reason] ?? '无法打开这个地址。') : '';
    el.addressError.hidden = !reason;
  }

  el.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await send('navigate', el.address.value);
    showAddressError(result.ok ? null : result.reason);
    if (result.ok) el.address.blur();
  });
  el.address.addEventListener('input', () => showAddressError(null));
  el.address.addEventListener('focus', () => el.address.select());
  el.back.addEventListener('click', () => send('back'));
  el.forward.addEventListener('click', () => send('forward'));
  el.reload.addEventListener('click', () => send('reload'));
  probe.onFocusAddress(() => {
    el.address.focus();
    el.address.select();
  });

  // ---- settings ----
  for (const radio of uaRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      // Show the choice at once; the confirmed state follows from the main process.
      if (state) state.ua.mode = radio.value;
      send('setUserAgentMode', radio.value);
      render();
    });
  }

  async function applyNetwork(mode) {
    const result = await send('setNetwork', { mode, proxy: el.proxy.value });
    if (result.ok) {
      say(mode === 'proxy' ? '已改用代理，下次加载页面时生效。' : '已改回系统网络设置，下次加载页面时生效。');
    } else {
      say(PROXY_ERRORS[result.reason] ?? '代理设置失败，仍按原来的网络设置。', true);
    }
  }

  for (const radio of networkRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const proxy = radio.value === 'proxy';
      el.proxy.disabled = !proxy;
      el.proxyApply.disabled = !proxy;
      if (!proxy) {
        applyNetwork('system');
      } else if (el.proxy.value.trim()) {
        applyNetwork('proxy');
      } else {
        say('填写代理地址后点「应用」。在此之前仍按原来的网络设置。');
        el.proxy.focus();
      }
    });
  }
  el.proxyApply.addEventListener('click', () => applyNetwork('proxy'));
  el.proxy.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') applyNetwork('proxy');
  });

  el.recordHosts.addEventListener('change', () => {
    if (state) state.recordHosts = el.recordHosts.checked;
    send('setRecordHosts', el.recordHosts.checked);
    say(
      el.recordHosts.checked
        ? '从下一次打开页面起，记录里写入主机名（不含路径）。已有记录不变。'
        : '从下一次打开页面起，记录里只写「站点 N」。已写入主机名的记录不变。',
    );
  });

  el.clearSession.addEventListener('click', async () => {
    el.clearSession.disabled = true;
    await send('clearSession');
    el.clearSession.disabled = false;
    say('本次会话的 Cookie、存储和缓存已清除，页面已关闭。记录保留。');
  });

  // ---- conclusion for the page on screen ----
  for (const button of outcomeButtons) {
    button.addEventListener('click', () => {
      const pressed = button.getAttribute('aria-pressed') === 'true';
      send('setOutcome', { seq: null, outcome: pressed ? null : button.dataset.outcome });
    });
  }
  el.currentNote.addEventListener('change', () => {
    if (state?.currentSeq != null) send('setNote', { seq: state.currentSeq, note: el.currentNote.value });
  });
  el.currentNote.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') el.currentNote.blur();
  });

  // ---- results panel ----
  el.exportButton.addEventListener('click', async () => {
    const result = await send('exportRecords');
    if (result.ok) {
      el.resultsMessage.textContent = `已导出 ${result.count} 条：${result.files.markdown} 和同名 .json`;
      el.resultsMessage.title = `${result.files.markdown}\n${result.files.json}`;
      el.resultsMessage.classList.remove('is-error');
    } else if (result.reason !== 'cancelled') {
      el.resultsMessage.textContent = `导出失败：${result.detail ?? ''}`;
      el.resultsMessage.classList.add('is-error');
    }
  });
  el.clearRecords.addEventListener('click', async () => {
    const result = await send('clearRecords');
    if (result.ok) {
      el.resultsMessage.textContent = '记录已清空。';
      el.resultsMessage.classList.remove('is-error');
    }
  });
  el.toggleResults.addEventListener('click', () => {
    const collapsed = el.results.classList.toggle('collapsed');
    el.toggleResults.textContent = collapsed ? '展开' : '收起';
    el.toggleResults.setAttribute('aria-expanded', String(!collapsed));
    reportSlot();
  });

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function createRow(row) {
    if (row.run !== lastRunShown) {
      // one heading line per start of the tool
      lastRunShown = row.run;
      const heading = el.rows.appendChild(document.createElement('tr'));
      heading.className = 'run-heading';
      const cell = heading.appendChild(document.createElement('td'));
      cell.colSpan = COLUMNS;
      cell.textContent = `第 ${row.run} 次启动`;
    }
    const tr = document.createElement('tr');
    const cells = {};
    for (const name of ['label', 'time', 'site', 'page', 'trigger', 'status', 'load', 'selfNav', 'ownerInput', 'widget', 'detector', 'settings']) {
      cells[name] = tr.appendChild(document.createElement('td'));
    }
    const select = document.createElement('select');
    select.setAttribute('aria-label', '结论');
    for (const [value, text] of OUTCOME_OPTIONS) {
      const option = select.appendChild(document.createElement('option'));
      option.value = value;
      option.textContent = text;
    }
    select.addEventListener('change', () => send('setOutcome', { seq: row.seq, outcome: select.value || null }));
    tr.appendChild(document.createElement('td')).appendChild(select);

    const note = document.createElement('input');
    note.type = 'text';
    note.setAttribute('aria-label', '备注');
    note.addEventListener('change', () => send('setNote', { seq: row.seq, note: note.value }));
    note.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') note.blur();
    });
    const noteCell = tr.appendChild(document.createElement('td'));
    noteCell.className = 'wide';
    noteCell.appendChild(note);

    el.rows.appendChild(tr);
    return { tr, cells, select, note };
  }

  function updateRow(view, row, isCurrent) {
    const { tr, cells, select, note } = view;
    tr.classList.toggle('current', isCurrent);
    setText(cells.label, row.label);
    setText(cells.time, row.time);
    cells.time.title = row.fullTime;
    setText(cells.site, row.site);
    setText(cells.page, row.page);
    setText(cells.trigger, row.trigger);
    setText(cells.status, row.status);
    cells.status.title = row.status;
    cells.status.className = `clip${row.statusKind === 'ok' ? '' : ` ${row.statusKind}`}`;
    setText(cells.load, row.load);
    setText(cells.selfNav, row.selfNavText);
    cells.selfNav.className = row.selfNav ? 'flag' : '';
    setText(cells.ownerInput, row.ownerInput);
    setText(cells.widget, row.widgetText);
    cells.widget.className = row.widget ? 'flag' : '';
    setText(cells.detector, row.detectorText);
    cells.detector.className = row.detector ? 'flag' : '';
    setText(cells.settings, row.settings);
    if (document.activeElement !== select) select.value = row.outcome ?? '';
    if (document.activeElement !== note && note.value !== row.note) note.value = row.note;
  }

  function renderRows() {
    const rows = state.rows;
    const wanted = new Set(rows.map((row) => row.seq));
    if ([...rowViews.keys()].some((seq) => !wanted.has(seq))) {
      // rows only ever disappear when the records are cleared: start the table again
      rowViews.clear();
      el.rows.replaceChildren();
      lastRunShown = null;
    }
    let added = false;
    for (const row of rows) {
      let view = rowViews.get(row.seq);
      if (!view) {
        view = createRow(row);
        rowViews.set(row.seq, view);
        added = true;
      }
      updateRow(view, row, row.seq === state.currentSeq);
    }
    el.noRows.hidden = rows.length > 0;
    setText(el.count, String(rows.length));
    if (added) el.tableWrap.scrollTop = el.tableWrap.scrollHeight;
  }

  function renderSummary() {
    const row = state.rows.find((candidate) => candidate.seq === state.currentSeq);
    const has = Boolean(row);
    for (const button of outcomeButtons) {
      button.disabled = !has;
      button.setAttribute('aria-pressed', String(has && row.outcome === button.dataset.outcome));
    }
    el.currentNote.disabled = !has;
    el.summary.replaceChildren();
    if (!has) {
      el.summary.textContent = '尚未打开页面';
      if (document.activeElement !== el.currentNote) el.currentNote.value = '';
      return;
    }
    const site = document.createElement('strong');
    site.textContent = row.site;
    const parts = [
      row.page,
      `状态码 ${row.status}`,
      `加载 ${row.load}`,
      `未操作时自行跳转：${row.selfNavText}`,
      `验证组件：${row.widgetText}`,
    ];
    el.summary.append(site, ` · ${parts.join(' · ')}`);
    if (document.activeElement !== el.currentNote && el.currentNote.value !== row.note) {
      el.currentNote.value = row.note;
    }
  }

  function render() {
    if (!state) return;

    if (state.url !== shownUrl) {
      shownUrl = state.url;
      if (document.activeElement !== el.address || !el.address.value) el.address.value = state.url;
    }
    el.back.disabled = !state.canGoBack;
    el.forward.disabled = !state.canGoForward;
    el.reload.disabled = !state.url;

    // The radio buttons show what the owner picked; the line below them shows what is in effect.
    for (const radio of uaRadios) radio.checked = radio.value === state.ua.mode;
    const proxySelected = networkRadios.find((radio) => radio.checked)?.value === 'proxy';
    el.proxy.disabled = !proxySelected;
    el.proxyApply.disabled = !proxySelected;
    el.recordHosts.checked = state.recordHosts;

    if (settingsMessage) {
      setText(el.settingsNote, settingsMessage.text);
      el.settingsNote.classList.toggle('is-error', settingsMessage.error);
      el.settingsNote.title = '';
    } else {
      const networkText = state.network.mode === 'proxy' ? `代理 ${state.network.proxy}` : '系统设置';
      const userAgent = state.ua.strings[state.ua.mode];
      setText(el.settingsNote, `当前生效 · 网络：${networkText} · 标识：${userAgent}`);
      el.settingsNote.title = `切换标识或网络后，在下次加载页面时生效。\n${userAgent}`;
      el.settingsNote.classList.remove('is-error');
    }

    setText(
      el.runNote,
      `本次是第 ${state.run} 次启动 · Electron ${state.versions.electron} · Chromium ${state.versions.chrome}`,
    );
    renderRows();
    renderSummary();
  }

  probe.onState((next) => {
    state = next;
    render();
  });

  send('ready').then((initial) => {
    if (initial && initial.rows) {
      state = initial;
      render();
    }
    reportSlot();
  });
})();
