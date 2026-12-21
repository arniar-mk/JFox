#!/usr/bin/env node
// Starts the tool the way the owner does (scripts/start.mjs), waits until the window reports
// ready, leaves it idle for a few seconds, and stops it again. The window opens without taking
// focus, on a temporary data folder, loads no site, and is gone when this script ends.
// Chromium's own network log of the idle start is read afterwards: it must show no request,
// no name lookup and no connection, i.e. the tool contacts nothing by itself.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jfox-owner-probe-smoke-'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let status = 1;
let idle = false;
try {
  const dry = spawnSync(process.execPath, [path.join(root, 'scripts', 'start.mjs'), '--dry-run'], { encoding: 'utf8' });
  const plan = dry.status === 0 ? JSON.parse(dry.stdout) : null;
  if (!plan || !fs.existsSync(plan.executable) || plan.app !== root) {
    throw new Error(`dry run failed: ${dry.stdout}${dry.stderr}`);
  }
  console.log(`PASS  launcher dry run: Electron ${plan.electron} at ${path.relative(root, plan.executable)}`);

  const netLog = path.join(dataDir, 'net-log.json');
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'start.mjs'), '--show-inactive', `--user-data-dir=${dataDir}`, `--log-net-log=${netLog}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));

  const deadline = Date.now() + 60000;
  while (!output.includes('[owner-probe] ready') && Date.now() < deadline && child.exitCode === null) await sleep(100);
  if (!output.includes('[owner-probe] ready')) throw new Error(`the window did not report ready:\n${output}`);
  console.log('PASS  real entry point: window ready');
  await sleep(5000);

  const running = spawnSync('pgrep', ['-f', dataDir], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).length;
  console.log(`${running > 0 ? 'PASS' : 'FAIL'}  Electron is running on the temporary data folder (${running} processes)`);

  child.kill('SIGTERM');
  const result = await Promise.race([exited, sleep(15000).then(() => null)]);
  if (!result) {
    child.kill('SIGKILL');
    throw new Error('the tool did not stop within 15 s of being asked to');
  }
  console.log('PASS  the tool stops when asked');
  await sleep(700);
  const left = spawnSync('pgrep', ['-fl', dataDir], { encoding: 'utf8' }).stdout.trim();
  if (left) throw new Error(`processes left behind:\n${left}`);
  console.log('PASS  no process left behind');

  const store = path.join(dataDir, 'records.json');
  const untouched = !fs.existsSync(store);
  console.log(`${untouched ? 'PASS' : 'FAIL'}  no records file is written when nothing was visited`);

  // The log can end without its closing brackets when the process is stopped; close it then.
  let text = fs.readFileSync(netLog, 'utf8').trim();
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    log = JSON.parse(`${text.replace(/,\s*$/, '')}]}`);
  }
  const sourceName = Object.fromEntries(Object.entries(log.constants.logSourceType).map(([name, id]) => [id, name]));
  const networkish = /URL_REQUEST|HOST_RESOLVER|DNS|SOCKET|CONNECT_JOB|HTTP_STREAM|HTTP2_SESSION|QUIC_SESSION$|WEB_SOCKET|PAC_FILE|CERT_VERIFIER/;
  const contacts = log.events.filter((event) => networkish.test(sourceName[event.source.type] ?? '') || event.params?.url || event.params?.host);
  idle = contacts.length === 0;
  console.log(`${idle ? 'PASS' : 'FAIL'}  idle start: Chromium's network log shows no request, lookup or connection (${log.events.length} events, ${contacts.length} network ones)`);
  if (!idle) console.log(JSON.stringify(contacts.slice(0, 5), null, 2));
  const noise = output.split('\n').filter((line) => line.trim() && !line.includes('[owner-probe] ready'));
  if (noise.length) console.log(`INFO  other output:\n${noise.join('\n')}`);
  status = running > 0 && untouched && idle ? 0 : 1;
} catch (error) {
  console.error(`FAIL  ${error.message}`);
} finally {
  fs.rmSync(dataDir, { recursive: true, force: true });
}
console.log(status === 0 ? 'launch smoke: PASS' : 'launch smoke: FAIL');
process.exit(status);
