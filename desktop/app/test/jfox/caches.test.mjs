// JFox's in-memory caches stay bounded (spec M8 3.4): per-session maps are capped and drop
// expired entries when written, idle sessions go, and what was read from the sources, the
// install candidates and the inspections drop what has expired when something new is kept. Media
// failures mark a stream stale only for the session that owns it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LiveLists, WORD_TTL_MS } from '../../dist/jfox/lists.js';
import { holdCandidate, INSPECTION_TTL_MS, recordInspection } from '../../dist/jfox/repositories.js';
import { IMAGES_TTL_MS, MAX_ENTRIES, MAX_SESSIONS, SESSION_IDLE_MS, Sessions, STREAMS_TTL_MS } from '../../dist/jfox/sessions.js';

const play = (token) => ({ source: 's', authorization: null, issuedAt: 0, tokensIssued: 1, token, stale: false });

describe('per-session state', () => {
  test(`each map keeps at most ${MAX_ENTRIES} entries, the oldest written going first`, () => {
    const sessions = new Sessions(() => 0);
    const state = sessions.of('a');
    for (let n = 0; n < MAX_ENTRIES + 10; n++) {
      state.covers.set('T-' + n, { at: 0, source: 's', url: '/api/v1/media/direct/' + n });
      state.contents.set('s\nw' + n, { at: 0, source: 's', images: [], thumbnails: [] });
      state.streams.set('T-' + n, { at: 0, streams: [] });
    }
    for (const map of [state.covers, state.contents, state.streams]) assert.equal(map.size, MAX_ENTRIES);
    assert.deepEqual([state.covers.has('T-9'), state.covers.has('T-10')], [false, true]);
  });

  test('expired entries leave when the map is written', () => {
    let now = 0;
    const sessions = new Sessions(() => now);
    const state = sessions.of('a');
    state.covers.set('old', { at: now, source: 's', url: '/x' });
    state.streams.set('old', { at: now, streams: [] });
    now += STREAMS_TTL_MS;
    state.streams.set('new', { at: now, streams: [] });
    assert.deepEqual([...state.streams].map(([key]) => key), ['new']);
    assert.equal(state.covers.has('old'), true, 'covers live longer');
    now += IMAGES_TTL_MS - STREAMS_TTL_MS;
    state.covers.set('new', { at: now, source: 's', url: '/y' });
    assert.deepEqual([...state.covers].map(([key]) => key), ['new']);
  });

  test('a play pushed out takes its token off the watch list', () => {
    const sessions = new Sessions(() => 0);
    const state = sessions.of('a');
    for (let n = 0; n <= MAX_ENTRIES; n++) {
      state.plays.set('S-' + n, play('tok' + n));
      sessions.rememberToken('tok' + n, 'a', 'S-' + n, null);
    }
    assert.equal(state.plays.has('S-0'), false);
    assert.equal(sessions.watched, MAX_ENTRIES);
  });

  test('a media failure marks the stream stale only when it came from the session that owns the token', () => {
    const sessions = new Sessions(() => 0);
    const state = sessions.of('owner');
    state.plays.set('S', play('tok'));
    sessions.rememberToken('tok', 'owner', 'S', null);
    sessions.markStale('tok', 'stranger');
    sessions.markStale('tok', undefined);
    assert.equal(state.plays.get('S').stale, false);
    sessions.markStale('tok', 'owner');
    assert.equal(state.plays.get('S').stale, true);
  });

  test(`a session not used for ${SESSION_IDLE_MS / 3_600_000} hours goes with its tokens; at most ${MAX_SESSIONS} are kept`, () => {
    let now = 0;
    const sessions = new Sessions(() => now);
    sessions.of('idle').plays.set('S', play('tok'));
    sessions.rememberToken('tok', 'idle', 'S', null);
    now += SESSION_IDLE_MS - 1;
    sessions.of('busy');
    assert.equal(sessions.size, 2);
    now += 1;
    sessions.of('busy');
    assert.deepEqual([sessions.size, sessions.watched], [1, 0]);
    for (let n = 0; n < MAX_SESSIONS + 5; n++) sessions.of('s' + n);
    assert.equal(sessions.size, MAX_SESSIONS);
  });
});

describe('lists of the sources, candidates and inspections', () => {
  test('a list that is opened drops those older than their 10 minutes, and an order what was shown before', () => {
    let now = 1_000_000;
    const lists = new LiveLists(() => now);
    const open = (id) => lists.open(id, { source: 's', word: id, page: async () => ({ items: [], next: null }) });
    const old = open('old');
    lists.show(['old'], ['JFX-101']);
    now += WORD_TTL_MS / 2;
    open('younger');
    assert.equal(open('old'), old);
    now += WORD_TTL_MS / 2;
    assert.equal(lists.known('old'), undefined);
    assert.deepEqual(lists.orderOf(['old']), []);
    open('new');
    assert.equal(lists.size, 2);
  });

  test('a candidate kept drops the expired ones; an inspection recorded drops those past their hour', () => {
    let now = 1_000_000;
    const jfox = { now: () => now, candidates: new Map(), inspections: new Map() };
    const candidate = (key, expiresAt) => ({ address: 'https://r.test/i.json', key, candidateId: 'c-' + key, sha256: 'a'.repeat(64), version: '1.0.0', currentVersion: null, expiresAt, manifest: {} });
    holdCandidate(jfox, candidate('a', now + 1000));
    holdCandidate(jfox, candidate('b', now + 900_000));
    now += 1000;
    holdCandidate(jfox, candidate('c', now + 900_000));
    assert.deepEqual([...jfox.candidates.keys()].map((key) => key.split('\n')[1]), ['b', 'c']);
    recordInspection(jfox, 'https://r.test/one.json', new Map());
    now += INSPECTION_TTL_MS;
    recordInspection(jfox, 'https://r.test/two.json', new Map());
    assert.deepEqual([...jfox.inspections.keys()], ['https://r.test/two.json']);
  });
});
