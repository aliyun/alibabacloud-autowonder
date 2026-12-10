import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  // Java deployments replace the entire asset set. Keep all executable code and
  // styles in the initial load so open tabs never need retired release chunks.
  // Measured 2026-11-05: entry JS gzip ~1.75 -> ~2.97 MB (+1.22 MB); all JS
  // stays ~2.98 MB. This trades first-load cost for uninterrupted later navigation.
  // Restore splitting only with cross-release asset retention; see docs/frontend-deployment.md.
  build: {
    cssCodeSplit: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: process.env.AW_LOCAL_API_URL || 'http://localhost:7001',
        changeOrigin: true,
      },
      '/ws': {
        target: (process.env.AW_LOCAL_API_URL || 'http://localhost:7001').replace(/^http/, 'ws'),
        ws: true,
      },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      // This repo's baseline has pre-existing failing tests; the default false would keep the coverage report from ever being written.
      reportOnFailure: true,
      // No global thresholds: legacy coverage is unknown, and a global gate would turn the build red immediately.
      // Incremental coverage is verified file by file against the `npm run test:coverage` report.
      exclude: [
        'src/test/**',
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/*.d.ts',
        '**/main.tsx',
      ],
    },
  },
});
