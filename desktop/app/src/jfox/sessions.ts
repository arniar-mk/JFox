// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// What JFox keeps per upstream session, in memory only (spec M8 3.4): the stream lists
// of R8, the play state of each stream (R9), cover addresses (R10) and `content` answers
// (R11). Media access belongs to a session (upstream binds tokens and authorisations to
// it), so none of it is shared between sessions.
//
// Everything here is bounded: each map of a session keeps at most MAX_ENTRIES entries and
// drops its expired ones whenever it is written; a session not used for SESSION_IDLE_MS
// (upstream's own session lifetime) goes, and at most MAX_SESSIONS are kept, the one used
// longest ago going first.
//
// This module does not import 'electron'.
import type { Stream } from './types.js';

export const MAX_SESSIONS = 64;
/** Per map of one session. */
export const MAX_ENTRIES = 512;
/** Upstream ends a session after 12 hours. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const STREAMS_TTL_MS = 10 * 60 * 1000;
export const IMAGES_TTL_MS = 20 * 60 * 1000;
export const VERIFICATION_TTL_MS = 14 * 60 * 1000;

/** An upstream media authorisation (never shown to the UI). */
export interface Authorization {
  readonly source: string;
  readonly resourceKey: string;
  readonly authorizationId: string;
}

/** Spec M8 4.2: per (session, stream). */
export interface PlayState {
  readonly source: string;
  authorization: Authorization | null;
  issuedAt: number;
  tokensIssued: number;
  token: string | null;
  stale: boolean;
}

export interface StreamList {
  readonly at: number;
  readonly streams: readonly Stream[];
}

export interface ImageEntry {
  readonly at: number;
  readonly source: string;
}
export interface CoverEntry extends ImageEntry {
  readonly url: string;
}
/** One `content` answer: the media/direct addresses of the stills of one work. */
export interface ContentEntry extends ImageEntry {
  readonly images: readonly string[];
  readonly thumbnails: readonly string[];
}

/**
 * A map that keeps at most `cap` entries. Writing a key moves it to the end; after each
 * write the entries at the front (written longest ago) go while there are too many or
 * while they have expired.
 */
export class BoundedMap<K, V> {
  private readonly map = new Map<K, V>();

  constructor(
    private readonly cap: number,
    private readonly expired: (value: V) => boolean = () => false,
    private readonly evicted: (value: V) => void = () => {},
  ) {}

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    return this.map.get(key);
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  set(key: K, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    for (const [oldest, entry] of this.map) {
      if (this.map.size <= this.cap && !this.expired(entry)) break;
      this.map.delete(oldest);
      this.evicted(entry);
    }
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  [Symbol.iterator](): IterableIterator<[K, V]> {
    return this.map.entries();
  }
}

export class SessionState {
  readonly streams: BoundedMap<string, StreamList>;
  readonly plays: BoundedMap<string, PlayState>;
  readonly covers: BoundedMap<string, CoverEntry>;
  readonly contents: BoundedMap<string, ContentEntry>;
  /** Source key → latest upstream verificationId for this session. */
  readonly verifications: BoundedMap<string, { readonly id: string; readonly at: number }>;
  /** Single flight: the resolution of a stream that is running now. */
  readonly resolving = new Map<string, Promise<string>>();
  usedAt: number;

  constructor(now: () => number, playGone: (play: PlayState) => void) {
    const older =
      <T extends { readonly at: number }>(ttl: number) =>
      (entry: T) =>
        now() - entry.at >= ttl;
    this.streams = new BoundedMap(MAX_ENTRIES, older(STREAMS_TTL_MS));
    // A play state is as old as its use: R9 writes it again on every hit.
    this.plays = new BoundedMap(MAX_ENTRIES, undefined, playGone);
    this.covers = new BoundedMap(MAX_ENTRIES, older(IMAGES_TTL_MS));
    this.contents = new BoundedMap(MAX_ENTRIES, older(IMAGES_TTL_MS));
    this.verifications = new BoundedMap(MAX_ENTRIES, older(VERIFICATION_TTL_MS));
    this.usedAt = now();
  }
}

export const contentKey = (source: string, workId: string) => source + '\n' + workId;

export class Sessions {
  private readonly sessions = new Map<string, SessionState>();
  /** Token → the session and stream it was issued for (the media watcher's lookup). */
  private readonly tokens = new Map<string, { session: string; streamId: string }>();

