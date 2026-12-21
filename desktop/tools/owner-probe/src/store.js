'use strict';

// The records file. It lives in the tool's own data folder on this computer and nowhere else.
// It holds exactly what the results panel shows: no URL, no page title, no proxy address, and a
// host name only for visits made while "record host names" was ticked.

const fs = require('node:fs');
const path = require('node:path');

const VERSION = 1;

/**
 * @param {string} file
 * @returns {{runs: number, records: object[]}}
 */
function loadStore(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { runs: 0, records: [] };
    throw error;
  }
  try {
    const data = JSON.parse(text);
    if (data?.version !== VERSION || !Array.isArray(data.records) || !Number.isInteger(data.runs)) {
      throw new Error('unknown shape');
    }
    const records = data.records.filter(
      (record) => record && Number.isInteger(record.seq) && Number.isInteger(record.attempt),
    );
    return { runs: data.runs, records };
  } catch {
    // Keep the unreadable file for the owner instead of overwriting it.
    const kept = `${file}.unreadable-${Date.now()}`;
    try {
      fs.renameSync(file, kept);
    } catch {
      /* nothing more to do */
    }
    return { runs: 0, records: [] };
  }
}

/** Writes next to the target and renames, so a crash never leaves half a file. */
function saveStore(file, { runs, records }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ version: VERSION, runs, records }, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(temporary, file);
}

module.exports = { loadStore, saveStore, VERSION };
