import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';

const src = fileURLToPath(new URL('./src', import.meta.url));
const packages = fileURLToPath(new URL('../../packages', import.meta.url));

/**
 * The built app must open from file://, where module scripts are blocked
 * (the origin is opaque). The bundle is a single classic script instead.
 */
function classicScript(): Plugin {
  return {
    name: 'jfox:classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin src=/g, '<script defer src=')
        .replace(/<link rel="stylesheet" crossorigin href=/g, '<link rel="stylesheet" href=');
    },
  };
}

/*
 * `vite build --mode release` (`pnpm build --release`) is the build that
 * ships: the preview switches (lib/preview.ts) are compiled out of it.
 */
export default defineConfig(({ mode }) => {
  const backendOrigin = process.env.JFOX_DEV_BACKEND_ORIGIN;
  const gateSecret = process.env.JFOX_DEV_GATE_SECRET;
  const devProxy =
    backendOrigin && gateSecret
      ? (() => {
          const entry: ProxyOptions = {
            target: backendOrigin,
            changeOrigin: true,
            ws: false,
            timeout: 0,
            proxyTimeout: 0,
            configure(proxy) {
              proxy.on('proxyReq', (proxyReq) => {
                const rawCookie = proxyReq.getHeader('cookie');
                const existing = Array.isArray(rawCookie) ? rawCookie.join('; ') : typeof rawCookie === 'string' ? rawCookie : '';
                const parts = existing
                  .split(';')
                  .map((item) => item.trim())
                  .filter((item) => item && !item.startsWith('jfox_gate='));
                parts.unshift(`jfox_gate=${gateSecret}`);
                proxyReq.setHeader('cookie', parts.join('; '));

                if (proxyReq.getHeader('origin') !== undefined) {
                  proxyReq.setHeader('origin', backendOrigin);
                }
                const referer = proxyReq.getHeader('referer');
                if (typeof referer === 'string') {
                  try {
                    const parsed = new URL(referer);
                    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
                      proxyReq.setHeader('referer', backendOrigin + parsed.pathname + parsed.search);
                    }
                  } catch {}
                }
              });
            },
          };
          return { '/api': entry, '/__jfox': entry };
        })()
      : undefined;

  return {
    define: {
      __JFOX_PREVIEWS__: JSON.stringify(mode !== 'release'),
      // Which build this is ("092fe76 2026-12-22"), set by desktop/scripts/build-release.mjs.
      __JFOX_BUILD__: JSON.stringify(process.env.JFOX_BUILD ?? ''),
    },
    base: './',
    // No public directory: nothing is copied verbatim (and no "._*" sidecars with it).
    publicDir: false,
    plugins: [react(), classicScript()],
    resolve: {
      alias: [
        // Every library under packages/ resolves to its source: a new one needs no entry here.
        { find: /^@jfox\/([a-z0-9-]+)$/, replacement: `${packages}/$1/src/index.ts` },
        { find: '@', replacement: src },
      ],
    },
    optimizeDeps: {
      entries: ['index.html'],
    },
    server: {
      watch: { ignored: ['**/._*', '**/.shots/**'] },
      ...(devProxy ? { proxy: devProxy } : {}),
    },
    build: {
      target: 'es2022',
      cssCodeSplit: false,
      modulePreload: false,
      rollupOptions: {
        output: {
          format: 'iife',
          inlineDynamicImports: true,
          entryFileNames: 'assets/app-[hash].js',
          assetFileNames: 'assets/app-[hash][extname]',
        },
      },
    },
  };
});
