#!/usr/bin/env node
// Lists what upstream changed in the files JFox vendors (or replaces) between the pinned
// commit and a newer one: commits, lines and bytes per file, whether each patch would
// still apply, and files that appeared or disappeared in the vendored packages.
// It changes nothing in backend/ and nothing in the lock.
//
//   node scripts/upstream-drift.mjs                         pin .. main (of the bare copy)
//   node scripts/upstream-drift.mjs --to <commit-ish>       pin .. <commit-ish>
//   node scripts/upstream-drift.mjs --from <a> --to <b>     any two commits
//   node scripts/upstream-drift.mjs --fetch <clone-or-url>  first update the bare copy from there
//   node scripts/upstream-drift.mjs --json                  machine-readable
//
// The bare copy (desktop/.upstream) only knows the commits it was given. To look at newer
// upstream commits, pass --fetch with a local clone or the repository address.
import { formatNumber, sha256 } from './lib/fsx.mjs';
import { blobExists, commitInfo, ensureBareCopy, git, listTree, resolveCommit, showBlob } from './lib/upstream-git.mjs';
import { FILES, NOT_CARRIED_OVER, UPSTREAM, localPath } from './upstream/manifest.mjs';
import { applyPatch, patchById } from './upstream/patches.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const json = args.includes('--json');

