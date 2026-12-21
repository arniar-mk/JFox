#!/usr/bin/env node
// One command to start the owner probe:   node scripts/start.mjs      (or: npm start)
//
// It installs the one dependency (Electron, pinned) into THIS folder if it is missing, checks
// that the Electron runtime is complete, and opens the window. It installs nothing anywhere else.
//
//   --dry-run        print what would be started and exit
//   anything else    is passed on to the tool (for example --show-inactive)

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const wanted = pkg.devDependencies.electron;
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const passOn = args.filter((arg) => arg !== '--dry-run');

function fail(message) {
  console.error(`\n[owner-probe] ${message}\n`);
  process.exit(1);
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  fail(`需要 Node.js 22.12 或更新的版本，当前是 ${process.versions.node}。`);
}

function installedElectronVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

if (installedElectronVersion() !== wanted) {
  console.log(`[owner-probe] 首次启动：正在把 Electron ${wanted} 安装到本工具自己的文件夹里（只需一次）…`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['install', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0 || installedElectronVersion() !== wanted) {
    fail('安装依赖失败。请检查网络后重试；本工具只在自己的文件夹里安装，不会改动系统。');
  }
}

// Asking the package for its path also downloads and unpacks the runtime on first use.
let electronPath;
try {
  electronPath = require('electron');
} catch (error) {
  fail(
    `Electron 运行时下载或解包失败：${error.message}\n` +
      '可以设置环境变量 ELECTRON_MIRROR 换用镜像，或设置 HTTPS_PROXY 后重试。',
  );
}

// The macOS runtime is an application bundle whose frameworks are reached through links. This
// folder may sit on a volume that cannot keep links (exFAT on another system, a plain copy), so
// the bundle is checked instead of trusted.
function runtimeProblem() {
  if (!fs.existsSync(electronPath)) return { missing: true, text: `找不到 Electron 的可执行文件：${electronPath}` };
  if (process.platform !== 'darwin') return null;
  const contents = path.resolve(path.dirname(electronPath), '..');
  const framework = path.join(contents, 'Frameworks', 'Electron Framework.framework');
  for (const entry of ['Electron Framework', 'Resources', path.join('Versions', 'Current')]) {
    try {
      fs.statSync(path.join(framework, entry)); // follows the link; throws when it is broken
    } catch {
      return { missing: false, text: `Electron 运行时不完整（${path.join(framework, entry)} 无法读取）` };
    }
  }
  return null;
}

const problem = runtimeProblem();
if (problem?.missing) {
  fail(
    `${problem.text}。\n` +
      (process.env.ELECTRON_OVERRIDE_DIST_PATH
        ? '环境变量 ELECTRON_OVERRIDE_DIST_PATH 指向的文件夹里没有 Electron，请检查它。'
        : '请删除本文件夹里的 node_modules/electron 后重新运行本命令，它会重新安装。'),
  );
} else if (problem) {
  fail(
    `${problem.text}。\n` +
      '这通常是因为所在的磁盘不能保存链接文件。解决办法：把一份解包好的 Electron ' +
      `${wanted} 放在电脑内置磁盘上，然后用环境变量 ELECTRON_OVERRIDE_DIST_PATH 指向它所在的文件夹再启动。`,
  );
}

// A shell that was started from an Electron-based editor can carry this variable; with it set,
// the runtime would behave as plain Node and no window would open.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

if (dryRun) {
  console.log(JSON.stringify({ electron: wanted, executable: electronPath, app: root, args: passOn }, null, 2));
  process.exit(0);
}

const child = spawn(electronPath, [root, ...passOn], { stdio: 'inherit', env });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
child.on('error', (error) => fail(`无法启动 Electron：${error.message}`));
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
