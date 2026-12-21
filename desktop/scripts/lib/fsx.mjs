// Small file helpers shared by the desktop scripts.
//
// This repository lives on an exFAT volume. macOS writes an AppleDouble sidecar
// ("._name") next to files there, and there are no hard links. Every helper here
// skips sidecars and copies real bytes; nothing creates a link of any kind.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of desktop/. */
export const desktopRoot = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** AppleDouble sidecars and Finder droppings are never content. */
export const isSidecar = (name) => name.startsWith('._') || name === '.DS_Store';

export const toPosix = (path) => path.split(sep).join('/');

/** Path relative to desktop/, always with forward slashes. */
export const rel = (path) => toPosix(relative(desktopRoot, path));

/**
 * Every regular file below `directory`, sorted, as absolute paths.
 * `skipDirectory(name, absolutePath)` prunes whole directories.
 */
export function walk(directory, skipDirectory = () => false) {
  const found = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (isSidecar(entry.name)) continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirectory(entry.name, path)) visit(path);
      } else if (entry.isFile()) {
        found.push(path);
      } else if (entry.isSymbolicLink()) {
        // Follow links read-only (Electron.app has some); never create one.
        const info = statSync(path, { throwIfNoEntry: false });
        if (info?.isDirectory()) {
          if (!skipDirectory(entry.name, path)) visit(path);
        } else if (info?.isFile()) {
          found.push(path);
        }
      }
    }
  };
  if (existsSync(directory)) visit(directory);
  return found;
}

/** Write only when the bytes differ, so unchanged files keep their mtime. Returns true when written. */
export function writeIfChanged(path, data) {
  const next = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (existsSync(path) && lstatSync(path).isFile() && readFileSync(path).equals(next)) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, next);
  return true;
}

/**
 * Copy a directory tree as real files (links are dereferenced, sidecars skipped).
 * The destination is replaced. Returns the number of files and bytes copied.
 */
export function copyTree(source, destination, { skipDirectory = () => false, skipFile = () => false } = {}) {
  rmSync(destination, { recursive: true, force: true });
  let files = 0;
  let bytes = 0;
  for (const file of walk(source, skipDirectory)) {
    if (skipFile(file)) continue;
    const target = join(destination, relative(source, file));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
    files++;
    bytes += statSync(file).size;
  }
  return { files, bytes };
}

export function removeTree(path) {
  rmSync(path, { recursive: true, force: true });
}

export const countLines = (buffer) => {
  if (!buffer.length) return 0;
  let lines = 0;
  for (const byte of buffer) if (byte === 10) lines++;
  return buffer[buffer.length - 1] === 10 ? lines : lines + 1;
};

export const formatNumber = (value) => value.toLocaleString('en-US');
