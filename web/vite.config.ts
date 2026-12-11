import { defineConfig } from 'vitest/config'

// The one Node global this file reads. Declared here so the project needs no @types/node.
declare const process: { env: Record<string, string | undefined> }

// The API (api/, FastAPI) is served on the same origin under /v1, by CloudFront in production and by
// this proxy in development and end-to-end tests. `make api-dev` runs it on 8787.
const API_URL = process.env.KESSLER_API_URL ?? 'http://127.0.0.1:8787'
const proxy = { '/v1': { target: API_URL, changeOrigin: false } }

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
  server: {
    proxy,
  },
  preview: {
    headers: { 'Content-Security-Policy': CSP },
    proxy,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
