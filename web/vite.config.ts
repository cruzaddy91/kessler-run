import { defineConfig } from 'vitest/config'

// The Content Security Policy that CloudFront sends in production (infra/site/main.tf). `vite preview`
// sends it too, so end-to-end tests run under the same rules as the live site and catch a violation
// before deploy. Keep the two lists identical.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ')

// One config for the dev server, the production build, the preview server, and the unit tests.
export default defineConfig({
  build: {
    target: 'es2022',
    // Hashed file names let CloudFront cache assets for a year; index.html is never cached.
    assetsDir: 'assets',
    sourcemap: true,
  },
  worker: {
    format: 'es',
  },
  preview: {
    headers: { 'Content-Security-Policy': CSP },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