  constructor(
    private readonly now: () => number,
    private readonly limit = MAX_SESSIONS,
  ) {}

  of(session: string): SessionState {
    let state = this.sessions.get(session);
    if (state) this.sessions.delete(session);
    else state = new SessionState(this.now, (play) => this.forgetToken(play.token));
    state.usedAt = this.now();
    this.sessions.set(session, state);
    // In order of last use: the first is the one used longest ago.
    for (const [oldest, other] of this.sessions) {
      if (this.sessions.size <= this.limit && this.now() - other.usedAt < SESSION_IDLE_MS) break;
      this.forgetSession(oldest);
    }
    return state;
  }

  get size(): number {
    return this.sessions.size;
  }

  private forgetSession(session: string): void {
    this.sessions.delete(session);
    for (const [token, owner] of this.tokens) if (owner.session === session) this.tokens.delete(token);
  }

  private forgetToken(token: string | null): void {
    if (token) this.tokens.delete(token);
  }

  /** A new token of a stream replaces its last one: only the newest can mark the stream stale. */
  rememberToken(token: string, session: string, streamId: string, replaced: string | null): void {
    this.forgetToken(replaced);
    this.tokens.set(token, { session, streamId });
  }

  /** Tokens JFox watches now (for tests). */
  get watched(): number {
    return this.tokens.size;
  }

  /**
   * A media address of a token JFox issued answered a failure to a request of `session`:
   * the stream needs a fresh address. Only the owner's own failures count; another
   * session (or one that has ended) is refused the token by upstream, which says nothing
   * about the address behind it.
   */
  markStale(token: string, session: string | undefined): void {
    const owner = this.tokens.get(token);
    if (!owner || owner.session !== session) return;
    const play = this.sessions.get(owner.session)?.plays.get(owner.streamId);
    if (play && play.token === token) play.stale = true;
  }

  /** Every session's stream lists of the given titles. */
  dropStreams(titleIds: ReadonlySet<string>): void {
    for (const state of this.sessions.values()) for (const id of titleIds) state.streams.delete(id);
  }

  setVerificationId(session: string, source: string, verificationId: string, now: number): void {
    this.of(session).verifications.set(source, { id: verificationId, at: now });
  }

  getVerificationId(session: string, source: string, now: number): string | undefined {
    const entry = this.sessions.get(session)?.verifications.get(source);
    if (!entry) return undefined;
    if (now - entry.at >= VERIFICATION_TTL_MS) {
      this.sessions.get(session)?.verifications.delete(source);
      return undefined;
    }
    return entry.id;
  }

  clearVerificationId(session: string, source: string): void {
    this.sessions.get(session)?.verifications.delete(source);
  }

  /**
   * Internal invalidation of one source (spec M8 3.4): its plays, covers and content
   * answers in every session, and the stream lists of the given titles (those with a
   * work of the source).
   */
  dropSource(source: string, titleIds: ReadonlySet<string>): void {
    this.dropStreams(titleIds);
    for (const state of this.sessions.values()) {
      for (const [id, play] of state.plays) {
        if (play.source !== source) continue;
        state.plays.delete(id);
        this.forgetToken(play.token);
      }
      for (const [id, entry] of state.covers) if (entry.source === source) state.covers.delete(id);
      for (const [id, entry] of state.contents) if (entry.source === source) state.contents.delete(id);
      state.verifications.delete(source);
    }
  }
}
