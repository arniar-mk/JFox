'use strict';

// What the probe remembers about each visit of a main document. Pure logic, no Electron:
// src/app.js feeds it events, test/unit drives it with a fake clock.
//
// Privacy rule kept here: a host name enters a record only while "record host names" is on.
// Otherwise the record carries a counter label ("站点 1") and the host name stays in a map that
// lives in memory for this run only and is never written anywhere. URLs, paths, titles and the
// proxy address are never stored at all.

const { passiveDetectorVerdict } = require('./rules');

const OUTCOMES = Object.freeze(['direct', 'manual', 'blocked']);
const OWNER_TRIGGERS = Object.freeze(['address', 'back', 'forward', 'reload']);
// A toolbar action is followed by its navigation within milliseconds. After this long the
// action is considered spent, so it cannot be credited with a later navigation by the page.
const OWNER_NAVIGATION_WINDOW_MS = 3000;
const NOTE_LIMIT = 500;
const ABORTED = -3; // net::ERR_ABORTED: the navigation was replaced or stopped, not refused

function isHttpUrl(url) {
  return /^https?:\/\//i.test(String(url));
}

function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

class Recorder {
  /**
   * @param {object} options
   * @param {() => number} [options.now] clock in milliseconds
   * @param {(url: string) => string | null} options.isWidgetUrl
   * @param {number} [options.run] number of this start of the tool (1 on first use)
   * @param {object[]} [options.records] records loaded from an earlier run
   * @param {() => void} [options.onChange]
   */
  constructor({ now = Date.now, isWidgetUrl, run = 1, records = [], onChange = () => {} }) {
    this.now = now;
    this.isWidgetUrl = isWidgetUrl;
    this.run = run;
    this.records = records.map((record) => ({ ...record }));
    this.onChange = onChange;
    this.recordHosts = false;
    this.ua = 'electron';
    this.network = 'system';
    this.nextSeq = this.records.reduce((max, record) => Math.max(max, record.seq), 0) + 1;
    this.nextAttempt = this.records.reduce((max, record) => Math.max(max, record.attempt), 0) + 1;
    this.labels = new Map(); // host -> "站点 N": memory only, restarts at 1 on every start
    // seq -> { startedAt, committedAt, url }: memory only. The address is kept here just long
    // enough to tell which navigation a "stopped" report belongs to; it is never saved or shown.
    this.clock = new Map();
    this.tabs = new Map();
  }

  /** One tracker per window: the probe's site view ('main') or a window a page opened ('popup'). */
  tab(id, kind = 'main') {
    let tab = this.tabs.get(id);
    if (!tab) {
      tab = new TabTracker(this, kind);
      this.tabs.set(id, tab);
    }
    return tab;
  }

  dropTab(id) {
    this.tabs.delete(id);
  }

  setRecordHosts(on) {
    this.recordHosts = Boolean(on);
  }

  setUa(mode) {
    this.ua = mode === 'chrome' ? 'chrome' : 'electron';
  }

  setNetwork(mode) {
    this.network = mode === 'proxy' ? 'proxy' : 'system';
  }

  find(seq) {
    return this.records.find((record) => record.seq === seq) ?? null;
  }

  setOutcome(seq, outcome) {
    const record = this.find(seq);
    if (!record) return false;
    if (outcome !== null && !OUTCOMES.includes(outcome)) return false;
    record.outcome = outcome;
    this.onChange();
    return true;
  }

