#!/usr/bin/env node
// pnpm app:dev [--mock] [--keep | --user-data <dir>] [--debug-page] [--proxy <url>] [--no-build] [--background]
//
// Starts the JFox desktop app in development: builds what is missing (backend, core,
// shell, runner lock, UI build), then runs Electron with desktop/app. Ctrl-C (or closing
// the app) stops everything it started.
//
//   (no option)      a fresh, empty data directory, removed at exit: a first launch,
//                    zero sources
//   --mock           also start the local mock source (tools/mock-source) inside the app
//                    and make it the only network sources can reach; the debug page opens
//                    with the mock repository address filled in. Always a fresh directory.
//   --keep           keep the data between runs, in <system temp>/jfox-app-dev
//   --user-data <d>  use <d> as the app's userData
//   --debug-page     open the developer debug page at start (Develop > Debug Page, or
//                    Cmd/Ctrl+Shift+D, opens it later)
//   --proxy <url>    an HTTP proxy for source requests, for this run
//   --no-build       start what is built; do not run tsc
//   --background     windows are created but never shown, no Dock icon (scripted smoke checks)
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { freshDirectory, prepare, removeDirectory, startApp } from './lib.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const at = args.indexOf(name);
  const inline = args.find((item) => item.startsWith(name + '='));
  if (inline) return inline.slice(name.length + 1);
  return at >= 0 ? args[at + 1] : undefined;
};
if (flag('--help') || flag('-h')) {
  console.log('usage: pnpm app:dev [--mock] [--keep | --user-data <dir>] [--debug-page] [--proxy <url>] [--no-build] [--background]');
  process.exit(0);
}
const mock = flag('--mock');
if (mock && (flag('--keep') || value('--user-data'))) {
  console.error('--mock always runs on a fresh data directory, so that the mock plugin never lands in a kept one. Leave out --keep and --user-data.');
  process.exit(1);
}

try {
  prepare({ build: !flag('--no-build') });
} catch (error) {
  console.error('[jfox] ' + error.message);
  process.exit(1);
}

let userData = value('--user-data');
let throwAway;
if (!userData) {
  if (flag('--keep')) userData = join(tmpdir(), 'jfox-app-dev');
  else userData = throwAway = freshDirectory('app-dev');
}
console.log('[jfox] user data: ' + userData + (throwAway ? ' (empty; removed at exit)' : ''));

const appArgs = ['--jfox-user-data=' + userData];
if (mock) appArgs.push('--jfox-mock');
if (flag('--debug-page')) appArgs.push('--jfox-debug-page');
const proxy = value('--proxy');
if (proxy) appArgs.push('--jfox-proxy=' + proxy);
if (flag('--background')) appArgs.push('--jfox-background');

const { exited } = startApp(appArgs);
const { code, signal } = await exited;
if (throwAway) removeDirectory(throwAway);
process.exit(code ?? (signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1));
