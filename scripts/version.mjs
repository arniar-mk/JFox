#!/usr/bin/env node
// The version of JFox, in the three places that carry it.
//
//   node scripts/version.mjs 0.2.0            sets it
//   node scripts/version.mjs --check          fails when the places differ
//   node scripts/version.mjs --check 0.2.0    ... or when it is not this one (release.yml, with the tag)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The repository, the interface (what a phone shows as the version) and the app. */
const FILES = ['package.json', 'apps/ui/package.json', 'desktop/app/package.json'];
/** @param {string} file */
const path = (file) => fileURLToPath(new URL('../' + file, import.meta.url));
const VERSION = /^\d+\.\d+\.\d+$/;

const args = process.argv.slice(2);
const check = args[0] === '--check';
const wanted = check ? args[1] : args[0];
if ((!check && !wanted) || (wanted !== undefined && !VERSION.test(wanted))) {
  console.error('usage: node scripts/version.mjs <x.y.z> | --check [x.y.z]');
  process.exit(2);
}

if (!check) {
  for (const file of FILES) {
    const text = readFileSync(path(file), 'utf8');
    // The first "version" of a package.json is its own; the file's layout stays as it is.
    writeFileSync(path(file), text.replace(/^(\s*"version":\s*")[^"]*(")/m, `$1${wanted}$2`));
  }
}

const found = FILES.map((file) => [file, JSON.parse(readFileSync(path(file), 'utf8')).version]);
const expected = wanted ?? found[0]?.[1];
const wrong = found.filter(([, version]) => version !== expected);
for (const [file, version] of wrong) console.error(`${file} has version ${version}, not ${expected}`);
if (wrong.length > 0) process.exit(1);
console.log(expected);