  setNote(seq, note) {
    const record = this.find(seq);
    if (!record) return false;
    record.note = String(note ?? '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .slice(0, NOTE_LIMIT);
    this.onChange();
    return true;
  }

  clear() {
    this.records = [];
    this.clock.clear();
    this.nextSeq = 1;
    this.nextAttempt = 1;
    for (const tab of this.tabs.values()) tab.reset();
    this.onChange();
  }

  snapshot() {
    return this.records.map((record) => ({
      ...record,
      ...(record.widgetHosts ? { widgetHosts: [...record.widgetHosts] } : {}),
    }));
  }

  // ---- internals shared with TabTracker ----

  labelFor(hostname) {
    const key = hostname.toLowerCase().replace(/^www\./, '');
    let label = this.labels.get(key);
    if (!label) {
      label = `站点 ${this.labels.size + 1}`;
      this.labels.set(key, label);
    }
    return label;
  }

  describeSite(record, url) {
    const parsed = parse(url);
    if (!parsed) return;
    record.site = record.hostRecorded ? parsed.host : this.labelFor(parsed.hostname);
    record.page = parsed.pathname === '/' && !parsed.search ? 'home' : 'inner';
  }

  create({ url, trigger, attempt, window }) {
    const at = this.now();
    const record = {
      seq: this.nextSeq++,
      attempt,
      run: this.run,
      time: new Date(at).toISOString(),
      site: '',
      hostRecorded: this.recordHosts,
      page: 'inner',
      window,
      trigger,
      status: null,
      error: null,
      redirects: 0,
      responseMs: null,
      loadMs: null,
      selfNavBeforeInput: false,
      selfNavAfterMs: null,
      ownerInput: false,
      widgetRequested: false,
      widgetRequests: 0,
      detector: null,
      ua: this.ua,
      network: this.network,
      outcome: null,
      note: '',
    };
    if (record.hostRecorded) record.widgetHosts = [];
    this.describeSite(record, url);
    this.records.push(record);
    this.clock.set(record.seq, { startedAt: at, committedAt: null, url });
    return record;
  }
}

class TabTracker {
  constructor(recorder, kind) {
    this.recorder = recorder;
    this.kind = kind;
    this.reset();
  }

  reset() {
    this.current = null; // the document on screen
    this.pending = null; // a navigation that has started and not yet committed
    this.pendingOwner = null;
  }

  /** The owner used the address bar or a toolbar button; the next navigation is theirs. */
  ownerNavigation(kind) {
    if (!OWNER_TRIGGERS.includes(kind)) throw new Error(`unknown owner navigation: ${kind}`);
    this.pendingOwner = { kind, at: this.recorder.now() };
  }

  /** The record the toolbar's three buttons apply to: the document on screen. */
  currentSeq() {
    return (this.current ?? this.pending)?.seq ?? null;
  }

  /**
   * A main-frame navigation started.
   * @param {object} event
   * @param {string} event.url
   * @param {boolean} [event.sameDocument] hash change, pushState and the like: no new document
   * @param {boolean} [event.pageInitiated] Electron named a frame as the initiator
   */
  navigationStarted({ url, sameDocument = false, pageInitiated = false }) {
    const recorder = this.recorder;
    const at = recorder.now();
    const owner =
      this.pendingOwner && !pageInitiated && at - this.pendingOwner.at <= OWNER_NAVIGATION_WINDOW_MS
        ? this.pendingOwner.kind
        : null;
    if (!pageInitiated) this.pendingOwner = null;
    if (sameDocument || !isHttpUrl(url)) return null;

    const previous = this.current;
    let trigger;
    if (owner) trigger = owner;
    else if (!previous) trigger = this.kind === 'popup' ? 'popup' : 'page-auto';
    else if (previous.ownerInput) trigger = 'page-user';
    else trigger = 'page-auto';

    if (trigger === 'page-auto' && previous) {
      previous.selfNavBeforeInput = true;
      const committedAt = recorder.clock.get(previous.seq)?.committedAt;
      if (previous.selfNavAfterMs === null && committedAt != null) {
        previous.selfNavAfterMs = at - committedAt;
      }
    }
    if (this.pending) {
      // Replaced before it produced a document.
      if (this.pending.status === null && !this.pending.error) this.pending.error = 'ERR_ABORTED';
    }

    const startsAttempt = OWNER_TRIGGERS.includes(trigger) || trigger === 'popup' || !previous;
    const attempt = startsAttempt ? recorder.nextAttempt++ : previous.attempt;
    this.pending = recorder.create({ url, trigger, attempt, window: this.kind });
    recorder.onChange();
    return this.pending;
  }

  /** The server answered with a redirect; still the same visit. */
  redirected({ url }) {
    if (!this.pending) return;
    this.pending.redirects += 1;
    const clock = this.recorder.clock.get(this.pending.seq);
    if (clock) clock.url = url;
    this.recorder.describeSite(this.pending, url);
    this.recorder.onChange();
  }

