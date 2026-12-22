// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// <userData>/jfox.sqlite: JFox's own database (spec M8 3.4), a file apart from upstream's
// web.sqlite so that upstream's migrations never meet JFox's tables and JFox never reads
// or writes upstream's. node:sqlite, WAL, foreign keys on, every write in BEGIN IMMEDIATE.
//
//   meta           schema, revision, changes_from, codes
//   titles         the title index: one row per title id, fields merged from its works
//   works          every upstream work JFox absorbed, with the title it belongs to
//   changes        which titles changed in which revision (the features deltas, R2)
//   source_health  the last observed health of each source
//   app_lock       the passcode hash and the wrong-passcode count and wait
//   devices        the phones allowed on this computer, and the address each was last used from
//   device_keys    the tokens a phone is known by, hashed: one for each browser it uses
//   user_state     favourites, follows, progress …, shared by the computer and its phones
//
// This module does not import 'electron'.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 4;

// One phone may hold several tokens: its browser's, its Home Screen's.
const SCHEMA_V4 = `
ALTER TABLE devices RENAME TO devices_v3;
CREATE TABLE devices (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('phone', 'tablet', 'computer')),
  paired_at INTEGER NOT NULL,
  seen_at   INTEGER,
  address   TEXT
);
CREATE TABLE device_keys (
  token_hash TEXT PRIMARY KEY,
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  used_at    INTEGER NOT NULL
);
INSERT INTO devices (id, name, kind, paired_at, seen_at) SELECT id, name, kind, paired_at, seen_at FROM devices_v3;
INSERT INTO device_keys (token_hash, device_id, used_at) SELECT token_hash, id, COALESCE(seen_at, paired_at) FROM devices_v3;
DROP TABLE devices_v3;
`;

const SCHEMA_V3 = `
CREATE TABLE devices (
  id         TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('phone', 'tablet', 'computer')),
  paired_at  INTEGER NOT NULL,
  seen_at    INTEGER
);
CREATE TABLE user_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  state_json TEXT NOT NULL
);
`;

const SCHEMA_V2 = `
CREATE TABLE IF NOT EXISTS source_verifications (
  source TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  verified_at TEXT NOT NULL
);
`;

const SCHEMA_V1 = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE titles (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('live-action', 'animation')),
  code          TEXT UNIQUE,
  superseded_by TEXT REFERENCES titles(id),
  name_json     TEXT NOT NULL DEFAULT '{}',
  cast_json     TEXT NOT NULL DEFAULT '[]',
  series TEXT, studio TEXT, director TEXT,
  genres_json   TEXT NOT NULL DEFAULT '[]',
  release_date  TEXT,
  runtime_minutes INTEGER,
  cover_source TEXT, cover_work_id TEXT,
  still_source TEXT, still_work_id TEXT, still_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE works (
  source TEXT NOT NULL, work_id TEXT NOT NULL,
  title_id TEXT NOT NULL REFERENCES titles(id),
  role  TEXT NOT NULL CHECK (role IN ('video', 'metadata')),
  category TEXT NOT NULL,
  level INTEGER NOT NULL CHECK (level IN (1, 2)),
  code_given TEXT,
  name TEXT, name_lang TEXT, cast_json TEXT, series TEXT, studio TEXT, director TEXT, genres_json TEXT,
  release_date TEXT, duration_seconds INTEGER,
  has_cover INTEGER NOT NULL DEFAULT 0, still_count INTEGER NOT NULL DEFAULT 0,
  chapter_id TEXT, chapter_count INTEGER,
  seen_at TEXT NOT NULL, detail_at TEXT,
  PRIMARY KEY (source, work_id)
);
CREATE INDEX works_title ON works(title_id);
CREATE TABLE changes (
  revision INTEGER NOT NULL, title_id TEXT NOT NULL,
  PRIMARY KEY (revision, title_id)
);
CREATE TABLE source_health (
  source TEXT PRIMARY KEY,
  health TEXT NOT NULL CHECK (health IN ('ok', 'needs-verification', 'error', 'unknown')),
  problem TEXT CHECK (problem IN ('unreachable', 'timeout', 'blocked', 'outdated', 'unsupported')),
  checked_at TEXT
);
CREATE TABLE app_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  passcode_hash TEXT, length INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0, wait_until INTEGER NOT NULL DEFAULT 0
);
INSERT INTO meta (key, value) VALUES ('schema', '1'), ('revision', '0'), ('changes_from', '0'), ('codes', '');
INSERT INTO app_lock (id) VALUES (1);
`;

/** Migrations by the schema version they lead to. */
const MIGRATIONS: ReadonlyArray<readonly [number, string]> = [
  [1, SCHEMA_V1],
  [2, SCHEMA_V2],
  [3, SCHEMA_V3],
  [4, SCHEMA_V4],
];

export class StoreError extends Error {
  constructor(
    readonly code: 'JFOX_DB_NEWER',
    message: string,
  ) {
    super(message);
    this.name = 'StoreError';
  }
}

export type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;
  private depth = 0;

  constructor(readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      this.migrate();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private migrate(): void {
    const exists = this.db.prepare("SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    const current = exists ? Number(this.meta('schema')) : 0;
    if (current > SCHEMA_VERSION) throw new StoreError('JFOX_DB_NEWER', this.file + ' has schema ' + current + '; this JFox knows ' + SCHEMA_VERSION);
    for (const [version, sql] of MIGRATIONS) {
      if (version <= current) continue;
      this.transaction(() => {
        this.db.exec(sql);
        this.setMeta('schema', String(version));
      });
    }
  }

  /** Runs `body` in one BEGIN IMMEDIATE transaction (nested calls join the outer one). */
  transaction<T>(body: () => T): T {
    if (this.depth > 0) return body();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const result = body();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.depth--;
    }
  }

  meta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined;
    return row ? String(row.value) : undefined;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  all(sql: string, ...values: Array<string | number | null>): Row[] {
    return this.db.prepare(sql).all(...values) as Row[];
  }

  get(sql: string, ...values: Array<string | number | null>): Row | undefined {
    return this.db.prepare(sql).get(...values) as Row | undefined;
  }

  run(sql: string, ...values: Array<string | number | null>): void {
    this.db.prepare(sql).run(...values);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}
