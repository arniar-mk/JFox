import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

// One runner for the whole workspace. Pure logic only: node environment, no DOM.
export default defineConfig({
  resolve: {
    alias: [
      // Every library under packages/ resolves to its source: a new one needs no entry here.
      { find: /^@jfox\/([a-z0-9-]+)$/, replacement: `${root}packages/$1/src/index.ts` },
      { find: '@', replacement: `${root}apps/ui/src` },
    ],
  },
  test: {
    environment: 'node',
    include: ['packages/*/test/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    // exFAT: macOS writes "._name" AppleDouble sidecars next to every file.
    exclude: ['**/node_modules/**', '**/dist/**', '**/._*'],
    // The property tests take seconds, and several times that on a busy or a small machine.
    testTimeout: 30_000,
    // A style sheet read as text is the text (`lib/compact.test.ts`); all others stay empty.
    css: { include: /\.css\?raw$/ },
  },
});