  /** The main document was received and is now the page on screen. */
  committed({ url, status }) {
    const recorder = this.recorder;
    if (!isHttpUrl(url)) {
      // about:blank after "clear this session": nothing is on screen any more.
      // Anything else that is not http(s) (Chromium's own error page) leaves the visit as it is.
      if (String(url).startsWith('about:')) this.reset();
      return null;
    }
    let record = this.pending;
    if (!record) {
      // A window opened by a page can commit before its start event was seen.
      const previous = this.current;
      const trigger = previous ? (previous.ownerInput ? 'page-user' : 'page-auto') : this.kind === 'popup' ? 'popup' : 'page-auto';
      const attempt = previous && trigger !== 'popup' ? previous.attempt : recorder.nextAttempt++;
      record = recorder.create({ url, trigger, attempt, window: this.kind });
    }
    const at = recorder.now();
    const clock = recorder.clock.get(record.seq);
    clock.committedAt = at;
    if (typeof status === 'number' && status > 0) record.status = status;
    record.responseMs = at - clock.startedAt;
    recorder.describeSite(record, url);
    this.current = record;
    this.pending = null;
    recorder.onChange();
    return record;
  }

  /** The load event of the page on screen fired. */
  finished() {
    const record = this.current;
    if (!record || record.loadMs !== null) return;
    const clock = this.recorder.clock.get(record.seq);
    if (!clock) return;
    record.loadMs = this.recorder.now() - clock.startedAt;
    this.recorder.onChange();
  }

  /**
   * A main-frame load failed (connection refused, certificate error, stopped, ...).
   * `url` is the address the report is about. A "stopped" report can arrive after the next
   * navigation has already started; it must not be pinned on that one.
   */
  failed({ code, description, url }) {
    if (code === ABORTED) {
      const pendingUrl = this.pending ? this.recorder.clock.get(this.pending.seq)?.url : undefined;
      if (this.pending && (url === undefined || pendingUrl === undefined || url === pendingUrl)) {
        if (this.pending.status === null && !this.pending.error) this.pending.error = 'ERR_ABORTED';
        this.pending = null;
        this.recorder.onChange();
      }
      return;
    }
    const record = this.pending ?? this.current;
    if (!record) return;
    record.error = description || `ERR_${Math.abs(code)}`;
    if (this.pending) {
      // Chromium now shows its error page for this visit.
      const clock = this.recorder.clock.get(record.seq);
      if (clock) clock.committedAt = this.recorder.now();
      this.current = record;
      this.pending = null;
    }
    this.recorder.onChange();
  }

  /** Status line and headers of the main document, as seen by the request observer. */
  mainResponse({ status, headers }) {
    const record = this.pending ?? this.current;
    if (!record) return;
    if (status >= 300 && status < 400) return; // a redirect hop, not the document
    if (record.status === null && status > 0) record.status = status;
    record.detector ??= passiveDetectorVerdict({ status, headers });
    this.recorder.onChange();
  }

  /** The title is used for the detector verdict only; it is not stored. */
  title(title) {
    const record = this.current;
    if (!record || record.detector) return;
    const verdict = passiveDetectorVerdict({ status: record.status, title });
    if (verdict) {
      record.detector = verdict;
      this.recorder.onChange();
    }
  }

  /** The owner pressed a key or a button of the pointer inside the page. */
  userInput() {
    const record = this.current;
    if (!record || record.ownerInput) return;
    record.ownerInput = true;
    this.recorder.onChange();
  }

  /** Any request of this window. Only requests to a verification-widget host leave a trace. */
  request({ url }) {
    const host = this.recorder.isWidgetUrl(url);
    if (!host) return false;
    const record = this.current ?? this.pending;
    if (!record) return false;
    record.widgetRequested = true;
    record.widgetRequests += 1;
    if (record.hostRecorded && !record.widgetHosts.includes(host)) record.widgetHosts.push(host);
    this.recorder.onChange();
    return true;
  }
}

module.exports = { Recorder, OUTCOMES, OWNER_TRIGGERS, OWNER_NAVIGATION_WINDOW_MS };
