import { describe, expect, it } from 'vitest';
import readme from '../README.md?raw';
import * as library from '../src/index';

/*
 * The README states numbers that the code defines: they must agree, and the
 * measured section must hold measurements, not the template it started from.
 */

/** The rows of the "Constants" table: the names in the first cell, the values in the second. */
function constantsTable(text: string): Array<{ names: string[]; values: string[] }> {
  const section = text.split(/^## Constants$/m)[1]?.split(/^## /m)[0] ?? '';
  const rows: Array<{ names: string[]; values: string[] }> = [];
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 4 || !cells[1]!.startsWith('`')) continue;
    const names = [...cells[1]!.matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map((match) => match[1]!);
    // Values are separated by commas outside brackets: "16, [300, 3000]".
    const values: string[] = [];
    let depth = 0;
    let current = '';
    for (const char of cells[2]!) {
      if (char === '[') depth++;
      if (char === ']') depth--;
      if (char === ',' && depth === 0) {
        values.push(current.trim());
        current = '';
      } else current += char;
    }
    values.push(current.trim());
    rows.push({ names, values });
  }
  return rows;
}

/** "60 000" → 60000, "8000 Hz" → 8000, "[300, 3000]" → [300, 3000]. */
function readValue(text: string): unknown {
  const bare = text.replace(/\s*Hz$/, '');
  if (bare.startsWith('[')) return bare.slice(1, -1).split(',').map(readValue);
  return Number(bare.replace(/\s/g, ''));
}

describe('README', () => {
  it('holds measurements, not the placeholders of its template', () => {
    expect(readme).not.toMatch(/\bREPORT_[A-Z]+\b/);
    expect(readme).toMatch(/^Machine: .+\d/m);
    for (const heading of ['### Whole file', '### A different film', '### Speed']) expect(readme).toContain(heading);
  });

  it('lists every exported constant with the value the code gives it', () => {
    const rows = constantsTable(readme);
    const listed = new Map<string, unknown>();
    for (const { names, values } of rows) {
      expect(values, names.join(', ')).toHaveLength(names.length);
      names.forEach((name, i) => listed.set(name, readValue(values[i]!)));
    }
    const exported = Object.entries(library).filter(([name]) => /^[A-Z][A-Z0-9_]+$/.test(name));
    expect(exported.length).toBeGreaterThan(35);
    for (const [name, value] of exported) {
      expect(listed.has(name), `${name} is not in the table`).toBe(true);
      expect(listed.get(name), name).toEqual(value);
    }
    expect(listed.size).toBe(exported.length);
  });
});
