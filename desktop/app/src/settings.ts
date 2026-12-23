// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// <userData>/config.json: what the shell must know before the backend exists.
//
//   port      the loopback port, chosen once and kept, because the UI's local store is
//             tied to the origin http://127.0.0.1:<port>. When it is taken at a later
//             start, the backend moves to another one, which is kept in turn (see
//             usablePort in backend.ts). It is from the dynamic range 49152-65535,
//             which does not contain 8787.
//   network   { proxyUrl } an HTTP proxy for every source request, or absent for direct
//             connections. It stays here: it is needed before the backend starts, and
//             jfox.sqlite (milestone M8: title index, source health, app lock) is the
//             backend's own.
//
// This module does not import 'electron'.
import { randomInt } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname } from 'node:path';

export const PORT_MIN = 49152;
export const PORT_MAX = 65535;
/** The owner's own upstream instance listens here. Outside the range above; refused anyway. */
export const RESERVED_PORT = 8787;

export interface ShellSettings {
  port: number;
  network?: { proxyUrl?: string };
}

export class SettingsError extends Error {
  constructor(
    readonly code: 'CONFIG_INVALID' | 'NO_FREE_PORT',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SettingsError';
  }
}

export const validPort = (port: unknown): port is number => Number.isInteger(port) && (port as number) >= PORT_MIN && (port as number) <= PORT_MAX && port !== RESERVED_PORT;

/** True when this process can listen on 127.0.0.1:<port> right now: no other program does, and the system has not reserved it. */
export function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** A free port from the dynamic range. `pick` is replaceable for tests. */
export async function choosePort(pick: () => number = () => randomInt(PORT_MIN, PORT_MAX + 1), isFree: (port: number) => Promise<boolean> = portIsFree): Promise<number> {
  for (let attempt = 0; attempt < 64; attempt++) {
    const port = pick();
    if (validPort(port) && (await isFree(port))) return port;
  }
  throw new SettingsError('NO_FREE_PORT', 'no free loopback port found in ' + PORT_MIN + '-' + PORT_MAX);
}

function parse(raw: string, file: string): ShellSettings {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new SettingsError('CONFIG_INVALID', file + ' is not JSON', { cause: error });
  }
  const record = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  if (!record || !validPort(record.port)) throw new SettingsError('CONFIG_INVALID', file + ' has no usable "port" (an integer from ' + PORT_MIN + ' to ' + PORT_MAX + ')');
  const settings: ShellSettings = { port: record.port };
  const network = record.network;
  if (network !== undefined) {
    const proxyUrl = network && typeof network === 'object' ? (network as Record<string, unknown>).proxyUrl : undefined;
    if (proxyUrl !== undefined && (typeof proxyUrl !== 'string' || !/^https?:\/\//.test(proxyUrl))) throw new SettingsError('CONFIG_INVALID', file + ': network.proxyUrl must be an http:// or https:// address');
    if (typeof proxyUrl === 'string') settings.network = { proxyUrl };
  }
  return settings;
}

export async function saveSettings(file: string, settings: ShellSettings): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = file + '.' + process.pid + '.tmp';
  await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, file);
}

/**
 * Reads the settings, or on the first launch chooses the port and writes them. A file
 * that exists but cannot be used is an error, never silently replaced.
 */
export async function loadSettings(file: string): Promise<{ settings: ShellSettings; created: boolean }> {
  let raw: string | undefined;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (raw !== undefined) return { settings: parse(raw, file), created: false };
  const settings: ShellSettings = { port: await choosePort() };
  await saveSettings(file, settings);
  return { settings, created: true };
}

/** Keeps another port, a free one, in place of the one in the file. */
export async function moveToFreePort(file: string): Promise<ShellSettings> {
  const { settings } = await loadSettings(file);
  const moved: ShellSettings = { ...settings, port: await choosePort() };
  await saveSettings(file, moved);
  return moved;
}