try {
  ensureBareCopy(process.env.JFOX_UPSTREAM_SOURCE);
  const fetchFrom = option('--fetch');
  if (fetchFrom) {
    // Only branch heads and tags are copied; the source is read, never written.
    git(['fetch', '--quiet', fetchFrom, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*'], { stdio: ['ignore', 'inherit', 'inherit'] });
  }
  const from = resolveCommit(option('--from') ?? UPSTREAM.commit);
  const to = resolveCommit(option('--to') ?? 'main');
  const fromInfo = commitInfo(from);
  const toInfo = commitInfo(to);
  const between = Number(git(['rev-list', '--count', from + '..' + to]).toString().trim());
  const behind = Number(git(['rev-list', '--count', to + '..' + from]).toString().trim());

  const report = {
    from: fromInfo,
    to: toInfo,
    commitsBetween: between,
    notAncestor: behind > 0,
    files: [],
    added: [],
    removed: [],
    pluginCompatibility: undefined,
  };

  for (const file of FILES) {
    const path = file.upstream;
    const before = blobExists(from, path) ? showBlob(from, path) : undefined;
    const after = blobExists(to, path) ? showBlob(to, path) : undefined;
    if (before && after && before.equals(after)) continue;
    if (!before && !after) continue;
    const commits = git(['log', '--format=%h %cs %s', from + '..' + to, '--', path]).toString('utf8').trim().split('\n').filter(Boolean);
    // Changed lines and the bytes on them, from a zero-context diff.
    const change = { linesAdded: 0, linesRemoved: 0, bytesAdded: 0, bytesRemoved: 0 };
    for (const line of git(['diff', '--no-color', '--no-ext-diff', '-U0', from, to, '--', path]).toString('utf8').split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) {
        change.linesAdded++;
        change.bytesAdded += Buffer.byteLength(line) - 1;
      } else if (line.startsWith('-')) {
        change.linesRemoved++;
        change.bytesRemoved += Buffer.byteLength(line) - 1;
      }
    }
    const entry = {
      upstream: path,
      local: localPath(file),
      status: file.status,
      ...(file.patch ? { patch: file.patch } : {}),
      commits,
      ...change,
      bytesBefore: before?.length ?? null,
      bytesAfter: after?.length ?? null,
    };
    if (!after) entry.deleted = true;
    if (file.status === 'patched' && after) {
      try {
        applyPatch(patchById(file.patch), after.toString('utf8'), sha256);
        entry.patchApplies = true;
      } catch (error) {
        entry.patchApplies = false;
        entry.patchProblem = String(error.message).split('\n')[0];
      }
    }
    report.files.push(entry);
  }

  // Files that came or went in the directories JFox takes whole.
  const listed = new Set([...FILES.map((file) => file.upstream), ...NOT_CARRIED_OVER.map((file) => file.upstream)]);
  const directories = [
    'clients/web/packages/source-contract/',
    'clients/web/packages/source-runtime/',
    'clients/web/packages/source-host/',
    'clients/web/packages/domain-model/',
    'clients/web/apps/source-runner/',
    'clients/web/apps/browser-worker/',
  ];
  for (const directory of directories) {
    const before = new Set(listTree(from, directory));
    const after = new Set(listTree(to, directory));
    for (const path of after) if (!before.has(path) && !listed.has(path)) report.added.push(path);
    for (const path of before) if (!after.has(path) && listed.has(path)) report.removed.push(path);
  }

  const versionAt = (commit) => /^version:\s*(\d+\.\d+\.\d+)/m.exec(showBlob(commit, UPSTREAM.pluginCompatSource).toString('utf8'))?.[1];
  report.pluginCompatibility = { from: versionAt(from), to: versionAt(to) };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  console.log('Upstream drift for ' + UPSTREAM.name);
  console.log('  from ' + fromInfo.hash.slice(0, 12) + '  ' + fromInfo.date + '  ' + fromInfo.subject.slice(0, 70) + (from === UPSTREAM.commit ? '  (pin)' : ''));
  console.log('  to   ' + toInfo.hash.slice(0, 12) + '  ' + toInfo.date + '  ' + toInfo.subject.slice(0, 70));
  console.log('  ' + between + ' commit(s) in between' + (report.notAncestor ? '; NOTE: "from" is not an ancestor of "to" (' + behind + ' commit(s) only on the "from" side)' : ''));
  console.log('  plugin compatibility version: ' + report.pluginCompatibility.from + (report.pluginCompatibility.from === report.pluginCompatibility.to ? ' (unchanged)' : ' -> ' + report.pluginCompatibility.to));
  console.log('');
  if (!report.files.length && !report.added.length && !report.removed.length) {
    console.log('No vendored or replaced file changed.');
    process.exit(0);
  }
  const commits = new Set();
  let bytes = 0;
  for (const entry of report.files) {
    bytes += entry.bytesAdded + entry.bytesRemoved;
    for (const commit of entry.commits) commits.add(commit.split(' ')[0]);
    console.log(entry.status.padEnd(10) + ' ' + entry.upstream + (entry.deleted ? '  DELETED UPSTREAM' : ''));
    console.log(
      '           ' + entry.commits.length + ' commit(s); lines +' + entry.linesAdded + ' -' + entry.linesRemoved + '; bytes +' + formatNumber(entry.bytesAdded) + ' -' + formatNumber(entry.bytesRemoved) +
        '; file size ' + formatNumber(entry.bytesBefore ?? 0) + ' -> ' + formatNumber(entry.bytesAfter ?? 0),
    );
    if (entry.patch) console.log('           patch ' + entry.patch + (entry.patchApplies ? ' still applies' : ' NO LONGER APPLIES: ' + entry.patchProblem));
    if (entry.status === 'stub') console.log('           JFox replaces this file: check that the stub still has the export names and shapes its importers use');
    for (const commit of entry.commits.slice(0, 8)) console.log('             ' + commit.slice(0, 110));
    if (entry.commits.length > 8) console.log('             ... ' + (entry.commits.length - 8) + ' more');
  }
  if (report.added.length) {
    console.log('');
    console.log('New upstream files in vendored packages (not in manifest.mjs):');
    for (const path of report.added) console.log('  + ' + path);
  }
  if (report.removed.length) {
    console.log('');
    console.log('Listed files that no longer exist upstream:');
    for (const path of report.removed) console.log('  - ' + path);
  }
  console.log('');
  console.log(
    report.files.length + ' of ' + FILES.length + ' listed files changed, in ' + commits.size + ' distinct commit(s); ' + formatNumber(bytes) + ' bytes on changed lines; ' +
      report.files.filter((entry) => entry.patchApplies === false).length + ' patch(es) need rework',
  );
} catch (error) {
  console.error('ERROR ' + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
