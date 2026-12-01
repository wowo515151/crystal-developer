import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
export default defineConfig({ root: fileURLToPath(new URL('.', import.meta.url)), base: '/crystal-developer/', publicDir: false,
  plugins: [react()], build: { outDir: '../dist-renderer-binding', emptyOutDir: true, target: 'es2022', sourcemap: false } });
