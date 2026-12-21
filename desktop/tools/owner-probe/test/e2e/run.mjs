#!/usr/bin/env node
// Runs the end-to-end check: starts Electron on test/e2e (hidden windows, local test server only),
// then starts it a second time on the same data folder to check what survives a restart.
//
//   node test/e2e/run.mjs             both phases
//   node test/e2e/run.mjs --keep      keep the temporary folder (export files, results)
//   node test/e2e/run.mjs --shot=FILE also save a picture of the toolbar page, drawn off screen
//                                     (add --theme=light or --theme=dark to choose the appearance)

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const electron = require('electron');
const keep = process.argv.includes('--keep');
const shot = process.argv.find((arg) => arg.startsWith('--shot='))?.slice('--shot='.length) ?? '';
const theme = process.argv.find((arg) => arg.startsWith('--theme='))?.slice('--theme='.length) ?? '';
const TIMEOUT_MS = 180000;

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jfox-owner-probe-e2e-'));

function runPhase(phase) {
  return new Promise((resolve) => {
    const env = { ...process.env, JFOX_PROBE_E2E_DIR: workDir, JFOX_PROBE_E2E_PHASE: String(phase) };
    delete env.ELECTRON_RUN_AS_NODE;
    if (shot && phase === 1) env.JFOX_PROBE_E2E_SHOT = path.resolve(shot);
    else delete env.JFOX_PROBE_E2E_SHOT;
    if (theme) env.JFOX_PROBE_E2E_THEME = theme;
    const child = spawn(electron, [here], { env, stdio: ['ignore', 'inherit', 'inherit'] });
    const timer = setTimeout(() => {
      console.error(`phase ${phase}: no result after ${TIMEOUT_MS / 1000} s, stopping Electron`);
      child.kill('SIGKILL');
    }, TIMEOUT_MS);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: signal ? 1 : (code ?? 1), pid: child.pid });
    });
  });
}

/**
 * After Electron has quit: nothing a test page left behind (cookie names, storage keys, host
 * names, addresses) may be found in any file of the data folder except the probe's own records.
 */
function siteTraces() {
  const markers = ['jfox_test', 'jfox_pass', 'jfox-reload', 'jfox-probe.test', '127.0.0.1', 'with-widget', '/normal'];
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue; // Chromium's own lock files
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name !== 'records.json') {
        const text = fs.readFileSync(full).toString('latin1');
        for (const marker of markers) {
          if (text.includes(marker)) found.push(`${path.relative(workDir, full)}: ${marker}`);
        }
      }
    }
  };
  walk(path.join(workDir, 'user-data'));
  return found;
}

function leftovers() {
  // Processes of this run carry the temporary folder in their command line (--user-data-dir).
  const found = spawnSync('pgrep', ['-fl', workDir], { encoding: 'utf8' });
  return found.stdout.trim();
}

let status = 0;
try {
  for (const phase of [1, 2]) {
    console.log(`\n===== owner-probe e2e, phase ${phase}${phase === 2 ? ' (after a restart)' : ''} =====`);
    const { code } = await runPhase(phase);
    if (code !== 0) status = 1;
    const file = path.join(workDir, `results-phase-${phase}.json`);
    if (!fs.existsSync(file)) {
      console.error(`phase ${phase}: Electron ended without writing results`);
      status = 1;
    }
    const traces = siteTraces();
    console.log(`${traces.length ? 'FAIL' : 'PASS'}  after quitting: no trace of the visited pages on disk outside the records file${traces.length ? `  [${traces.join('; ')}]` : ''}`);
    if (traces.length) status = 1;
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  const left = leftovers();
  if (left) {
    console.error(`processes of this run are still alive:\n${left}`);
    status = 1;
  } else {
    console.log('\nno process of this run is left');
  }
} finally {
  if (keep) console.log(`kept: ${workDir}`);
  else fs.rmSync(workDir, { recursive: true, force: true });
}
console.log(status === 0 ? 'owner-probe e2e: PASS' : 'owner-probe e2e: FAIL');
process.exit(status);
