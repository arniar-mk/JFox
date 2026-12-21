// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The files the loopback application serves outside /api/: the UI build, the hls.js
// files the UI plays HLS with, the backend's identity, and in development the debug page.
//
//   /                       the UI build (apps/ui/dist/index.html), or a placeholder page
//   /assets/...             files of the UI build
//   /__jfox/env.json        {"backend":"jfox","version":1}: this page was served by JFox (S1)
//   /__jfox/vendor/hls/...  hls.min.js and hls.worker.js      (every build)
//   /__jfox/debug/...       the developer debug page          (development only)
//
// The UI build belongs to another team and may be replaced at any moment (their build
// swaps the whole directory), so nothing is cached: every request looks at the disk, and
// when index.html is not there the placeholder is served instead.
//
// Only regular files below the configured roots are served. A path with a segment that
// starts with a dot is refused: that covers "..", dot files and the "._name" sidecars
// macOS writes on the exFAT volume this repository lives on.
//
// This module does not import 'electron'.
import { lstat, readFile, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.wasm': 'application/wasm',
};

/** The only two files of the hls.js package that are served. */
const HLS_FILES = new Set(['hls.min.js', 'hls.worker.js']);
/** S1 (spec M8 6): what a page asks to learn that JFox served it. */
export const BACKEND_ENV = Object.freeze({ backend: 'jfox', version: 1 });

export interface StaticOptions {
  /** The UI build directory (apps/ui/dist). It may be missing or disappear. */
  uiDir: string | undefined;
  /** The shell's own static files (app/static): placeholder.html and debug/. */
  shellDir: string;
  /** Where hls.min.js and hls.worker.js are: dist/ of the hls.js package, or the packaged copy. */
  hlsDir: string | undefined;
  /** Serve the developer debug page. */
  debug: boolean;
}

export interface StaticFiles {
  /** The handler for GET and HEAD requests outside /api/ that no route matched. */
  handle(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply>;
  /** What '/' is answered with right now. */
  uiState(): Promise<'ui-build' | 'placeholder'>;
  /** Number of answered requests per path (for tests and the debug page). */
  hits(): Record<string, number>;
}

/**
 * The decoded segments of a request path, or undefined when the path is not one this
 * server will look for on disk.
 */
export function safeSegments(urlPath: string): string[] | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\')) return undefined;
  const segments = decoded.split('/').slice(1);
  if (segments.at(-1) === '') segments.pop();
  for (const segment of segments) {
    if (segment === '' || segment.startsWith('.') || segment.includes(':')) return undefined;
  }
  return segments;
}

/** The bytes of a regular file strictly inside `root`, or undefined. Links that leave the root are refused. */
async function readInside(root: string, segments: string[]): Promise<Buffer | undefined> {
  if (!segments.length) return undefined;
  const target = join(root, ...segments);
  try {
    const info = await lstat(target);
    if (!info.isFile()) return undefined;
    const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
    if (!realTarget.startsWith(realRoot + sep)) return undefined;
    return await readFile(realTarget);
  } catch {
    return undefined;
  }
}

export function createStaticFiles(options: StaticOptions): StaticFiles {
  const counts = new Map<string, number>();
  const send = (request: FastifyRequest, reply: FastifyReply, status: number, type: string, body: Buffer | string) => {
    const path = request.url.split('?')[0] ?? '';
    if (counts.has(path) || counts.size < 256) counts.set(path, (counts.get(path) ?? 0) + 1);
    // The files change under a running app (a new UI build); the page must not keep an old one.
    return reply.code(status).type(type).header('cache-control', 'no-cache').send(body);
  };
  const missing = (request: FastifyRequest, reply: FastifyReply) =>
    reply
      .code(404)
      .header('cache-control', 'no-store')
      .send({ error: { code: 'NOT_FOUND', messageKey: 'error.not_found', retryable: false, requestId: request.id, operation: request.url.split('?')[0], causeCategory: 'not_found' } });
  const typeOf = (name: string) => TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream';

  const uiIndex = async () => (options.uiDir ? readInside(options.uiDir, ['index.html']) : undefined);
  const placeholder = async () => (await readInside(options.shellDir, ['placeholder.html'])) ?? Buffer.from('<!doctype html><meta charset="utf-8"><title>JFox</title><p>JFox</p>');

  return {
    async handle(request, reply) {
      const segments = safeSegments(request.url.split('?')[0] ?? '');
      if (!segments) return missing(request, reply);

      if (segments[0] === '__jfox') {
        if (segments.length === 2 && segments[1] === 'env.json') {
          return reply.code(200).type(TYPES['.json'] ?? 'application/json').header('cache-control', 'no-store').send(JSON.stringify(BACKEND_ENV));
        }
        if (segments[1] === 'debug' && options.debug) {
          const rest = segments.slice(2);
          const file = await readInside(join(options.shellDir, 'debug'), rest.length ? rest : ['index.html']);
          return file ? send(request, reply, 200, typeOf(rest.at(-1) ?? 'index.html'), file) : missing(request, reply);
        }
        if (segments[1] === 'vendor' && segments[2] === 'hls' && segments.length === 4 && options.hlsDir && HLS_FILES.has(segments[3] ?? '')) {
          const file = await readInside(options.hlsDir, [segments[3] ?? '']);
          return file ? send(request, reply, 200, typeOf(segments[3] ?? ''), file) : missing(request, reply);
        }
        return missing(request, reply);
      }

      const index = await uiIndex();
      if (!index) {
        // No UI build: one page says so. Nothing else exists.
        return segments.length === 0 ? send(request, reply, 200, TYPES['.html'] ?? 'text/html', await placeholder()) : missing(request, reply);
      }
      if (segments.length === 0) return send(request, reply, 200, TYPES['.html'] ?? 'text/html', index);
      const file = options.uiDir ? await readInside(options.uiDir, segments) : undefined;
      if (file) return send(request, reply, 200, typeOf(segments.at(-1) ?? ''), file);
      // The UI routes by hash, so every page is '/'. An address without a file extension
      // still gets the page (a reload on a path-style address); a missing file is a 404.
      if (!extname(segments.at(-1) ?? '')) return send(request, reply, 200, TYPES['.html'] ?? 'text/html', index);
      return missing(request, reply);
    },
    async uiState() {
      return (await uiIndex()) ? 'ui-build' : 'placeholder';
    },
    hits() {
      return Object.fromEntries(counts);
    },
  };
}
