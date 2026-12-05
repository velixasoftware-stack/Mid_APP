import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Velixa VLIMS dev server: http://localhost:5200 (Chief Admin) and
// http://<lab>.localhost:5200 for each lab (e.g. http://demo.localhost:5200).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5200,
    allowedHosts: ['.localhost', '.thevelixa.in'],
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:4200',
        changeOrigin: true,
      },
      '/uploads': {
        target: process.env.VITE_API_TARGET || 'http://localhost:4200',
        changeOrigin: true,
      },
    },
  },
});
