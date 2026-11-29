import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const repoRoot = fileURLToPath(new URL('../..', import.meta.url))

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../../src', import.meta.url)),
    },
  },
  test: {
    root: repoRoot,
    environment: 'jsdom',
    globals: true,
    setupFiles: [fileURLToPath(new URL('../../src/test/setupLocalStorage.js', import.meta.url))],
    include: ['tests/e2e/specs/**/*.e2e.test.mjs'],
    exclude: ['node_modules', 'dist'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
