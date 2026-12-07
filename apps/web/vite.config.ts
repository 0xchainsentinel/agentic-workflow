import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const serverPort = process.env.PORT ?? '4317';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      // ws: the terminal's WebSocket (/api/terminal). Host and Origin pass through unchanged so the
      // server's loopback checks see the browser's values.
      '/api': { target: `http://127.0.0.1:${serverPort}`, changeOrigin: false, ws: true },
    },
  },
  test: {
    name: 'web',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
  },
});
