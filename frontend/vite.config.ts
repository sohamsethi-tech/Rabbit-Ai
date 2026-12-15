import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/agent': 'http://localhost:4000',
      '/.well-known': 'http://localhost:4000',
      '/llms.txt': 'http://localhost:4000',
      '/openapi.json': 'http://localhost:4000',
      '/healthz': 'http://localhost:4000',
    },
  },
});
