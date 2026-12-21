// Mutable state of one mock instance: flags that tests change through the control
// port, the visitors of the gate pages, and the log that is the evidence for
// "what reached the mock".
import { createHmac, randomBytes } from 'node:crypto';

export const DEFAULT_FLAGS = Object.freeze({
  /** Case 9: /challenge/* and /gated/* answer the recognised challenge page until the visitor is cleared. */
  challengeEnabled: true,
  /**
   * Case 9 on the JSON API: while on, every /api/* request on site answers the recognised
   * challenge page (403, cf-mitigated: challenge, "Just a moment..."), whoever asks. Off
   * again is "the site lets the visitor through", as a site would after a person passed.
   */
  challengeApi: false,
  /** Case 10: /gated/* shows the age gate until the visitor has the age_ok cookie. */
  ageGateEnabled: true,
  /**
   * Repository stage. 1: jfoxmock 0.0.1. 2: jfoxmock 0.0.2 (the permission-delta update).
   * 3: jfoxmock 0.0.3 and jfoxmock-meta 0.0.2 (two updates that ask for nothing new).
   */
  repoStage: 1,
  /** Lifetime of signed stream URLs (MP4, HLS master and variant playlists), seconds. */
  streamTtlSeconds: 60,
  /** Lifetime of the signed HLS key URL written into a variant playlist, seconds. */
  keyTtlSeconds: 60,
  /**
   * Case 8, boundary streams: /api/videos/<id> lists two more streams that lead to the
   * undeclared host (an MP4 whose address redirects there, and an HLS playlist with one
   * segment there). Off by default, so the ordinary stream list stays at three.
   */
  undeclaredStreams: false,
  /** Case 11 popup variant of the sign-in page: 'none' | 'click' | 'auto'. */
  loginPopup: 'none',
  /** How many popups the 'auto' variant opens (1-3). */
  loginPopupCount: 1,
  /** Where the popup goes: 'login' (declared sign-in host) or 'other' (undeclared host). */
  loginPopupHost: 'login',
});

const FLAG_CHECKS = {
  challengeEnabled: (v) => typeof v === 'boolean',
  challengeApi: (v) => typeof v === 'boolean',
  ageGateEnabled: (v) => typeof v === 'boolean',
  repoStage: (v) => v === 1 || v === 2 || v === 3,
  streamTtlSeconds: (v) => Number.isInteger(v) && v >= 1 && v <= 86400,
  keyTtlSeconds: (v) => Number.isInteger(v) && v >= 1 && v <= 86400,
  undeclaredStreams: (v) => typeof v === 'boolean',
  loginPopup: (v) => ['none', 'click', 'auto'].includes(v),
  loginPopupCount: (v) => Number.isInteger(v) && v >= 1 && v <= 3,
  loginPopupHost: (v) => v === 'login' || v === 'other',
};

export const GATES = ['challenge', 'age', 'login'];
const MAX_LOG = 20000;

export function createState() {
  const state = {
    secret: randomBytes(32),
    flags: { ...DEFAULT_FLAGS },
    /** Raised by POST /signatures/expire: signatures of an earlier epoch are refused. */
    signatureEpoch: 0,
    /** id -> {id, createdAt, userAgent, cleared: {challenge, age, login}} */
    visitors: new Map(),
    /** session token -> {user, visitor} */
    sessions: new Map(),
    /** one-time sign-in codes and popup states of the login host */
    loginCodes: new Map(),
    loginStates: new Map(),
    log: [],
    seq: 0,
    gateEvents: [],
  };
  return state;
}

export function resetState(state) {
  state.flags = { ...DEFAULT_FLAGS };
  state.signatureEpoch += 1;
  state.visitors.clear();
  state.sessions.clear();
  state.loginCodes.clear();
  state.loginStates.clear();
  state.log.length = 0;
  state.gateEvents.length = 0;
}

export function patchFlags(state, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('flags must be an object');
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in FLAG_CHECKS)) throw new Error(`unknown flag: ${key}`);
    if (!FLAG_CHECKS[key](value)) throw new Error(`invalid value for ${key}`);
  }
  Object.assign(state.flags, patch);
  return state.flags;
}

export function record(state, entry) {
  const row = { seq: ++state.seq, t: Date.now(), ...entry };
  state.log.push(row);
  if (state.log.length > MAX_LOG) state.log.splice(0, state.log.length - MAX_LOG);
  return row;
}

export const hmac = (state, text) => createHmac('sha256', state.secret).update(text).digest('base64url');
export const randomId = (bytes = 12) => randomBytes(bytes).toString('base64url');

/** Marks visitors as cleared for one gate. `visitor` is an id, or '*' for every visitor known now. */
export function clearVisitors(state, gate, visitor = '*') {
  if (!GATES.includes(gate)) throw new Error(`unknown gate: ${gate}`);
  const cleared = [];
  for (const item of state.visitors.values()) {
    if (visitor === '*' || item.id === visitor) {
      item.cleared[gate] = true;
      cleared.push(item.id);
    }
  }
  return cleared;
}

// Events that mean someone or something operated a gate page. Pointer movement is
// kept apart: a real cursor resting over a visible window produces it without anybody
// touching the page.
const PRESS = new Set(['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend']);
const KEY = new Set(['keydown', 'keyup', 'keypress']);
const INPUT = new Set(['beforeinput', 'input', 'change', 'submit', 'paste']);
const MOVE = new Set(['pointermove', 'mousemove', 'wheel']);
export const GATE_EVENT_TYPES = [...PRESS, ...KEY, ...INPUT, ...MOVE];

export function gateEventSummary(state) {
  const empty = () => ({ press: 0, key: 0, input: 0, move: 0, untrusted: 0 });
  const total = empty();
  const byPage = {};
  for (const event of state.gateEvents) {
    const bucket = PRESS.has(event.type) ? 'press' : KEY.has(event.type) ? 'key' : INPUT.has(event.type) ? 'input' : 'move';
    const page = (byPage[event.page] ??= empty());
    total[bucket]++;
    page[bucket]++;
    if (!event.trusted) {
      total.untrusted++;
      page.untrusted++;
    }
  }
  return {
    /** Automated runs must show 0 here: nothing pressed, typed or filled in on a gate page. */
    operated: total.press + total.key + total.input,
    total,
    byPage,
  };
}
