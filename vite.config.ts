import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages project site. Dev and preview use the same prefix:
  // http://localhost:5173/antidle/
  base: '/antidle/',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
