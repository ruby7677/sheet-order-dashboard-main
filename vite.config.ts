import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig(({ mode }) => ({
  server: {
    host: '127.0.0.1',
    port: 8080,
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1'],
    cors: false,
    proxy: mode === 'development' ? { '/api': { target: 'http://127.0.0.1:5714', changeOrigin: false } } : undefined,
  },
  esbuild: mode === 'production' ? { drop: ['console', 'debugger'] } : undefined,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/exceljs/') || id.includes('\\exceljs\\')) return 'vendor-excel';
          if (id.includes('/@radix-ui/') || id.includes('\\@radix-ui\\')) return 'vendor-radix';
          if (id.includes('/date-fns/') || id.includes('\\date-fns\\') || id.includes('/react-day-picker/') || id.includes('\\react-day-picker\\')) return 'vendor-date';
          if (id.includes('/react-dom/') || id.includes('\\react-dom\\') || id.includes('/react-router') || id.includes('\\react-router') || id.includes('/react/') || id.includes('\\react\\')) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
}));
