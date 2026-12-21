// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The health of each source (spec M8 2.2, 5.5), in jfox.sqlite. Written only from what a
// source call answered (a call that runs a plugin on this request) and by R14's check;
// never from discovery, whose statuses upstream replays from its cache, and never from
// content, which asks no plugin.
//
// Three listeners: `changed` when health or problem differ from before (the `sources`
// event); `turnedBad` when a source goes from ok or unknown to needs-verification or error
// (its cached streams would no longer play: internal invalidation, spec M8 3.4); and
// `turnedGood` when it goes from needs-verification or error back to ok (what was cached
// while it failed lacks what it gives).
//
// This module does not import 'electron'.
import type { Outcome, SourceProblem } from './errors.js';
import type { Store } from './store.js';
import type { SourceHealth } from './types.js';

export interface HealthState {
  readonly health: SourceHealth;
  readonly problem: SourceProblem | null;
  readonly checkedAt: string | null;
}

export interface HealthListener {
  changed(source: string): void;
  turnedBad(source: string): void;
  turnedGood(source: string): void;
}

const BAD = new Set<SourceHealth>(['needs-verification', 'error']);

export class HealthStore {
  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly listener: HealthListener,
  ) {}

  get(source: string): HealthState | undefined {
    const row = this.store.get('SELECT health, problem, checked_at FROM source_health WHERE source = ?', source);
    if (!row) return undefined;
    return { health: row.health as SourceHealth, problem: (row.problem as SourceProblem | null) ?? null, checkedAt: (row.checked_at as string | null) ?? null };
  }

  /** A source call answered 2xx. */
  ok(source: string): void {
    this.write(source, 'ok', null);
  }

  /** A source call failed: what the failure means for the source's health (spec M8 2.2). */
  failed(source: string, outcome: Outcome): void {
    if (outcome.kind === 'verification') this.write(source, 'needs-verification', null);
    else if (outcome.kind === 'problem') this.write(source, 'error', outcome.problem);
  }

  /** R14 made no probe: the health stays as it is (unknown without a row), checked now. */
  checkedWithoutProbe(source: string): void {
    const before = this.get(source);
    this.write(source, before?.health ?? 'unknown', before?.problem ?? null);
  }

  forget(source: string): void {
    this.store.run('DELETE FROM source_health WHERE source = ?', source);
  }

  private write(source: string, health: SourceHealth, problem: SourceProblem | null): void {
    const before = this.get(source);
    this.store.run(
      'INSERT INTO source_health (source, health, problem, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(source) DO UPDATE SET health = excluded.health, problem = excluded.problem, checked_at = excluded.checked_at',
      source,
      health,
      problem,
      new Date(this.now()).toISOString(),
    );
    const was = before?.health ?? 'unknown';
    if (!BAD.has(was) && BAD.has(health)) this.listener.turnedBad(source);
    if (BAD.has(was) && health === 'ok') this.listener.turnedGood(source);
    if (was !== health || (before?.problem ?? null) !== problem) this.listener.changed(source);
  }
}
