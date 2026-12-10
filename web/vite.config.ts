import { defineConfig } from 'vitest/config'

// One config for the dev server, the production build, and the unit tests.
export default defineConfig({
  build: {
    target: 'es2022',
    // Hashed file names let CloudFront cache assets for a year; index.html is never cached.
    assetsDir: 'assets',
    sourcemap: true,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
